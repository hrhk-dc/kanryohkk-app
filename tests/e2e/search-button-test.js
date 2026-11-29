// 検索画面の「提案リストを作る」と、下のタブバーとの間（390px）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://localhost:8767';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
const STUB = src.match(/const STUB = `([\s\S]*?)`;/)[1];

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('https://www.gstatic.com/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: STUB });
    if (/\/api\//.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, urls: {}, demos: [], shops: [] }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  const results = [];
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    await page.click('.app-seg[data-app="ml"]');
    await page.waitForTimeout(900);
    const m = await page.evaluate(() => {
      const btn = document.getElementById('mlHost').shadowRoot.querySelector('.screen[data-screen="search"] .dock .btn.wide').getBoundingClientRect();
      const tabs = document.querySelector('#mainNav').getBoundingClientRect();
      return { gap: Math.round((tabs.top - btn.bottom) * 10) / 10, btnBottom: Math.round(btn.bottom), tabsTop: Math.round(tabs.top) };
    });
    console.log(JSON.stringify(m));
    // 以前は、ボタンの下端と下のタブの上端が重なっていた（間は0px）。10px 上げて、間が10px になる
    results.push({ name: '提案リストを作る と下のタブの間が空く（以前は0px）', pass: m.gap >= 8 && m.gap <= 16, extra: `${m.gap}px` });
  } catch (e) {
    results.push({ name: 'テストが最後まで走った', pass: false, extra: e.message.split('\n')[0] });
  } finally {
    await browser.close();
  }
  let fail = 0;
  for (const r of results) { if (!r.pass) fail++; console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}  [${r.extra}]`); }
  console.log(`\n${results.length - fail}/${results.length} passed`);
  process.exitCode = fail ? 1 : 0;
})();
