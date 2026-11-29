// Round 42：店の説明は「近いから」などの一般的な理由をやめ、その店ならではの特徴（0〜3個）だけ（390px・変更箇所だけ）
// 特徴はその店のデータ（専門・営業時間・Instagram）から。何もなければ作らない。Firebase は偽物、API は差し替える
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const SHOTS = process.env.SHOTS || '/tmp';
const BASE = process.argv[2] || 'http://localhost:8767';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
const STUB = src.match(/const STUB = `([\s\S]*?)`;/)[1];

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra: String(extra) });
const wait = (page, ms) => page.waitForTimeout(ms);

const ALL = { mon: '11:00〜21:00', tue: '11:00〜21:00', wed: '11:00〜21:00', thu: '11:00〜21:00', fri: '11:00〜21:00', sat: '11:00〜21:00', sun: '11:00〜21:00' };
const base = { address: '東京都テスト区1-1', phone: '03-0000-0000', website: '', visited: false, insta: '' };
const SHOPS = [
  // 寿司の専門・毎日営業・夜23時まで・Instagram ありの店：特徴が4つ → 3つまで
  { id: 'a', name: '寿司A', industry: '寿司・割烹', types: ['restaurant', 'sushi'], lat: 35.6605, lng: 139.70, hours: { ...ALL, mon: '11:30〜23:00', tue: '11:30〜23:00', wed: '11:30〜23:00', thu: '11:30〜23:00', fri: '11:30〜23:00', sat: '11:30〜23:00', sun: '11:30〜23:00' }, insta: 'sushia' },
  // 特徴が何もない店（営業時間は昼だけ・曜日がそろわない・専門なし）：理由は0個
  { id: 'b', name: '普通B', industry: '定食・食堂・とんかつ・洋食', types: ['restaurant'], lat: 35.6610, lng: 139.70, hours: { mon: '11:00〜14:00', wed: '11:00〜14:00', fri: '11:00〜14:00' } },
  // 朝7時から・毎日営業：2つ
  { id: 'c', name: 'カフェC', industry: 'カフェ・喫茶', types: ['cafe'], lat: 35.6620, lng: 139.70, hours: ALL },
].map((s) => ({ ...base, ...s }));
// 朝7時からの店は、ALL の 11時開店から変える
SHOPS[2].hours = Object.fromEntries(Object.keys(ALL).map((d) => [d, '07:00〜16:00']));

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('ERR_FAILED')) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('https://www.gstatic.com/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: STUB });
    if (u.endsWith('/api/ml-geocode')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, lat: 35.66, lng: 139.70, label: 'テスト区', viewport: null }) });
    if (u.endsWith('/api/ml-search')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shops: SHOPS, hasMore: false }) });
    if (/\/api\/(demo-url|demo-queue|maps-info)$/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, urls: {}, demos: [] }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  const sr = (fn, arg) => page.evaluate(fn, arg);
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await wait(page, 900);
    await page.click('.app-seg[data-app="ml"]'); await wait(page, 900);
    await sr(() => { const i = document.getElementById('mlHost').shadowRoot.querySelector('#addr'); i.value = 'テスト区'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="run-search"]').click());
    await wait(page, 900);
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="open-only"]')?.click());
    await wait(page, 300);
    const cards = await sr(() => [...document.getElementById('mlHost').shadowRoot.querySelectorAll('#pList .shop')].map((c) => ({
      name: c.querySelector('.shop-name').textContent.trim(),
      reasons: [...c.querySelectorAll('.reasons li')].map((l) => l.textContent.trim()),
      hasList: !!c.querySelector('.reasons'),
    })));
    const by = Object.fromEntries(cards.map((c) => [c.name, c]));
    const all = cards.flatMap((c) => c.reasons).join(' / ');

    ok('一般的な理由（近い・住所がはっきり・営業時間が分かって など）は出ない', !/近|住所がはっきり|営業時間が分かって|電話番号が分かって|場所を確かめ/.test(all), all.slice(0, 200));
    ok('寿司の店：専門・毎日営業・夜遅く・Instagram の特徴が出る（3つまで）', by['寿司A']?.reasons.length === 3 && by['寿司A'].reasons.some((r) => r.includes('寿司を専門')) && by['寿司A'].reasons.some((r) => r.includes('毎日営業')), JSON.stringify(by['寿司A']?.reasons));
    ok('朝早い店：朝7時からの特徴が出る', (by['カフェC']?.reasons || []).some((r) => r.includes('7時から営業')), JSON.stringify(by['カフェC']?.reasons));
    ok('特徴がない店：理由は作らない（0個・一覧も出さない）', by['普通B']?.reasons.length === 0 && by['普通B'].hasList === false, JSON.stringify(by['普通B']));
    ok('理由は3つまで（どの店も4つ以上出ない）', cards.every((c) => c.reasons.length <= 3), cards.map((c) => c.reasons.length).join(','));
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('#pList .shop').scrollIntoView({ block: 'start' }));
    await wait(page, 200);
    await page.screenshot({ path: `${SHOTS}/r42-reasons.png` });

    ok('390px：横スクロールなし', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
    ok('コンソールエラーなし', errors.length === 0, errors.join(' | '));
  } catch (e) {
    ok('テストが最後まで走った', false, e.message.split('\n')[0]);
  } finally {
    await browser.close();
  }
  let fail = 0;
  for (const r of results) { if (!r.pass) fail++; console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`); }
  console.log(`\n${results.length - fail}/${results.length} passed`);
  process.exitCode = fail ? 1 : 0;
})();
