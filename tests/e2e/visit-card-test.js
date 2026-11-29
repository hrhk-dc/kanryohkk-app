// 訪問予定のカード：電話のリンクが出る／営業時間が不明な店は「営業時間は不明」1行だけ（390px）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://localhost:8767';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
const STUB = src.match(/const STUB = `([\s\S]*?)`;/)[1];
const ALL = { mon: '11:00〜21:00', tue: '11:00〜21:00', wed: '11:00〜21:00', thu: '11:00〜21:00', fri: '11:00〜21:00', sat: '11:00〜21:00', sun: '11:00〜21:00' };
const U = '時間不明';
const NOH = { mon: U, tue: U, wed: U, thu: U, fri: U, sat: U, sun: U };
const SHOP2 = { id: 'osm:node/456', name: '整体Y', industry: '整体・カイロ', group: 'other', types: [], address: '東京都テスト区2-2', lat: 35.661, lng: 139.701, hours: NOH, phone: '', website: '', insta: '', visited: false };
const SHOP = { id: 'osm:node/123', name: '寿司X', industry: '寿司・割烹', group: 'food', types: ['sushi'], address: '東京都テスト区1-1', lat: 35.6605, lng: 139.70, hours: ALL, phone: '03-0000-0000', website: '', insta: '', visited: false };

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
    if (u.endsWith('/api/ml-geocode')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, lat: 35.66, lng: 139.70, label: 'テスト区', viewport: null }) });
    if (u.endsWith('/api/ml-search')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shops: [SHOP, SHOP2], hasMore: false }) });
    if (/\/api\/(demo-url|demo-queue|maps-info)$/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, urls: {}, demos: [] }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  // 画面（shadow root の中）と下のタブの状態
  const state = () => page.evaluate(() => {
    const sr = document.getElementById('mlHost')?.shadowRoot;
    const screen = sr?.querySelector('.screen.active')?.dataset.screen || null;
    const tab = document.querySelector('#mainNav .ml-tab.active')?.dataset.mlNav || null;
    return { screen, tab, mode: document.body.classList.contains('mode-ml') };
  });
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    await page.click('.app-seg[data-app="ml"]');
    await page.waitForTimeout(900);
    await page.evaluate(() => { const i = document.getElementById('mlHost').shadowRoot.querySelector('#addr'); i.value = 'テスト区'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.evaluate(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="run-search"]').click());
    await page.waitForTimeout(1200);
    await page.evaluate(() => document.getElementById('mlHost').shadowRoot.querySelectorAll('[data-act="add"]').forEach((b) => b.click()));
    await page.waitForTimeout(800);
    await page.evaluate(() => document.querySelector('#mainNav .ml-tab[data-ml-nav="list"]').click());
    await page.waitForTimeout(900);
    const r = await page.evaluate(() => {
      const sr = document.getElementById('mlHost').shadowRoot;
      return [...sr.querySelectorAll('.screen.active .card.visit')].map((c) => ({
        name: c.querySelector('.shop-name').textContent,
        tel: c.querySelector('a[href^="tel:"]')?.getAttribute('href') || '',
        pills: c.querySelectorAll('.hpill').length,
        unknown: !!c.querySelector('.hours-unknown'),
      }));
    });
    console.log(JSON.stringify(r));
    const x = r.find((c) => c.name === '寿司X'), y = r.find((c) => c.name === '整体Y');
    ok('訪問予定のカードに電話のリンクが出る', x && x.tel === 'tel:03-0000-0000', JSON.stringify(x));
    ok('営業時間のある店は曜日ごとに出る', x && x.pills === 7 && !x.unknown, JSON.stringify(x));
    ok('電話の無い店にはリンクを出さない', y && !y.tel, JSON.stringify(y));
    ok('営業時間が不明な店は「営業時間は不明」1行だけ', y && y.pills === 0 && y.unknown, JSON.stringify(y));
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
