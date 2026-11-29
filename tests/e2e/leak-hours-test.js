// 候補の除外（サイトのある店・チェーン店）と、営業時間の表示（390px）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://localhost:8767';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
const STUB = src.match(/const STUB = `([\s\S]*?)`;/)[1];
const ALL = { mon: '11:00〜21:00', tue: '11:00〜21:00', wed: '11:00〜21:00', thu: '11:00〜21:00', fri: '11:00〜21:00', sat: '11:00〜21:00', sun: '11:00〜21:00' };
const UNK = { mon: '時間不明', tue: '時間不明', wed: '時間不明', thu: '時間不明', fri: '時間不明', sat: '時間不明', sun: '時間不明' };
const mk = (id, name, extra = {}) => ({ id, name, industry: '寿司・割烹', group: 'food', types: ['sushi'], address: '東京都テスト区1-1', lat: 35.6605, lng: 139.70, hours: ALL, phone: '03-0000-0000', website: '', insta: '', brand: '', visited: false, ...extra });
const SHOPS = [
  mk('osm:node/1', '寿司A'),
  mk('osm:node/2', '時間不明の寿司B', { hours: UNK }),
  mk('osm:node/3', 'サイトありの寿司C', { website: 'https://c.example' }),
  mk('osm:node/4', 'チェーンの寿司D', { brand: 'チェーン寿司' }),
];

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra: String(extra) });

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('https://www.gstatic.com/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: STUB });
    if (u.endsWith('/api/ml-geocode')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, lat: 35.66, lng: 139.70, label: 'テスト区', viewport: null }) });
    if (u.endsWith('/api/ml-search')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shops: SHOPS, hasMore: false }) });
    if (/\/api\/(demo-url|demo-queue|maps-info)$/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, urls: {}, demos: [] }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  const names = () => page.evaluate(() => [...document.getElementById('mlHost').shadowRoot.querySelectorAll('#pList .shop-name')].map((n) => n.textContent.trim()));
  const timeTexts = () => page.evaluate(() => [...document.getElementById('mlHost').shadowRoot.querySelectorAll('#pList .vtime')].map((n) => n.textContent.trim()));
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    await page.click('.app-seg[data-app="ml"]');
    await page.waitForTimeout(900);
    await page.evaluate(() => { const i = document.getElementById('mlHost').shadowRoot.querySelector('#addr'); i.value = 'テスト区'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.evaluate(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="run-search"]').click());
    await page.waitForTimeout(1200);
    const shown = await names();
    ok('サイトのある店は出ない', !shown.includes('サイトありの寿司C'), JSON.stringify(shown));
    ok('チェーンの店は出ない', !shown.includes('チェーンの寿司D'), JSON.stringify(shown));
    ok('普通の店は出る', shown.includes('寿司A'), JSON.stringify(shown));
    const times = await timeTexts();
    ok('営業時間が分からない店は「時間不明」ではなく「営業時間は不明」と出る', shown.includes('時間不明の寿司B') && !times.includes('時間不明'), JSON.stringify({ shown, times }));

    // 古い版の保存（サイトのある店が入っている）を、再読み込みしても出さない
    await page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('vla:ui') || '{}');
      saved.pool = [...(saved.pool || []), { id: 'osm:node/3', name: 'サイトありの寿司C', industry: '寿司・割烹', group: 'food', address: 'x', lat: 35.66, lng: 139.7, hours: {}, website: 'https://c.example', brand: '', distance: 10, sub: {}, total5: 0, overall: 0, reasons: [] }];
      localStorage.setItem('vla:ui', JSON.stringify(saved));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    await page.click('.app-seg[data-app="ml"]').catch(() => {});
    await page.evaluate(() => document.getElementById('mlHost').shadowRoot.querySelector('.tab.ml-tab[data-ml-nav="proposal"], #mainNav .ml-tab[data-ml-nav="proposal"]')?.click());
    await page.waitForTimeout(900);
    const reloaded = await names();
    ok('保存されていた候補の中のサイトのある店も、再読み込み後は出ない', !reloaded.includes('サイトありの寿司C'), JSON.stringify(reloaded));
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
