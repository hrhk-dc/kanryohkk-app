// Round 44：業種の「全て」が役割を果たす（検索し直さず、飲食店・飲食店以外・子ジャンルで取得済みの結果を切る）。
// 子ジャンルの「この中を全部選択」で、開いている大ジャンルの子を全部選ぶ（390px・変更箇所だけ）。Firebase は偽物、API は差し替える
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
// 区分（group）は、サーバーが付けるものと同じ：寿司は飲食店（food）、そのほかは飲食店以外（other）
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
  // 結果の店の名前（一覧）。地図の表示なら番号の一覧から
  const shown = () => sr(() => { const r = document.getElementById('mlHost').shadowRoot; const a = [...r.querySelectorAll('#pList .shop .shop-name')]; const b = a.length ? a : [...r.querySelectorAll('#pList .map-order .map-name')]; return b.map((n) => n.textContent.trim()).sort(); });
  const onTab = () => sr(() => [...document.getElementById('mlHost').shadowRoot.querySelectorAll('.gtab.on')].map((t) => t.textContent.trim()).join(','));
  const pressTab = (sel) => sr((s) => document.getElementById('mlHost').shadowRoot.querySelector(s).click(), sel);
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await wait(page, 900);
    await page.click('.app-seg[data-app="ml"]'); await wait(page, 900);
    await sr(() => { const i = document.getElementById('mlHost').shadowRoot.querySelector('#addr'); i.value = 'テスト区'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="run-search"]').click());
    await wait(page, 900);
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="open-only"]')?.click());
    await wait(page, 300);
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="search"]').click());
    await wait(page, 500);
    const searched = calls;

    // 1) 全て：最初は絞りなし（全部）。全てが選ばれて見える
    ok('最初はどの大タブも選ばれていない（絞りなし）', (await onTab()) === '', await onTab());

    // 2) 飲食店：検索し直さず、飲食店の店だけになる
    await pressTab('.gtab[data-name="飲食店"]'); await wait(page, 300);
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="proposal"]')?.click()); await wait(page, 500);
    ok('飲食店を選ぶと、結果は飲食店の店だけ（寿司B）', (await shown()).join(',') === '寿司B', (await shown()).join(','));
    ok('飲食店を選んでも、検索し直さない', calls === searched, `${searched}→${calls}`);

    // 3) 全て：また全部に戻る（検索し直さない）
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="search"]').click()); await wait(page, 400);
    await pressTab('.gtab[data-name="飲食店"]'); await wait(page, 300);   // 開いた飲食店を閉じる（選びがなければ、区分は「全て」に戻る）
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="proposal"]')?.click()); await wait(page, 500);
    ok('全てを選ぶと、全部の店に戻る（4件）', (await shown()).length === 4, (await shown()).join(','));
    ok('全てを選んでも、検索し直さない', calls === searched, `${searched}→${calls}`);

    // 4) 「飲食店以外」のタブはない（大タブは「全て」と各ジャンルだけ）
    const tabNames = await sr(() => [...document.getElementById('mlHost').shadowRoot.querySelectorAll('.gtabs .gtab')].map((t) => t.textContent.trim().replace(/\d+$/, '')));
    ok('大タブに「全て」も「飲食店以外」もない（7つのジャンルだけ）', tabNames[0] === '飲食店' && !tabNames.includes('全て') && !tabNames.includes('飲食店以外'), tabNames.slice(0, 4).join('/'));
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="search"]').click()); await wait(page, 400);

    // 5) 子ジャンルの「この中を全部選択」：美容院の子を全部選ぶ → 美容の店だけ。ボタンは「この中を全部外す」に変わり、もう一度で外れる
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="search"]').click()); await wait(page, 400);
    await pressTab('.gtab[data-name="美容・理容"]'); await wait(page, 300);
    const btn0 = await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="gt-all-kids"]')?.textContent.trim() || '');
    ok('子ジャンルの「この中を全部選択」ボタンが出る', btn0 === 'この中を全部選択', btn0);
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="gt-all-kids"]').click()); await wait(page, 300);
    const btn1 = await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="gt-all-kids"]').textContent.trim());
    const onKids = await sr(() => document.getElementById('mlHost').shadowRoot.querySelectorAll('.genre-kids .chip.on').length);
    ok('「この中を全部選択」で、子ジャンルが全部選ばれる（美容・理容の4つ）', onKids === 4, String(onKids));
    ok('ボタンの文字は「この中を全部外す」に変わる', btn1 === 'この中を全部外す', btn1);
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="proposal"]')?.click()); await wait(page, 500);
    ok('美容・理容の子を全部選ぶと、美容・理容の店だけ（ヘアA・ネイルD・理容C）', (await shown()).join(',') === 'ネイルD,ヘアA,理容C', (await shown()).join(','));
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="search"]').click()); await wait(page, 400);
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="gt-all-kids"]').click()); await wait(page, 300);
    const onAfter = await sr(() => document.getElementById('mlHost').shadowRoot.querySelectorAll('.genre-kids .chip.on').length);
    ok('もう一度「この中を全部外す」で、子ジャンルは全部外れる', onAfter === 0, String(onAfter));
    ok('子ジャンルの操作でも、検索し直さない', calls === searched, `${searched}→${calls}`);

    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('#s-ind').scrollIntoView({ block: 'start' }));
    await wait(page, 200);
    await page.screenshot({ path: `${SHOTS}/r44-all.png` });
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
