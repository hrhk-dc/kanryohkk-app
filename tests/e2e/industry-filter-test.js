// 業種の絞り込み：選んだ大ジャンル・子ジャンルと、提案リストに出る店の業種が合うか（390px）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://localhost:8767';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
const STUB = src.match(/const STUB = `([\s\S]*?)`;/)[1];
const ALL = { mon: '11:00〜21:00', tue: '11:00〜21:00', wed: '11:00〜21:00', thu: '11:00〜21:00', fri: '11:00〜21:00', sat: '11:00〜21:00', sun: '11:00〜21:00' };
const mk = (id, name, industry, group, types = []) => ({ id, name, industry, group, types, address: '東京都テスト区1-1', lat: 35.6605, lng: 139.70, hours: ALL, phone: '03-0000-0000', website: '', insta: '', visited: false });
const SHOPS = [
  mk('osm:node/1', '寿司X', '寿司・割烹', 'food', ['sushi']),
  mk('osm:node/2', 'ヘアY', '美容室（ヘア）', 'other'),
  mk('osm:node/3', '整体Z', '整体・カイロ', 'other'),
  mk('osm:node/4', '学習塾W', '学習塾（個別指導・小中高）', 'other'),
];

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
    if (u.endsWith('/api/ml-search')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shops: SHOPS, hasMore: false }) });
    if (/\/api\/(demo-url|demo-queue|maps-info)$/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, urls: {}, demos: [] }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  const inSr = (fn, arg) => page.evaluate(fn, arg);
  const shownIndustries = () => page.evaluate(() => [...(document.getElementById('mlHost').shadowRoot.querySelectorAll('#pList .tag') || [])].map((t) => t.textContent.trim()));
  const clickAct = (act, sel) => page.evaluate(([a, s]) => document.getElementById('mlHost').shadowRoot.querySelector(`[data-act="${a}"]${s || ''}`)?.click(), [act, sel || '']);
  // 全部外す：右上の「全てを外す」（2回押すと、選びが空になる）
  const clearAll = () => page.evaluate(() => (() => { const r = document.getElementById('mlHost').shadowRoot; r.querySelector('#genreAll').click(); if (r.querySelector('#genreAll').textContent.trim() === '全てを外す') r.querySelector('#genreAll').click(); })());
  const goTab = (nav) => page.evaluate((n) => document.querySelector(`#mainNav .ml-tab[data-ml-nav="${n}"]`)?.click(), nav);
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    await page.click('.app-seg[data-app="ml"]');
    await page.waitForTimeout(900);
    await inSr(() => { const i = document.getElementById('mlHost').shadowRoot.querySelector('#addr'); i.value = 'テスト区'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    await clickAct('run-search');
    await page.waitForTimeout(1200);
    const all = await shownIndustries();
    ok('絞り込みなしでは、4業種すべてが出る', all.length === 4, JSON.stringify(all));

    // 1) 大ジャンル「美容院」→ 子「美容室（ヘア）」
    await goTab('search'); await page.waitForTimeout(300);
    await clickAct('gt-genre', '[data-name="美容・理容"]'); await page.waitForTimeout(200);
    await clickAct('gt-kid', '[data-name="美容室（ヘア）"]'); await page.waitForTimeout(200);
    await goTab('proposal'); await page.waitForTimeout(500);
    const a = await shownIndustries();
    ok('美容院→美容室（ヘア）を選ぶと、美容室だけが出る', a.length === 1 && a[0] === '美容室（ヘア）', JSON.stringify(a));

    // 2) 大ジャンル「飲食店」→ 子「寿司・割烹」
    await goTab('search'); await page.waitForTimeout(300);
    await clearAll(); await page.waitForTimeout(150);
    await clickAct('gt-genre', '[data-name="飲食店"]'); await page.waitForTimeout(200);
    await clickAct('gt-kid', '[data-name="寿司・割烹"]'); await page.waitForTimeout(200);
    await goTab('proposal'); await page.waitForTimeout(500);
    const b = await shownIndustries();
    ok('飲食店→寿司・割烹を選ぶと、寿司だけが出る', b.length === 1 && b[0] === '寿司・割烹', JSON.stringify(b));

    // 3) 大ジャンル「その他」にない業種（学習塾）を、大ジャンル「美容院」の中で選んだ後
    await goTab('search'); await page.waitForTimeout(300);
    await clearAll(); await page.waitForTimeout(150);
    await clickAct('gt-genre', '[data-name="教室・スクール"]'); await page.waitForTimeout(200);
    await clickAct('gt-kid', '[data-name="学習塾（個別指導・小中高）"]'); await page.waitForTimeout(200);
    await goTab('proposal'); await page.waitForTimeout(500);
    const c = await shownIndustries();
    ok('教室→学習塾を選ぶと、学習塾だけが出る', c.length === 1 && c[0] === '学習塾（個別指導・小中高）', JSON.stringify(c));
    // 4) 飲食店で寿司を選んだあと、美容院の大タブを開く（寿司は美容院の中に無い）
    await goTab('search'); await page.waitForTimeout(300);
    await clearAll(); await page.waitForTimeout(150);
    await clickAct('gt-genre', '[data-name="飲食店"]'); await page.waitForTimeout(200);
    await clickAct('gt-kid', '[data-name="寿司・割烹"]'); await page.waitForTimeout(200);
    await clickAct('gt-genre', '[data-name="美容・理容"]'); await page.waitForTimeout(200);
    const kidsShown = await page.evaluate(() => [...document.getElementById('mlHost').shadowRoot.querySelectorAll('.genre-kids .chip.on')].map((b) => b.textContent.trim()));
    const sumText = await page.evaluate(() => document.getElementById('mlHost').shadowRoot.querySelector('#s-ind .genre-sum')?.textContent || '');
    await goTab('proposal'); await page.waitForTimeout(500);
    const d = await shownIndustries();
    console.log('case4 美容院を開いたときの選択表示: kids on=' + JSON.stringify(kidsShown) + ' sum=' + sumText + ' list=' + JSON.stringify(d));
    ok('美容院を開いても、選んだ寿司の店は、選んだ通りに出る（隠れた選択で空にならない）', d.length === 1 && d[0] === '寿司・割烹', JSON.stringify({ d, kidsShown, sumText }));

    // 5) 寿司を選んだまま、再読み込み（保存された状態が戻る）
    await goTab('search'); await page.waitForTimeout(300);
    await clearAll(); await page.waitForTimeout(150);
    await clickAct('gt-genre', '[data-name="飲食店"]'); await page.waitForTimeout(200);
    await clickAct('gt-kid', '[data-name="寿司・割烹"]'); await page.waitForTimeout(800);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    await page.click('.app-seg[data-app="ml"]').catch(() => {});
    await page.waitForTimeout(1200);
    const e = await shownIndustries();
    ok('再読み込み後も、寿司だけが出る', e.length === 1 && e[0] === '寿司・割烹', JSON.stringify(e));
    // 6) 飲食店で検索したあと、美容院に変えたとき、提案の見出し（何を探したか）が今の選びと合うか
    await goTab('search'); await page.waitForTimeout(300);
    await clearAll(); await page.waitForTimeout(150);
    await clickAct('gt-all'); await page.waitForTimeout(150);
    await clickAct('gt-genre', '[data-name="飲食店"]'); await page.waitForTimeout(200);
    await clickAct('run-search'); await page.waitForTimeout(1200);
    await goTab('search'); await page.waitForTimeout(300);
    await clickAct('gt-genre', '[data-name="飲食店"]'); await page.waitForTimeout(150);
    await clickAct('gt-genre', '[data-name="美容・理容"]'); await page.waitForTimeout(200);
    await goTab('proposal'); await page.waitForTimeout(500);
    const f = await shownIndustries();
    const head = await page.evaluate(() => document.getElementById('mlHost').shadowRoot.querySelector('#pSummary')?.textContent || '');
    console.log('case6 summary=' + head + ' list=' + JSON.stringify(f));
    ok('見出しの「業種」が、今の選び（美容院＝飲食店以外）と合う', /飲食店以外/.test(head) && !/全て/.test(head), head);

    // 7) 飲食店を開いたあと「全てを選択」：全部の業種が選ばれたので、提案は4件すべて出る
    await goTab('search'); await page.waitForTimeout(300);
    await clearAll(); await page.waitForTimeout(150);
    await clickAct('gt-genre', '[data-name="飲食店"]'); await page.waitForTimeout(150);
    await clickAct('gt-select-all'); await page.waitForTimeout(200);
    await goTab('proposal'); await page.waitForTimeout(500);
    const g = await shownIndustries();
    ok('飲食店を開いて「全てを選択」すると、全業種（4件）が出る', g.length === 4, JSON.stringify(g));

    ok('エラーなし', errors.length === 0, errors.join(' | ').slice(0, 300));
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
