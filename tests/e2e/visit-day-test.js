// 訪問リストの訪問日の選び：すべての日付・日付を選ぶ（カレンダーで選んだ日付を表示）・今日・明日（390px）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://localhost:8767';
// 役割（admin）つきの偽の Firebase（menu-test と同じ）
const src = fs.readFileSync(path.join(__dirname, 'menu-test.js'), 'utf8');
const STUB = src.match(/const STUB = `([\s\S]*?)`;/)[1];

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra: String(extra) });

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('https://www.gstatic.com/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: STUB });
    if (/\/api\/(demo-url|demo-queue|maps-info|ml-search|ml-geocode)$/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, urls: {}, demos: [], shops: [], lat: 35.66, lng: 139.7, label: 'テスト区' }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  const st = () => page.evaluate(() => ({
    labels: [...document.querySelectorAll('#visitDaySeg .seg-btn')].map((b) => b.textContent.trim()),
    active: document.querySelector('#visitDaySeg .seg-btn.active')?.dataset.vday || '',
    pickText: document.getElementById('visitPickBtn').textContent.trim(),
    value: document.getElementById('visitFilterDate').value,
  }));
  const ymdLocal = (offset = 0) => page.evaluate((o) => { const d = new Date(); d.setDate(d.getDate() + o); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }, offset);
  const clickSeg = (m) => page.evaluate((x) => document.querySelector(`#visitDaySeg [data-vday="${x}"]`).click(), m);
  try {
    await page.goto(`${BASE}/index.html?role=admin`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    await page.click('button.tab[data-tab="visits"]'); await page.waitForTimeout(600);

    const lines = await page.evaluate(() => [...document.querySelectorAll('#visitDaySeg .seg-btn')].map((b) => { const r = document.createRange(); r.selectNodeContents(b); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size; }));
    ok('4つのボタンの文字が折れず、1行ずつに収まる', lines.every((n) => n === 1), JSON.stringify(lines));
    const s0 = await st();
    ok('並びは「すべての日付・日付を選ぶ・今日・明日」', JSON.stringify(s0.labels) === JSON.stringify(['すべての日付', '日付を選ぶ', '今日', '明日']), JSON.stringify(s0.labels));
    ok('最初は「明日」が選ばれている（既定の動き）', s0.active === 'tomorrow', s0.active);

    await clickSeg('today'); await page.waitForTimeout(200);
    const today = await ymdLocal(0);
    let s = await st();
    ok('「今日」を押すと、今日の訪問日に絞り込まれ、今日が選ばれる', s.value === today && s.active === 'today', JSON.stringify({ value: s.value, today, active: s.active }));

    // 日付を選ぶ：カレンダーの入力（changeで選んだ日付になる）。ボタンには選んだ日付（月/日）を出す
    // 「日付を選ぶ」のタップが、重ねた日付入力に当たるか（入力の箱が中心を覆い、入力が上に重なる）
    const tapHit = await page.evaluate(() => { const bt = document.getElementById('visitPickBtn'); const inp = document.getElementById('visitFilterDate'); const b = bt.getBoundingClientRect(); const i = inp.getBoundingClientRect(); const cx = b.left + b.width / 2, cy = b.top + b.height / 2; const covers = cx >= i.left && cx <= i.right && cy >= i.top && cy <= i.bottom; const above = (bt.compareDocumentPosition(inp) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0; const pos = getComputedStyle(inp).position; return covers && above && pos === 'absolute' ? 'visitFilterDate' : JSON.stringify({ covers, above, pos }); });
    ok('「日付を選ぶ」をタップすると、日付入力に当たる（iPhone でもカレンダーが開く方式）', tapHit === 'visitFilterDate', tapHit);
    await page.waitForTimeout(200);
    await page.evaluate(() => { const i = document.getElementById('visitFilterDate'); i.value = '2026-12-05'; i.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.waitForTimeout(200);
    s = await st();
    ok('日付を選ぶと、ボタンの文字が選んだ日付になる（12/5）', s.pickText === '12/5' && s.active === 'pick', JSON.stringify(s));
    ok('選んだ日付の絞り込みになる', s.value === '2026-12-05', s.value);

    await clickSeg('all'); await page.waitForTimeout(200);
    s = await st();
    ok('「すべての日付」を押すと、日付の指定が解除される', s.value === '' && s.active === 'all' && s.pickText === '日付を選ぶ', JSON.stringify(s));

    await page.evaluate(() => { const i = document.getElementById('visitFilterDate'); i.value = '2026-12-09'; i.dispatchEvent(new Event('change', { bubbles: true })); });
    await clickSeg('tomorrow'); await page.waitForTimeout(200);
    s = await st();
    const tomorrow = await ymdLocal(1);
    ok('「明日」を押すと、日付の指定は解除され、明日が選ばれる', s.value === tomorrow && s.active === 'tomorrow' && s.pickText === '日付を選ぶ', JSON.stringify({ value: s.value, tomorrow, active: s.active, pick: s.pickText }));

    // 「日付を選ぶ」を押したときに、カレンダーを開こうとして失敗しても、画面は壊れない
    await page.click('#visitFilterDate'); await page.waitForTimeout(300);
    ok('「日付を選ぶ」を押しても、エラーにならない', errors.length === 0, errors.join(' | ').slice(0, 200));
    ok('横スクロールなし', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
  } catch (e) {
    ok('テストが最後まで走った', false, e.message.split('\n')[0]);
  } finally {
    await browser.close();
  }
  let fail = 0;
  for (const r of results) { if (!r.pass) fail++; console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra.slice(0, 200) + ']' : ''}`); }
  console.log(`\n${results.length - fail}/${results.length} passed`);
  process.exitCode = fail ? 1 : 0;
})();
