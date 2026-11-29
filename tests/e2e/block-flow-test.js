// 訪問NG：選ぶ → 保存 → NG一覧に出る、の流れ（390px）。
// Firestore の書類の場所は、本物と同じ決まり（偶数の区切り）で確かめる。店の id は OSM の「osm:node/123」（「/」を含む）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const SHOTS = process.env.SHOTS || '/tmp';
const BASE = process.argv[2] || 'http://localhost:8767';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
const STUB0 = src.match(/const STUB = `([\s\S]*?)`;/)[1];

// 本物に近いFirestore：書類の場所（パス）は偶数の区切りでないと作れない。訪問NGの書類は保存して読み直せる
const STUB = STUB0
  .replace(/export const doc = \(\.\.\.a\) => \{[\s\S]*?\n\};/, `export const doc = (...a) => {
  const p = pathOf(...a);
  if (p.split('/').length === 1) return { path: p + '/' + Math.random().toString(36).slice(2, 10) };
  if (p.split('/').length % 2 !== 0) throw new Error('Invalid document reference. Document references must have an even number of segments, but ' + p + ' has ' + p.split('/').length + '.');
  return { path: p };
};`)
  .replace("export const setDoc = async () => {};", "const BLOCK_DOCS = new Map();\nexport const setDoc = async (ref, data) => { if (ref.path.startsWith('vla_blocks/')) { BLOCK_DOCS.set(ref.path, data); } };")
  .replace("export const getDocs = async () => docsOf([]);", "export const getDocs = async (coll) => (coll && coll.path === 'vla_blocks' ? docsOf([...BLOCK_DOCS.entries()].map(([p, d]) => ({ id: p.split('/').pop(), ...d }))) : docsOf([]));")
  .replace("export const deleteDoc = async (ref) => {", "export const deleteDoc = async (ref) => {\n  if (ref.path.startsWith('vla_blocks/')) { BLOCK_DOCS.delete(ref.path); return; }");

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra: String(extra) });
const wait = (page, ms) => page.waitForTimeout(ms);
const ALL = { mon: '11:00〜21:00', tue: '11:00〜21:00', wed: '11:00〜21:00', thu: '11:00〜21:00', fri: '11:00〜21:00', sat: '11:00〜21:00', sun: '11:00〜21:00' };
const SHOP = { id: 'osm:node/123', name: '寿司X', industry: '寿司・割烹', group: 'food', address: '東京都テスト区1-1', lat: 35.6605, lng: 139.70, hours: ALL, phone: '', website: '', insta: '', visited: false };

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
    if (u.endsWith('/api/ml-search')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shops: [SHOP], hasMore: false }) });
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
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="open-only"]')?.click()); await wait(page, 300);

    const cardsBefore = await sr(() => document.getElementById('mlHost').shadowRoot.querySelectorAll('#pList .shop').length);
    ok('最初は店が1件出ている', cardsBefore === 1, String(cardsBefore));

    // 1) 訪問NGを押す → 理由を選ぶ
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="block"][data-id="osm:node/123"]').click());
    await wait(page, 300);
    const sheetOpen = await sr(() => !document.getElementById('mlHost').shadowRoot.querySelector('#sheet').hidden);
    ok('「訪問NG」を押すと、理由を選ぶシートが開く', sheetOpen === true, String(sheetOpen));
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="block-reason"][data-r="出禁"]').click());
    await wait(page, 1000);

    // 2) 保存されたか：店が一覧から消え、シートは閉じ、「登録しました」と出る
    const cardsAfter = await sr(() => document.getElementById('mlHost').shadowRoot.querySelectorAll('#pList .shop').length);
    const sheetAfter = await sr(() => !document.getElementById('mlHost').shadowRoot.querySelector('#sheet').hidden);
    ok('保存すると、店は提案から消え、理由のシートは閉じる', cardsAfter === 0 && sheetAfter === false, `cards=${cardsAfter} sheetOpen=${sheetAfter}`);

    // 3) NG一覧に出る（読み直して表示）
    await page.evaluate(() => document.querySelector('[data-ml-act="block"]').click());
    await wait(page, 1200);
    const list = await page.evaluate(() => { const s = document.getElementById('mlHost').shadowRoot.querySelector('#sheet'); return s && !s.hidden ? s.textContent : ''; });
    ok('訪問NG一覧に「寿司X」が出る', list.includes('寿司X') && list.includes('出禁'), list.replace(/\s+/g, ' ').slice(0, 160));
    await page.screenshot({ path: `${SHOTS}/block-list.png` });
    ok('コンソールエラーなし', errors.length === 0, errors.join(' | ').slice(0, 300));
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
