// 予定タブの訪問カード：2段目「デモURLをコピー・報告する」、3段目「編集・削除」（390px）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://localhost:8767';
const SHOTS = process.env.SHOTS || '/tmp';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
let STUB = src.match(/const STUB = `([\s\S]*?)`;/)[1];
const d = new Date(); const pad = (n) => String(n).padStart(2, '0');
const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const seed = (id, caseNo, shop, time, extra = {}) => ({ id, caseNo, visitDate: today, authorUid: 'u1', authorEmail: 'tester', demoUrl: 'https://example.com/demo/' + id, items: [
  { id: 'shopName', type: 'text', label: '店舗名', value: shop }, { id: 'area', type: 'text', label: '地域', value: '埼玉県蕨市' },
  { id: 'time', type: 'time', label: '時間', value: time }, { id: 'maps', type: 'maps', label: '地図', value: 'https://maps.google.com/?q=test' } ], ...extra });
const SEEDS = [seed('s1', 'A052', 'ミニカーショップセンチュリー', '13:00'), seed('s2', 'A053', '八百豊', '13:00')];
STUB = STUB.replace('const VISITS = [];', `const VISITS = ${JSON.stringify(SEEDS)};`);

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra: String(extra) });

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('https://www.gstatic.com/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: STUB });
    if (/\/api\//.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, urls: {}, demos: [], shops: [] }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    await page.click('button.tab[data-tab="today"]'); await page.waitForTimeout(800);
    const rows = await page.evaluate(() => [...document.querySelectorAll('#todayVisits .mini-row')].map((r) => {
      const top = (sel) => { const e = r.querySelector(sel); return e ? Math.round(e.getBoundingClientRect().top) : null; };
      const right = Math.max(...[...r.querySelectorAll('.btn')].map((b) => b.getBoundingClientRect().right));
      return { copy: top('[data-copy]'), report: top('[data-report-visit]'), edit: top('[data-sedit]'), del: top('[data-sdel]'),
        demo: top('.demo-open'), right, vw: innerWidth, scrollW: document.documentElement.scrollWidth };
    }));
    ok('訪問カードが2件出る', rows.length === 2, rows.length);
    rows.forEach((r, i) => {
      ok(`${i + 1}件目：デモURLをコピーと報告するが同じ段`, r.copy === r.report, JSON.stringify(r));
      ok(`${i + 1}件目：その段はデモサイトの下`, r.copy > r.demo, JSON.stringify(r));
      ok(`${i + 1}件目：編集と削除が同じ段`, r.edit === r.del, JSON.stringify(r));
      ok(`${i + 1}件目：編集・削除は報告するの下の段`, r.edit > r.report, JSON.stringify(r));
      ok(`${i + 1}件目：ボタンが画面からはみ出さない`, r.right <= r.vw && r.scrollW <= r.vw, JSON.stringify(r));
    });
    const card = await page.$('#todayVisits .mini-row');
    await card.screenshot({ path: path.join(SHOTS, 'sched-row-actions-card.png') });
    await page.screenshot({ path: path.join(SHOTS, 'sched-row-actions.png') });
  } catch (e) { ok('実行中にエラーなし', false, e.message); }
  ok('ページのエラーなし', errors.length === 0, errors.join(' | '));
  await browser.close();
  for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'} ${r.name}${r.pass ? '' : ' ' + r.extra}`);
  process.exit(results.every((r) => r.pass) ? 0 : 1);
})();
