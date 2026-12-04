// 地図から探す（全画面の地図で指でなぞって円を作る）の動作確認（テスト専用）
// public/maplist/draw-map.js を、アプリの外の最小の画面に読み込んで動かす（Firebase・ログインは使わない）。
// 画面は http://harness.local/ として Playwright の route で返し、地図の部品は public/ のファイルをそのまま使う。
// 実行：node tests/e2e/maplist-draw-test.js   （終了コードで成否。ブラウザは require('playwright') のものを使う）
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const ORIGIN = 'http://harness.local';
const CENTER = { lat: 35.68, lng: 139.76 };
const ZOOM = 14;

const HTML = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;height:100%;background:#0B0D12}#host{position:fixed;inset:0}</style></head>
<body><div id="host"></div>
<script>
  const host = document.getElementById('host');
  window.__mlRoot = host.attachShadow({ mode: 'open' });
  window.__events = [];
  host.addEventListener('ml:circle', (e) => window.__events.push({ type: 'ml:circle', detail: e.detail }));
  host.addEventListener('ml:circle-search', (e) => window.__events.push({ type: 'ml:circle-search', detail: e.detail }));
  // アプリ（public/app.js）と同じ：マップリストの CSS を影の中だけに入れ、draw-map.js を読む
  fetch('/maplist/style.css').then((r) => r.text()).then((css) => {
    const style = document.createElement('style');
    style.textContent = css.replace(/body\.lock/g, ':host(.lock)').replace(/:root\b/g, ':host').replace(/\bbody\b/g, ':host');
    window.__mlRoot.appendChild(style);
    const s = document.createElement('script');
    s.src = '/maplist/draw-map.js';
    document.body.appendChild(s);
  });
</script>
</body></html>`;

const MIME = { '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png' };

function serve(route, url) {
  const p = url.pathname;
  if (p === '/' || p === '') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: HTML });
  if (p.startsWith('/tile/')) return route.abort();
  const file = path.join(PUBLIC, p);
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: 'not found' });
  return route.fulfill({ status: 200, contentType: MIME[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
}

let failures = 0;
const results = [];
function check(name, ok, info = '') {
  results.push({ name, ok, info });
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'NG  '} ${name}${info ? '  — ' + info : ''}`);
}

// 地図の中心（画面の中の点）の周りを、半径 r（px）でなぞる
async function traceCircle(page, cx, cy, r, n = 28) {
  const pts = Array.from({ length: n + 1 }, (_, i) => {
    const t = (2 * Math.PI * i) / n;
    return { x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) };
  });
  await page.mouse.move(pts[0].x, pts[0].y);
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y, { steps: 1 });
  await page.mouse.up();
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 1, hasTouch: false });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.route(`${ORIGIN}/**`, (route) => serve(route, new URL(route.request().url())));
  await page.goto(`${ORIGIN}/`);
  await page.waitForFunction(() => window.MLDrawMap && window.__mlRoot);

  // 1. 開く：全画面の地図と「指でなぞる」だけが出る
  await page.evaluate((c) => window.MLDrawMap.open({ center: c }), CENTER);
  await page.waitForSelector('.drawmap .leaflet-container', { timeout: 15000 });
  check('開く：全画面の地図が出る', await page.locator('.drawmap').isVisible());
  check('開く：「指でなぞる」だけ見える', (await page.locator('[data-dm="draw"]').isVisible()) && !(await page.locator('[data-dm="go"]').isVisible()));

  // 2. なぞって円を作る（半径 120px）
  const box = await page.locator('.drawmap-map').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.click('[data-dm="draw"]');
  check('なぞる：押すと、なぞる用の層が出る', await page.locator('.drawmap-catch').isVisible());
  await traceCircle(page, cx, cy, 120);
  await page.waitForTimeout(200);
  const ev1 = await page.evaluate(() => window.__events.filter((e) => e.type === 'ml:circle'));
  check('円：ml:circle が1回飛ぶ', ev1.length === 1, `回数 ${ev1.length}`);
  const c = ev1[0] && ev1[0].detail;
  check('円：中心・半径（m）の形で渡る', !!c && typeof c.lat === 'number' && typeof c.lng === 'number' && Number.isInteger(c.radiusM), JSON.stringify(c));
  // 画面の 120px ＝ 地図の縮尺（ズーム14・緯度35.68）で約930m
  const mpp = (156543.03392 * Math.cos((CENTER.lat * Math.PI) / 180)) / Math.pow(2, ZOOM);
  const expectM = 120 * mpp;
  check('円：半径は画面の大きさと合う（±8%）', !!c && Math.abs(c.radiusM - expectM) / expectM < 0.08, `得た ${c && c.radiusM}m／期待 ${expectM.toFixed(0)}m`);
  check('円：なぞった後は「描き直す」「この範囲で探す」が出る', (await page.locator('[data-dm="redo"]').isVisible()) && (await page.locator('[data-dm="go"]').isVisible()) && !(await page.locator('[data-dm="draw"]').isVisible()));
  const hint = await page.locator('.drawmap-hint').textContent();
  check('円：案内に半径が出る', /半径およそ/.test(hint), hint);
  check('円：なぞりの層は閉じている', !(await page.locator('.drawmap-catch').isVisible()));

  // 3. 「この範囲で探す」：ml:circle-search が、円の中心・半径つきで飛ぶ
  await page.click('[data-dm="go"]');
  await page.waitForTimeout(100);
  const ev2 = await page.evaluate(() => window.__events.filter((e) => e.type === 'ml:circle-search'));
  check('探す：ml:circle-search が1回、同じ円で飛ぶ', ev2.length === 1 && c && ev2[0].detail.radiusM === c.radiusM && ev2[0].detail.lat === c.lat, JSON.stringify(ev2[0] && ev2[0].detail));

  // 4. 閉じて開き直すと、円が残っている（復帰）
  await page.keyboard.press('Escape');
  await page.waitForSelector('.drawmap', { state: 'detached', timeout: 5000 }).catch(() => {});
  check('閉じる：Esc で全画面の地図が消える', (await page.locator('.drawmap').count()) === 0);
  await page.evaluate(() => window.MLDrawMap.open({ center: { lat: 35.68, lng: 139.76 } }));
  await page.waitForSelector('.drawmap .leaflet-container', { timeout: 15000 });
  check('復帰：開き直すと円が残っている', (await page.locator('[data-dm="go"]').isVisible()) && (await page.evaluate(() => !!window.MLDrawMap.circle)));

  // 5. 描き直す：円が消え、なぞる前の状態に戻る
  await page.click('[data-dm="redo"]');
  await page.waitForTimeout(100);
  const ev3 = await page.evaluate(() => window.__events.filter((e) => e.type === 'ml:circle'));
  // 描き直す＝円を消して、すぐなぞり直せる状態（なぞる用の層が出る）
  check('描き直す：円が消え（ml:circle が null）、すぐなぞり直せる状態になる', ev3.length >= 2 && ev3[ev3.length - 1].detail === null && (await page.locator('.drawmap-catch').isVisible()) && !(await page.locator('[data-dm="go"]').isVisible()) && !(await page.locator('[data-dm="draw"]').isVisible()));
  check('描き直す：円の表示も消える', (await page.locator('.drawmap .leaflet-overlay-pane path').count()) === 0);

  // 6. ただのタップ（点が少ない）は円にしない
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 3, cy + 3, { steps: 2 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const hint2 = await page.locator('.drawmap-hint').textContent();
  check('小さななぞり：円にならず、案内が出る', /円になりませんでした/.test(hint2) && (await page.evaluate(() => window.MLDrawMap.circle)) === null, hint2);

  // 7. 小さな円（半径およそ 30m 未満）も円にしない：なぞりは 2px なので上の確認で足りる。大きさの境界は単体テストで見る

  // 8. 閉じる：ボタンで閉じられ、画面に残らない
  await page.click('.mapfull-x');
  check('閉じるボタン：地図が消える', (await page.locator('.drawmap').count()) === 0);

  check('ページの未処理の例外が無い', pageErrors.length === 0, pageErrors.join(' | '));
  await browser.close();

  console.log(`\nmaplist-draw-test: ${results.length - failures} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
