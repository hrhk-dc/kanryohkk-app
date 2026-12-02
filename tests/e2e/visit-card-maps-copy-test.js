// 訪問リストのカード：GoogleマップのURLは文字で出さず、「MapURLをコピー」を担当者名の右に置く（390px）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://localhost:8767';
const SHOTS = process.env.SHOTS || '/tmp';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
let STUB = src.match(/const STUB = `([\s\S]*?)`;/)[1];
const d = new Date(); const pad = (n) => String(n).padStart(2, '0');
const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const MAPS = 'https://maps.app.goo.gl/Q5TG7STaSBHMTkYo9?g_st=ic';
const seed = (id, caseNo, shop, person) => ({ id, caseNo, visitDate: today, authorUid: 'u1', authorEmail: 'tester', demoUrl: 'https://example.com/demo/' + id, items: [
  { id: 'shopName', type: 'text', label: '店舗名', value: shop }, { id: 'area', type: 'text', label: '地域', value: '埼玉県戸田市' },
  { id: 'time', type: 'time', label: '時間', value: '17:40' }, { id: 'personName', type: 'text', label: '担当者名', value: person },
  { id: 'mapsUrl', type: 'maps', label: 'GoogleマップのURL', value: MAPS } ] });
const SEEDS = [seed('s1', 'A058', 'ヤングボウリング倶楽部 ファンシーグレイズ', 'DC管理'), seed('s2', 'A059', 'リラクゼーション Anhinayu', '')];
STUB = STUB.replace('const VISITS = [];', `const VISITS = ${JSON.stringify(SEEDS)};`);

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra: String(extra) });

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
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
    await page.click('button.tab[data-tab="visits"]'); await page.waitForTimeout(900);
    const cards = await page.evaluate(() => [...document.querySelectorAll('#visitList .visit-item')].map((c) => {
      const name = [...c.querySelectorAll('.report-items dd')].find((dd) => /DC管理/.test(dd.textContent));
      const copy = [...c.querySelectorAll('button[data-copy]')].find((b) => b.textContent.trim() === 'MapURLをコピー');
      const nr = name?.querySelector('span')?.getBoundingClientRect(), cr = copy?.getBoundingClientRect();
      return { text: c.textContent, hasCopy: !!copy, copyVal: copy?.dataset.copy || '', sameRow: !!(nr && cr && Math.abs((nr.top + nr.bottom) / 2 - (cr.top + cr.bottom) / 2) < 12),
        copyRight: cr ? cr.left > (nr?.right || 0) : false, scrollW: document.documentElement.scrollWidth, vw: innerWidth };
    }));
    ok('訪問カードが2件出る', cards.length === 2, cards.length);
    const [a, b] = cards;
    cards.forEach((c, i) => {
      ok(`${i + 1}件目：「GoogleマップのURL」の見出しが出ない`, !c.text.includes('GoogleマップのURL'));
      ok(`${i + 1}件目：URLの文字が出ない`, !c.text.includes('maps.app.goo.gl'));
      ok(`${i + 1}件目：「MapURLをコピー」はある`, c.hasCopy && c.copyVal.includes('maps.app.goo.gl'), c.copyVal);
      ok(`${i + 1}件目：横にはみ出さない`, c.scrollW <= c.vw, `${c.scrollW}/${c.vw}`);
    });
    ok('担当者名と「MapURLをコピー」が同じ行で、ボタンが右', a && a.sameRow && a.copyRight, JSON.stringify(a && { sameRow: a.sameRow, copyRight: a.copyRight }));
    const first = page.locator('#visitList .visit-item').first();
    await first.scrollIntoViewIfNeeded();
    await first.screenshot({ path: path.join(SHOTS, 'visit-maps-copy-1.png') });
    await page.locator('#visitList .visit-item').nth(1).screenshot({ path: path.join(SHOTS, 'visit-maps-copy-2.png') });
    await first.locator('button[data-copy]', { hasText: 'MapURLをコピー' }).click();
    await page.waitForTimeout(300);
    const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
    ok('「MapURLをコピー」でGoogleマップのURLがコピーされる', clip.includes('maps.app.goo.gl'), clip);
    ok('コンソール・ページのエラーなし', errors.length === 0, errors.join(' | ').slice(0, 300));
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
