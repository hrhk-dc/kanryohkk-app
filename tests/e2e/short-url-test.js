// 訪問リスト：短縮URL（maps.app.goo.gl）と長いURLの、どちらでも取り込める（テスト専用。Firebase は偽物。/api/maps-info は応答を差し替える）
// 展開そのもの（リダイレクトをたどる処理）は lib/maps-url.test.mjs で確認する。ここは、画面が短縮URLを弾かずにAPIへ渡し、結果をカードに入れることの確認。
// 実行：node tests/e2e/short-url-test.js http://localhost:8767
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8767';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
const STUB = src.split('const STUB = `')[1].split('`;\n\nconst SHOPS')[0];

const SHORT = 'https://maps.app.goo.gl/AbCd1234';
const LONG = 'https://www.google.com/maps/place/%E9%95%B7%E3%81%84%E5%BA%97/@35.6595,139.7005,17z/data=!4m2!3m1!1s0x0:0x0';
const info = (name) => ({ ok: true, name, lat: 35.66, lng: 139.7, prefecture: '東京都', city: '', ward: '渋谷区', town: '', area: '東京都渋谷区', address: '東京都渋谷区道玄坂1-1', category: '寿司・割烹', categoryRaw: '', categorySource: 'OpenStreetMap のタグ', phone: '', hours: '', website: '', insta: '', notes: [] });

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra: String(extra) });

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, timezoneId: 'Asia/Tokyo', locale: 'ja-JP' }); // 日本時間に固定（マップリストは日本時間で日付を数えるため。UTC のままだと、日本時間の0時〜9時にずれる）
  const page = await ctx.newPage();
  const errors = [];
  const asked = [];
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('ERR_FAILED')) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('https://www.gstatic.com/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: STUB });
    if (/\/api\/maps-info\?/.test(u)) {
      const link = new URL(u).searchParams.get('url');
      asked.push(link);
      const name = link === SHORT ? '短縮の店' : link === LONG ? '長いURLの店' : '不明の店';
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(info(name)) });
    }
    if (/\/api\//.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, urls: {}, demos: [], shops: [] }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => document.querySelector('.tab[data-tab="visits"]').click());
    await page.waitForTimeout(400);

    // 1) 短縮URLと長いURLを一緒に貼る：どちらもカードになり、APIには貼ったURLのまま渡る（展開はサーバー側）
    await page.evaluate(([s, l]) => {
      const box = document.getElementById('bulkLinks');
      box.value = `${s}\n${l}`;
      box.dispatchEvent(new Event('paste', { bubbles: true }));
    }, [SHORT, LONG]);
    await page.waitForTimeout(1500);
    const cards = await page.evaluate(() => [...document.querySelectorAll('#visitRows .row-card')].map((c) => ({
      url: c.querySelector('input[type="url"]')?.value || '',
      shop: [...c.querySelectorAll('[data-field-id="shopName"]')].map((e) => e.value)[0] || '',
      status: c.querySelector('.lookup-status')?.textContent || '',
    })));
    ok('短縮URLと長いURLが、2件のカードになる', cards.length === 2, JSON.stringify(cards.map((c) => c.url)));
    ok('短縮URLのカードにも、読み取った店名が入る', cards.some((c) => c.url === SHORT && c.shop === '短縮の店'), JSON.stringify(cards));
    ok('長いURLのカードにも、今までどおり店名が入る（回帰）', cards.some((c) => c.url === LONG && c.shop === '長いURLの店'), JSON.stringify(cards));
    ok('短縮URLがAPIへ、そのまま渡っている', asked.includes(SHORT), asked.join(' | '));
    ok('読み取りエラーの表示が出ていない', cards.every((c) => !/読み取れませんでした/.test(c.status)), cards.map((c) => c.status).join(' | '));

    // 2) 保存時の入力チェック：短縮URLでもエラーにならない
    const err = await page.evaluate(async () => {
      document.getElementById('saveVisits').click();
      await new Promise((r) => setTimeout(r, 1200));
      return document.getElementById('visitError').textContent.trim();
    });
    ok('保存：短縮URLがあっても、入力エラーにならない', !/URL/.test(err) && err === '', err);

    // 3) 保存後、訪問リストに短縮URLのまま残っている（入力どおり保存）
    await page.waitForTimeout(500);
    const saved = await page.evaluate(() => document.getElementById('tab-visits').innerText);
    ok('保存：訪問リストに「短縮の店」と「長いURLの店」が出る', /短縮の店/.test(saved) && /長いURLの店/.test(saved), saved.slice(0, 80));

    // 4) 手入力の行のURL欄に短縮URLを入れても、検証でエラーにならず、読み取りが走る
    asked.length = 0;
    await page.click('#addVisitRow');
    await page.waitForTimeout(300);
    const url2 = 'https://goo.gl/maps/ZzZz9999';
    await page.evaluate((u) => {
      const rows = [...document.querySelectorAll('#visitRows .row-card')];
      const el = rows[rows.length - 1].querySelector('input[type="url"]');
      el.value = u;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, url2);
    await page.waitForTimeout(800);
    ok('goo.gl/maps の短縮URLも、読み取りに渡る', asked.includes(url2), asked.join(' | '));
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
