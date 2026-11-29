// Round 40：評価の4項目の表示をなくす／新しい検索は近い順で出る／業種のジャンルで、取得済みの結果を絞る（390px・変更箇所だけ）
// ジャンルの絞り込みは追加の検索をしないことも確かめる（ml-search の呼び出し回数）。Firebase は偽物、API は差し替える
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
// 中心（35.66, 139.70）からの距離の順：寿司A(約55m)・寿司B(約110m)・カフェC(約220m)・カフェD(約330m)
const SHOPS = [
  { id: 'a', name: '寿司A', industry: '寿司・割烹', group: 'food', lat: 35.6605, lng: 139.70, dist: 55 },
  { id: 'b', name: 'カフェD', industry: 'カフェ・喫茶', group: 'food', lat: 35.6630, lng: 139.70, dist: 330 },
  { id: 'c', name: '寿司B', industry: '寿司・割烹', group: 'food', lat: 35.6610, lng: 139.70, dist: 110 },
  { id: 'd', name: 'カフェC', industry: 'カフェ・喫茶', group: 'food', lat: 35.6620, lng: 139.70, dist: 220 },
].map((s) => ({ ...s, address: '東京都テスト区1-1', hours: ALL, phone: '03-0000-0000', website: '', insta: '', visited: false }));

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
  // 一覧の店の名前（一覧の表示なら店の名、地図の表示なら番号の一覧の店の名）
  const names = () => sr(() => { const r = document.getElementById('mlHost').shadowRoot; const a = [...r.querySelectorAll('#pList .shop .shop-name')]; const b = a.length ? a : [...r.querySelectorAll('#pList .map-order .map-name')]; return b.map((n) => n.textContent.trim()); });
  const runSearch = async () => {
    await sr(() => { const i = document.getElementById('mlHost').shadowRoot.querySelector('#addr'); i.value = 'テスト区'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="run-search"]').click());
    await wait(page, 1000);
  };
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await wait(page, 900);
    await page.click('.app-seg[data-app="ml"]'); await wait(page, 900);
    await runSearch();
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="open-only"]')?.click());
    await wait(page, 300);

    // 1) 評価の4項目の表示はない（カードの点数の下の4つ・詳細の項目）
    const card = await sr(() => {
      const c = document.getElementById('mlHost').shadowRoot.querySelector('#pList .shop');
      return c ? { scores: !!c.querySelector('.scores'), text: c.textContent } : null;
    });
    ok('カードに、評価の4項目（営業時間・住所・業種・連絡先）の表示がない', card && !card.scores && !/営業時間\s*5|住所\s*5|連絡先\s*5/.test(card.text), card && card.text.slice(0, 80));
    ok('カードに「評価」「口コミ」「価格帯」の文字がない', card && !/評価|口コミ|価格帯/.test(card.text), '');

    // 2) 新しい検索は近い順で出る（地図で見るを選んでいても）。先に地図で見るを選んで、もう一度検索する
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('#pView [data-v="map"]').click());
    await wait(page, 800);
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('#pView [data-v="map"]').click());
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="search"]').click());
    await wait(page, 400);
    await runSearch();
    const sortOn = await sr(() => document.querySelector('#mlSortBar [data-ml-sort].on')?.dataset.mlSort || '');
    const order = await names();
    ok('新しい検索の結果は、近い順で出る（並び順は「近い順」）', sortOn === 'dist', sortOn);
    ok('近い順の並び：寿司A → 寿司B → カフェC → カフェD', order.join(',') === '寿司A,寿司B,カフェC,カフェD', order.join(','));

    // 3) 業種のジャンルで絞る：検索画面で選ぶ → 取得済みの結果から絞る（追加の検索はしない）
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="search"]').click());
    await wait(page, 500);
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('.gtab[data-name="飲食店"]').click());
    await wait(page, 300);
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="run-search"]').click());
    await wait(page, 800);
    const before = calls;
    const openNow = await sr(() => !!document.getElementById('mlHost').shadowRoot.querySelector('.genre-kids'));
    ok('検索画面の大きなジャンルを押すと、その細かいジャンルが出る', openNow === true, String(openNow));
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('.genre-kids [data-name="寿司・割烹"]').click());
    await wait(page, 300);
    const stillOpen = await sr(() => !!document.getElementById('mlHost').shadowRoot.querySelector('.genre-kids'));
    ok('ジャンルを選んでも、細かいジャンルの一覧は開いたまま', stillOpen === true, String(stillOpen));
    const chipOn = await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('.genre-kids [data-name="寿司・割烹"]').classList.contains('on'));
    ok('選んだジャンルの印がつく', chipOn === true, String(chipOn));
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="run-search"]').click());
    await wait(page, 800);
    const filtered = await names();
    ok('寿司のジャンルで絞ると、寿司A・寿司Bだけ出る', filtered.join(',') === '寿司A,寿司B', filtered.join(','));
    ok('ジャンルで絞っても、追加の検索（ml-search）は呼ばない', calls === before, `before=${before} after=${calls}`);
    const pinned = await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('#pInd [data-name="寿司・割烹"]')?.classList.contains('on'));
    ok('結果の画面の業種の絞り込みにも、同じジャンルの印がつく', pinned === true, String(pinned));
    await page.screenshot({ path: `${SHOTS}/r40-genre.png` });

    // 4) ジャンルを全部外すと、4件に戻る（追加の検索はしない）
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="search"]').click());
    await wait(page, 500);
    await sr(() => { const r = document.getElementById('mlHost').shadowRoot; r.querySelector('#genreAll').click(); if (r.querySelector('#genreAll').textContent.trim() === '全てを外す') r.querySelector('#genreAll').click(); });
    await wait(page, 300);
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="run-search"]').click());
    await wait(page, 800);
    const all = await names();
    ok('ジャンルを全部外すと、4件に戻る', all.length === 4, all.join(','));
    ok('全部外しても、追加の検索はしていない', calls === before, `calls=${calls}`);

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
