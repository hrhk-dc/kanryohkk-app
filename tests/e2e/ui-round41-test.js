// Round 41：業種の大きなジャンル（12）→ 子ジャンルを選ぶ。子ジャンルは取得済みの結果から絞る（追加の検索はしない）（390px・変更箇所だけ）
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
const BIG = ['飲食店', '美容院', '理容室', 'アパレル', '整体', '整骨院', '不動産', '建築', '土木', '教室', 'スクール', 'その他'];
// 近い順：美容（約55m）・寿司（約110m）・理容（約220m）・学習塾（約330m）
const SHOPS = [
  { id: 'a', name: 'ヘアA', industry: '美容室（ヘア）', group: 'other', lat: 35.6605, lng: 139.70 },
  { id: 'b', name: '寿司B', industry: '寿司・割烹', group: 'food', lat: 35.6610, lng: 139.70 },
  { id: 'c', name: '理容C', industry: '理容室・バーバー', group: 'other', lat: 35.6620, lng: 139.70 },
  { id: 'd', name: '塾D', industry: '学習塾（個別指導・小中高）', group: 'other', lat: 35.6630, lng: 139.70 },
].map((s) => ({ ...s, address: '東京都テスト区1-1', hours: ALL, phone: '03-0000-0000', website: '', insta: '', visited: false }));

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
  const SHADOW = 'document.getElementById("mlHost").shadowRoot';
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

    // 1) 大きなジャンルは12、この順
    const big = await sr(() => [...document.getElementById('mlHost').shadowRoot.querySelectorAll('.gtabs .gtab')].map((b) => (b.firstChild.textContent || '').trim()));
    ok('業種の大タブ：全て、12の大きなジャンル（この順。飲食店以外のタブはない）', big.join('/') === '全て/飲食店/美容院/理容室/アパレル/整体/整骨院/不動産/建築/土木/教室/スクール/その他', big.join('/'));
    ok('大きなジャンルを押す前は、細かいジャンルは出ない', (await sr(() => !document.getElementById('mlHost').shadowRoot.querySelector('.genre-kids'))) === true);

    // 2) 美容院を押すと、その子ジャンルだけが出る
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('.gtab[data-name="美容院"]').click());
    await wait(page, 300);
    const beauty = await sr(() => [...document.getElementById('mlHost').shadowRoot.querySelectorAll('.genre-kids .chip')].map((c) => c.dataset.name));
    ok('美容院の子ジャンルは、美容室（ヘア）・ネイル・まつげ・エステ・脱毛', beauty.join('/') === '美容室（ヘア）/ネイル・まつげ/エステ・脱毛', beauty.join('/'));
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('.genre-kids [data-name="美容室（ヘア）"]').click());
    await wait(page, 200);
    // 3) 理容室の子を選ぶ（別の大きなジャンル）→ 両方の選びが残り、数の印が付く
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('.gtab[data-name="理容室"]').click());
    await wait(page, 200);
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('.genre-kids [data-name="理容室・バーバー"]').click());
    await wait(page, 200);
    const badges = await sr(() => [...document.getElementById('mlHost').shadowRoot.querySelectorAll('.gtab .genre-n')].map((n) => n.textContent + ':' + n.parentElement.dataset.name));
    ok('選んだ子ジャンルの数が、大きなジャンルの右に出る（美容院1・理容室1）', badges.includes('1:美容院') && badges.includes('1:理容室'), badges.join(','));
    const kidsOfRiyo = await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('.genre-kids [data-name="理容室・バーバー"]').classList.contains('on'));
    ok('選んだ子ジャンルには印（on）が付く', kidsOfRiyo === true, String(kidsOfRiyo));

    // 4) 結果：美容と理容の2つだけ。追加の検索はしない
    const before = calls;
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="run-search"]').click());
    await wait(page, 800);
    const got = await names();
    ok('美容と理容の2店だけ出る（寿司・塾は出ない）', got.sort().join(',') === 'ヘアA,理容C', got.join(','));
    ok('ジャンルで絞っても、検索はし直さない', calls === before, `before=${before} after=${calls}`);

    // 5) 全部外す
    await page.evaluate(() => document.querySelector('#mainNav [data-ml-nav="search"]').click());
    await wait(page, 400);
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="gt-clear"]').click());
    await wait(page, 200);
    const cleared = await sr(() => document.querySelectorAll('#mlHost .genre-n').length);
    ok('全部外すと、数の印も消える', cleared === 0, String(cleared));

    // 6) 画面（確認用）
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('.gtab[data-name="スクール"]').click());
    await wait(page, 300);
    const school = await sr(() => [...document.getElementById('mlHost').shadowRoot.querySelectorAll('.genre-kids .chip')].map((c) => c.dataset.name));
    ok('スクールの子ジャンルは、スクール（語学・教習・専門）', school.join('/') === 'スクール（語学・教習・専門）', school.join('/'));
    await sr(() => document.getElementById('mlHost').shadowRoot.querySelector('#s-ind').scrollIntoView({ block: 'start' }));
    await wait(page, 200);
    await page.screenshot({ path: `${SHOTS}/r41-genre.png` });

    ok('390px：横スクロールなし', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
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
