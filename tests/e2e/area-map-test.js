// エリア選択「地図で探す」→ 全画面の地図で円を描く → この範囲で探す → 提案リスト
// 円を描かずに閉じたら、エリア選択が元の選びに戻る
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://localhost:8767';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
const STUB = src.match(/const STUB = `([\s\S]*?)`;/)[1] + '\nexport const deleteField = () => ({});';
const SHOPS = [
  { id: 'osm:node/1', name: '円の中の店', lat: 35.68, lng: 139.76, industry: '飲食店', address: '東京都千代田区1' },
  { id: 'osm:node/2', name: '円の外の店', lat: 35.9, lng: 139.9, industry: '飲食店', address: '東京都2' },
];

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  let searchBody = null;
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('https://www.gstatic.com/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: STUB });
    if (/\/api\/ml-search/.test(u)) { searchBody = JSON.parse(route.request().postData() || '{}'); return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shops: SHOPS, hasMore: false }) }); }
    if (/\/api\//.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, urls: {}, demos: [], shops: [], results: {} }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  const results = [];
  const ok = (name, pass, extra) => results.push({ name, pass: !!pass, extra: extra || '' });
  const sh = (fn, arg) => page.evaluate(`(${fn})(document.getElementById('mlHost').shadowRoot, ${JSON.stringify(arg || null)})`);
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    await page.click('.app-seg[data-app="ml"]');
    await page.waitForTimeout(900);
    const labels = await sh((r) => [...r.querySelectorAll('#s-area [data-act="area-mode"]')].map((b) => b.textContent));
    ok('エリア選択が3つ（住所・町名／現在地／地図で探す）', labels.join('|') === '住所・町名|現在地|地図で探す', labels.join('|'));
    // 1) 描かずに閉じる → 元の選びに戻る
    await sh((r) => r.querySelector('[data-v="map"]').click());
    await page.waitForTimeout(800);
    ok('地図で探す→全画面の地図が開く', await sh((r) => !!r.querySelector('.drawmap .leaflet-container')));
    await sh((r) => r.querySelector('.drawmap .mapfull-x').click());
    await page.waitForTimeout(200);
    ok('円を描かずに閉じる→住所・町名に戻る', await sh((r) => r.querySelector('#s-area [data-v="address"]').classList.contains('on') && !r.querySelector('.drawmap')));
    // 2) 円を描いて探す
    await sh((r) => r.querySelector('[data-v="map"]').click());
    await page.waitForTimeout(800);
    await sh((r) => r.querySelector('[data-dm="draw"]').click());
    const box = await sh((r) => { const b = r.querySelector('.drawmap-catch').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    const R = 70;
    await page.mouse.move(box.x + R, box.y);
    await page.mouse.down();
    for (let i = 1; i <= 36; i++) { const t = i / 36 * Math.PI * 2; await page.mouse.move(box.x + R * Math.cos(t), box.y + R * Math.sin(t)); }
    await page.mouse.up();
    await page.waitForTimeout(500);
    const circ = await page.evaluate('window.MLDrawMap.circle');
    ok('なぞると円（中心・半径）ができる', circ && circ.radiusM > 30, JSON.stringify(circ));
    await sh((r) => r.querySelector('[data-dm="go"]').click());
    await page.waitForTimeout(1500);
    ok('円内検索が走る（ml-search に円の中心・半径）', searchBody && searchBody.center && Math.abs(searchBody.center.lat - circ.lat) < 1e-6, JSON.stringify(searchBody && searchBody.radius));
    ok('地図が閉じて提案リストに出る', await sh((r) => !r.querySelector('.drawmap') && r.querySelector('.screen[data-screen="proposal"]').classList.contains('on') || getComputedStyle(r.querySelector('.screen[data-screen="proposal"]')).display !== 'none'));
    const txt = await sh((r) => r.querySelector('#pList').textContent);
    ok('円の外の店は出ない', !txt.includes('円の外の店'), txt.slice(0, 40));
  } catch (e) {
    ok('テストが最後まで走った', false, e.message.split('\n')[0]);
  } finally { await browser.close(); }
  let fail = 0;
  results.forEach((r) => { if (!r.pass) fail++; console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}  ${r.extra}`); });
  process.exit(fail ? 1 : 0);
})();
