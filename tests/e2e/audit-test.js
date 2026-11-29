// 全体の見直しで直した所の確認（テスト専用。Firebase は偽物。API は応答を差し替える）
// 実行：node tests/e2e/audit-test.js http://localhost:8767
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8767';

// 偽物の Firebase などは、integration-test.js のものをそのまま使う
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
const STUB = src.split('const STUB = `')[1].split('`;\n\nconst SHOPS')[0];

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra: String(extra) });
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const hours = Object.fromEntries(DAYS.map((k) => [k, '10:00〜20:00']));
const shop = (id, name, industry, group, lat) => ({ id, name, industry, group, address: '東京都テスト区', lat, lng: 139.7, rating: 0, reviews: 0, opened: null, staff: null, insta: '', visited: false, hours, score: 8, reasons: [] });
const SHOPS = [
  shop('a1', 'テスト寿司', '寿司・割烹', 'food', 35.66),
  shop('a2', 'テスト洋菓子', 'パン・洋菓子・和菓子', 'food', 35.661),
  shop('a3', 'テスト不動産', '売買・買取', 'other', 35.662),
  shop('a4', 'テスト美容室', '美容室（ヘア）', 'other', 35.663),
];

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, timezoneId: 'Asia/Tokyo', locale: 'ja-JP' }); // 日本時間に固定（マップリストは日本時間で日付を数えるため。UTC のままだと、日本時間の0時〜9時にずれる）
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('ERR_FAILED')) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('https://www.gstatic.com/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: STUB });
    if (u.endsWith('/api/ml-geocode')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, lat: 35.66, lng: 139.7, label: 'テスト区', viewport: null }) });
    if (u.endsWith('/api/ml-search')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shops: SHOPS }) });
    if (/\/api\/(demo-url|demo-queue|maps-info)$/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, urls: {}, demos: [] }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    // 1) このアプリについて：マップリストの説明があり、古い「三本線でタブを切り替える」は無い
    const about = await page.evaluate(() => {
      const t = document.querySelector('#tab-about');
      return { text: t.textContent, hasMl: [...t.querySelectorAll('h3')].some((h) => h.textContent.trim() === 'マップリスト') };
    });
    ok('このアプリについて：マップリストの節がある', about.hasMl);
    ok('このアプリについて：「三本線から、いつでもタブを切り替えられます」は無い', !about.text.includes('三本線（≡）から、いつでもタブを切り替えられます'));

    // 2) 並び順の選択肢に矢印の記号が無い
    const sortLabel = await page.evaluate(() => document.querySelector('#visitSort option[value="manual"]').textContent);
    ok('並び順（手動）：矢印の記号を使わない', !/[↑↓]/.test(sortLabel), sortLabel);

    // 3) マップリスト：検索 → 追加
    await page.click('.app-seg[data-app="ml"]');
    await page.waitForTimeout(900);
    await page.evaluate(() => {
      const r = document.getElementById('mlHost').shadowRoot;
      const i = r.querySelector('#addr');
      i.value = 'テスト区';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      r.querySelector('[data-act="run-search"]').click();
    });
    await page.waitForTimeout(1200);
    await page.evaluate(() => document.getElementById('mlHost').shadowRoot.querySelectorAll('[data-act="add"]').forEach((b) => b.click()));
    await page.waitForTimeout(900);

    // 4) 訪問NG一覧のシートが、下のタブの上に出る（タブの後ろに隠れない）
    await page.click('#menuBtn');
    await page.waitForTimeout(300);
    await page.evaluate(() => document.querySelector('[data-ml-act="block"]').click());
    await page.waitForTimeout(1200);
    const sheet = await page.evaluate(() => {
      const r = document.getElementById('mlHost').shadowRoot;
      const s = r.querySelector('.sheet');
      const close = r.querySelector('.sheet [data-close]');
      if (!s || !close) return null;
      const cb = close.getBoundingClientRect();
      // 閉じるボタンの位置で、いちばん手前にあるのが下のタブなら、隠れている
      const top = document.elementFromPoint(cb.left + cb.width / 2, cb.top + cb.height / 2);
      const hiddenByNav = !!top && !!top.closest('#mainNav');
      return { top: top && (top.id || top.className), closeUnderNav: hiddenByNav };
    });
    ok('訪問NG一覧：シートが表示され、閉じるボタンが下のタブに隠れない', sheet && !sheet.closeUnderNav, JSON.stringify(sheet));
    await page.screenshot({ path: `${process.env.SHOTS || '/tmp'}/audit-block-sheet.png` });
    await page.evaluate(() => document.getElementById('mlHost').shadowRoot.querySelector('.sheet [data-close]').click());
    await page.waitForTimeout(300);

    // 5) 日付を変えるシートでも、「日付未定にする」が下のタブに隠れない
    await page.evaluate(() => document.querySelector('.ml-tab[data-ml-nav="list"]').click());
    await page.waitForTimeout(500);
    await page.evaluate(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="pick-date"]').click());
    await page.waitForTimeout(800);
    const dp = await page.evaluate(() => {
      const r = document.getElementById('mlHost').shadowRoot;
      const none = r.querySelector('.sheet [data-act="dpick-none"]');
      if (!none) return null;
      const b = none.getBoundingClientRect();
      const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return { clickable: !!top && !top.closest('#mainNav'), top: top && (top.id || top.className) };
    });
    ok('日付を変えるシート：「日付未定にする」を押せる（下のタブの後ろにない）', dp && dp.clickable, JSON.stringify(dp));
    await page.evaluate(() => document.getElementById('mlHost').shadowRoot.querySelector('.sheet [data-close]').click());

    // 6) マップリストで入れた店の業種が、完了報告の業種の絞り込みに合う（細かいジャンル → 大きなくくり）
    await page.click('.app-seg[data-app="dc"]');
    await page.waitForTimeout(600);
    await page.evaluate(() => document.querySelector('.tab[data-tab="today"]').click());
    await page.evaluate(() => document.querySelector('#todaySeg [data-day="1"]').click());
    await page.waitForTimeout(500);
    const NAMES = ['テスト寿司', 'テスト洋菓子', 'テスト不動産', 'テスト美容室'];
    const shown = () => page.evaluate((ns) => ns.filter((n) => document.getElementById('appView').innerText.includes(n)).join(','), NAMES);
    ok('予定（明日）：マップリストから入れた4店が出る', (await shown()) === NAMES.join(','), await shown());
    const pick = async (v) => { await page.selectOption('#schedIndustry', v); await page.waitForTimeout(300); return shown(); };
    ok('業種「飲食店」：寿司とパン・洋菓子・和菓子が入る', (await pick('飲食店')) === 'テスト寿司,テスト洋菓子', await shown());
    ok('業種「不動産」：売買・買取が入る', (await pick('不動産')) === 'テスト不動産', await shown());
    ok('業種「美容院」：美容室が入る', (await pick('美容院')) === 'テスト美容室', await shown());
    ok('業種「その他」：4店のどれも入らない', (await pick('その他')) === '', await shown());
    // 7) マップリストから入れた店のGoogleマップのURLは、場所ID（OpenStreetMapのidは無効）ではなく、店名＋住所の検索
    await page.selectOption('#schedIndustry', '');
    await page.waitForTimeout(300);
    const links = await page.evaluate(() => [...document.querySelectorAll('#appView a[href*="google"], #appView [data-copy*="google"]')].map((a) => a.getAttribute('href') || a.dataset.copy));
    ok('GoogleマップのURL：場所ID（place_id）を使わない', links.length > 0 && links.every((l) => !/place_id/.test(l)), links.join(' | '));
    ok('GoogleマップのURL：店名と住所の検索になっている', links.some((l) => /maps\/search\/\?api=1&query=/.test(l) && decodeURIComponent(l).includes('テスト寿司 東京都テスト区')), links[0]);
    ok('ページのエラーなし', errors.length === 0, errors.join(' | '));
  } catch (e) {
    ok('テストの実行（例外）', false, e.message);
  }
  await browser.close();
  let fail = 0;
  for (const r of results) { if (!r.pass) fail++; console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra && !r.pass ? '  ' + r.extra : ''}`); }
  console.log(`\n${results.length - fail}/${results.length} 通過`);
  process.exit(fail ? 1 : 0);
})();
