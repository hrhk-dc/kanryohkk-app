// 下のタブ（#mainNav の .ml-tab）と、マップリストの表示中の画面が一致しているか（390px）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://localhost:8767';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
const STUB = src.match(/const STUB = `([\s\S]*?)`;/)[1];
const ALL = { mon: '11:00〜21:00', tue: '11:00〜21:00', wed: '11:00〜21:00', thu: '11:00〜21:00', fri: '11:00〜21:00', sat: '11:00〜21:00', sun: '11:00〜21:00' };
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
    if (u.endsWith('/api/ml-search')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shops: [SHOP], hasMore: false }) });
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
    const s0 = await state();
    console.log('after switch to ml:', JSON.stringify(s0));
    ok('マップリストに切り替えた直後、タブと画面が一致', s0.tab === s0.screen, JSON.stringify(s0));

    await page.evaluate(() => { const i = document.getElementById('mlHost').shadowRoot.querySelector('#addr'); i.value = 'テスト区'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.evaluate(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="run-search"]').click());
    await page.waitForTimeout(1200);
    const s1 = await state();
    console.log('after search:', JSON.stringify(s1));
    ok('検索を実行した後、タブと画面が一致', s1.tab === s1.screen, JSON.stringify(s1));

    // 再読み込み（起動し直し）：保存された画面が出るとき、タブも合う
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    await page.click('.app-seg[data-app="ml"]').catch(() => {});
    await page.waitForTimeout(1200);
    const s2 = await state();
    console.log('after reload:', JSON.stringify(s2));
    ok('起動し直しの後、タブと画面が一致', s2.tab === s2.screen, JSON.stringify(s2));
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
