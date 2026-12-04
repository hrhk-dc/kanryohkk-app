// 地図から探す画面：住所検索で移動＋ピン／現在地へ移動／そのまま円を描いて探す
// (旧) エリア選択「地図で探す」→ 全画面の地図で円を描く → この範囲で探す → 提案リスト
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
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, geolocation: { latitude: 35.7, longitude: 139.8 }, permissions: ['geolocation'] });
  const page = await ctx.newPage();
  let searchBody = null;
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('https://www.gstatic.com/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: STUB });
    if (/\/api\/ml-search/.test(u)) { searchBody = JSON.parse(route.request().postData() || '{}'); return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shops: SHOPS, hasMore: false }) }); }
    if (/ml-geocode/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, lat: 35.66, lng: 139.7, label: 'テスト区', viewport: null }) });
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
    await sh((r) => r.querySelector('[data-v="map"]').click());
    await page.waitForTimeout(800);
    const center0 = await page.evaluate('1');
    // 住所で検索→移動＋ピン
    await sh((r) => { const q = r.querySelector('.drawmap-q'); q.value = 'テスト区'; q.focus(); });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(800);
    ok('住所検索：ピンが立つ', await sh((r) => !!r.querySelector('.dm-pin')));
    const pinPos = await sh((r) => { const p = r.querySelector('.dm-pin').getBoundingClientRect(), m = r.querySelector('.drawmap-map').getBoundingClientRect(); return { dx: Math.abs(p.x + 11 - (m.x + m.width / 2)), dy: Math.abs(p.y + 11 - (m.y + m.height / 2)) }; });
    ok('ピンが地図の中心にある', pinPos.dx < 6 && pinPos.dy < 6, JSON.stringify(pinPos));
    // 現在地へ移動
    await sh((r) => r.querySelector('[data-dm="here"]').click());
    await page.waitForTimeout(800);
    ok('現在地：自分の位置の点が出る', await sh((r) => !!r.querySelector('.lp-me')));
    // そのまま円を描いて探せる
    await sh((r) => r.querySelector('[data-dm="draw"]').click());
    const box = await sh((r) => { const b = r.querySelector('.drawmap-catch').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    await page.mouse.move(box.x + 70, box.y); await page.mouse.down();
    for (let i = 1; i <= 36; i++) { const t = i / 36 * Math.PI * 2; await page.mouse.move(box.x + 70 * Math.cos(t), box.y + 70 * Math.sin(t)); }
    await page.mouse.up(); await page.waitForTimeout(400);
    const circ = await page.evaluate('window.MLDrawMap.circle');
    ok('移動後に円を描ける', circ && circ.radiusM > 30, JSON.stringify(circ));
    await sh((r) => r.querySelector('[data-dm="go"]').click());
    await page.waitForTimeout(1500);
    ok('この範囲で探す→地図が閉じる', await sh((r) => !r.querySelector('.drawmap')));
  } catch (e) {
    ok('テストが最後まで走った', false, e.message.split('\n')[0]);
  } finally { await browser.close(); }
  let fail = 0;
  results.forEach((r) => { if (!r.pass) fail++; console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}  ${r.extra}`); });
  process.exit(fail ? 1 : 0);
})();
