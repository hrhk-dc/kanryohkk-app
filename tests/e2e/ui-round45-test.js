// Round 45：「全てを選択」は業種の見出しの横に置く。押すと、全部の大ジャンルの子ジャンルを選ぶ（もう一度で全部外す）（390px・変更箇所だけ）
// 子ジャンルの中のボタンは「この中を全部選択」。検索はし直さない。Firebase は偽物、API は差し替える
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
const SHOPS = [
  { id: 'a', name: 'ヘアA', industry: '美容室（ヘア）', group: 'other', lat: 35.6605 },
  { id: 'b', name: '寿司B', industry: '寿司・割烹', group: 'food', lat: 35.6610 },
  { id: 'c', name: '理容C', industry: '理容室・バーバー', group: 'other', lat: 35.6620 },
  { id: 'd', name: 'ネイルD', industry: 'ネイル・まつげ', group: 'other', lat: 35.6630 },
].map((s) => ({ ...s, lng: 139.70, address: '東京都テスト区1-1', hours: ALL, phone: '03-0000-0000', website: '', insta: '', visited: false }));

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  let calls = 0;
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('ERR_FAILED')) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('https://www.gstatic.com/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: STUB });
    if (u.endsWith('/api/ml-geocode')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, lat: 35.66, lng: 139.70, label: 'テスト区', viewport: null }) });
    if (u.endsWith('/api/ml-search')) { calls += 1; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shops: SHOPS, hasMore: false }) }); }
    if (/\/api\/(demo-url|demo-queue|maps-info)$/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, urls: {}, demos: [] }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  const sr = (fn, arg) => page.evaluate(fn, arg);
  const shown = () => sr(() => { const r = document.getElementById('mlHost').shadowRoot; return [...r.querySelectorAll('#pList .shop .shop-name')].map((n) => n.textContent.trim()).sort(); });
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await wait(page, 900);
    await page.click('.app-seg[data-app="ml"]'); await wait(page, 900);
    await sr(() => { const i = document.getElementById('mlHost').shadowRoot.querySelector('#addr'); i.value = 'テスト区'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="run-search"]').click());
    await wait(page, 900);
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="search"]').click());
    await wait(page, 500);
    const searched = calls;

    // 1) 置き場所：業種の見出しの行にある（タブの並びの中ではない）
    const place = await sr(() => {
      const r = document.getElementById('mlHost').shadowRoot;
      const btn = r.querySelector('#genreAll');
      const row = btn?.closest('.sec-row');
      const h = row?.querySelector('h2.sec');
      return { inRow: !!row, heading: h?.textContent.trim() || '', inTabs: !!btn?.closest('.gtabs'), text: btn?.textContent.trim() || '' };
    });
    ok('「全てを選択」は業種の見出しの行にある（タブの並びの中ではない）', place.inRow && place.heading === '業種' && !place.inTabs, JSON.stringify(place));
    ok('初めは「全てを選択」と出る', place.text === '全てを選択', place.text);

    // 2) 押す：全部の大ジャンルの子ジャンルが選ばれる → 全部の店が出る（検索はし直さない）
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('#genreAll').click());
    await wait(page, 300);
    const after1 = await sr(() => {
      const r = document.getElementById('mlHost').shadowRoot;
      return { kidsOn: r.querySelectorAll('.genre-kids .chip.on').length, text: r.querySelector('#genreAll').textContent.trim(), sum: r.querySelector('.stack-row .genre-sum')?.textContent || '' };
    });
    ok('押すと、子ジャンルがすべて選ばれ、見出しのボタンは「全てを外す」に変わる', after1.text === '全てを外す', JSON.stringify(after1));
    ok('選んだ件数は、子ジャンルの数（全部）と出る', after1.sum.includes('件 選択中'), after1.sum);
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="proposal"]').click()); await wait(page, 500);
    ok('全部選ぶと、全部の店が出る（4件）', (await shown()).length === 4, (await shown()).join(','));
    ok('全部選んでも、検索はし直さない', calls === searched, `${searched}→${calls}`);

    // 3) もう一度：全部外れる
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="search"]').click()); await wait(page, 400);
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('#genreAll').click()); await wait(page, 300);
    const after2 = await sr(() => ({ kidsOn: document.getElementById('mlHost').shadowRoot.querySelectorAll('.genre-kids .chip.on').length, text: document.getElementById('mlHost').shadowRoot.querySelector('#genreAll').textContent.trim() }));
    ok('もう一度押すと、全部外れて「全てを選択」に戻る', after2.kidsOn === 0 && after2.text === '全てを選択', JSON.stringify(after2));

    // 4) 子ジャンルの中のボタンは「この中を全部選択」（開いている大ジャンルの分だけ）
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('.gtab[data-name="美容・理容"]').click()); await wait(page, 300);
    const inner = await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="gt-all-kids"]')?.textContent.trim() || '');
    ok('子ジャンルの中のボタンは「この中を全部選択」', inner === 'この中を全部選択', inner);

    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('#s-ind').scrollIntoView({ block: 'start' }));
    await wait(page, 200);
    await page.screenshot({ path: `${SHOTS}/r45-select-all.png` });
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
