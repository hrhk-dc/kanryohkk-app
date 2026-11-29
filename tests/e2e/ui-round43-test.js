// Round 43：業種の選び方（UI）：大タブを横にスクロールして選ぶ・子ジャンルは小タブ・「この中を全部選択」（390px・変更箇所だけ）
// 絞り込みは取得済みの結果だけ（ml-search を呼ばない）。Firebase は偽物、API は差し替える
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const SHOTS = process.env.SHOTS || '/tmp';
const BASE = process.argv[2] || 'http://localhost:8767';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
const STUB = src.match(/const STUB = `([\s\S]*?)`;/)[1];

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra: String(extra) });
const wait = (page, ms) => page.waitForTimeout(ms);

const ALL = { mon: '11:00〜21:00', tue: '11:00〜21:00', wed: '11:00〜21:00', thu: '11:00〜21:00', fri: '11:00〜21:00', sat: '11:00〜21:00', sun: '11:00〜21:00' };
const SHOPS = [
  { id: 'a', name: 'ヘアA', industry: '美容室（ヘア）', group: 'other', lat: 35.6605 },
  { id: 'b', name: '寿司B', industry: '寿司・割烹', group: 'food', lat: 35.6610 },
  { id: 'c', name: '理容C', industry: '理容室・バーバー', group: 'other', lat: 35.6620 },
  { id: 'd', name: 'ネイルD', industry: 'ネイル・まつげ', group: 'other', lat: 35.6630 },
].map((s) => ({ ...s, lng: 139.70, address: '東京都テスト区1-1', hours: ALL, phone: '03-0000-0000', website: '', insta: '', visited: false }));

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  let calls = 0;
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('ERR_FAILED')) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('https://www.gstatic.com/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: STUB });
    if (u.endsWith('/api/ml-geocode')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, lat: 35.66, lng: 139.70, label: 'テスト区', viewport: null }) });
    if (u.endsWith('/api/ml-search')) { calls += 1; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shops: SHOPS, hasMore: false }) }); }
    if (/\/api\/(demo-url|demo-queue|maps-info)$/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, urls: {}, demos: [] }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  const sr = (fn, arg) => page.evaluate(fn, arg);
  const names = () => sr(() => { const r = document.getElementById('mlHost').shadowRoot; const a = [...r.querySelectorAll('#pList .shop .shop-name')]; const b = a.length ? a : [...r.querySelectorAll('#pList .map-order .map-name')]; return b.map((n) => n.textContent.trim()); });
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await wait(page, 900);
    await page.click('.app-seg[data-app="ml"]'); await wait(page, 900);
    await sr(() => { const i = document.getElementById('mlHost').shadowRoot.querySelector('#addr'); i.value = 'テスト区'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="run-search"]').click());
    await wait(page, 900);
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="search"]').click());
    await wait(page, 500);

    // 1) 大タブは横にスクロールできる（はみ出す分は横へ）
    const row = await sr(() => {
      const t = document.getElementById('mlHost').shadowRoot.querySelector('.gtabs');
      const cs = getComputedStyle(t);
      return { overflowX: cs.overflowX, scrollW: t.scrollWidth, clientW: t.clientWidth, tabs: t.querySelectorAll('.gtab').length, sel: !!document.getElementById('mlHost').shadowRoot.querySelector('.gtabs .gtab.on') };
    });
    ok('大タブは横スクロール（はみ出す分は横へ）', row.overflowX === 'auto' && row.scrollW > row.clientW && row.tabs === 7, JSON.stringify(row));

    // 2) 美容院を押すと、子ジャンルの小タブが出る（この中を全部選択のボタンも）
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('.gtab[data-name="美容・理容"]').click());
    await wait(page, 300);
    const kids = await sr(() => {
      const r = document.getElementById('mlHost').shadowRoot;
      return { kids: [...r.querySelectorAll('.genre-kids .chip')].map((c) => c.dataset.name), btn: r.querySelector('[data-act="gt-all-kids"]')?.textContent.trim() || '' };
    });
    ok('美容・理容の子ジャンルが小タブで出る（4つ）', kids.kids.join('/') === '美容室（ヘア）/ネイル・まつげ/エステ・脱毛/理容室・バーバー', kids.kids.join('/'));
    ok('「この中を全部選択」のボタンが出る', kids.btn === 'この中を全部選択', kids.btn);

    // 3) この中を全部選択：子ジャンルが全部選ばれる → 数の印・ボタンの文字が変わる → もう一度で外れる
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="gt-all-kids"]').click());
    await wait(page, 300);
    const all1 = await sr(() => {
      const r = document.getElementById('mlHost').shadowRoot;
      return { on: [...r.querySelectorAll('.genre-kids .chip.on')].length, badge: r.querySelector('.gtab[data-name="美容・理容"] .genre-n')?.textContent, btn: r.querySelector('[data-act="gt-all-kids"]').textContent.trim() };
    });
    ok('この中を全部選択で、子ジャンル4つが全部選ばれる（美容・理容の数は4）', all1.on === 4 && all1.badge === '4', JSON.stringify(all1));
    ok('ボタンの文字は「この中を全部外す」に変わる', all1.btn === 'この中を全部外す', all1.btn);
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="gt-all-kids"]').click());
    await wait(page, 300);
    const all2 = await sr(() => document.getElementById('mlHost').shadowRoot.querySelectorAll('.genre-kids .chip.on').length);
    ok('もう一度押すと、全部外れる', all2 === 0, String(all2));

    // 4) 小タブを1つずつ選ぶ → 結果は美容（ヘア）だけ。ml-search は呼ばない
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('.genre-kids [data-name="美容室（ヘア）"]').click());
    await wait(page, 200);
    const before = calls;
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="run-search"]').click());
    await wait(page, 800);
    const got = await names();
    ok('美容室（ヘア）だけを選ぶと、その店だけ出る', got.join(',') === 'ヘアA', got.join(','));
    ok('絞り込みで検索はし直さない', calls === before, `before=${before} after=${calls}`);

    // 5) 別の大タブ（飲食店）も選べる。選んだものは両方残る（数の印で分かる）
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('.gtab[data-name="飲食店"]').click());
    await wait(page, 200);
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('.genre-kids [data-name="寿司・割烹"]').click());
    await wait(page, 200);
    const badges = await sr(() => [...document.getElementById('mlHost').shadowRoot.querySelectorAll('.gtab .genre-n')].map((n) => n.parentElement.dataset.name + ':' + n.textContent));
    ok('別の大タブを選んでも、前に選んだ美容の印は残る', badges.includes('美容・理容:1') && badges.includes('飲食店:1'), badges.join(','));

    // 6) 画面（確認用）：大タブ・子ジャンル・この中を全部選択（検索の画面に戻してから）
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="search"]').click());
    await wait(page, 500);
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('.gtab[data-name="美容・理容"]').click());
    await wait(page, 200);
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('#s-ind').scrollIntoView({ block: 'start' }));
    await wait(page, 200);
    await page.screenshot({ path: `${SHOTS}/r43-tabs.png` });

    ok('390px：横スクロールなし（ページ全体）', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
    ok('コンソールエラーなし', errors.length === 0, errors.join(' | '));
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
