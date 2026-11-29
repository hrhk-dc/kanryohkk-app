// リンク取り込みで、店名・住所が自動で入り、推定・補完で入れたものが画面で分かる（テスト専用。Firebase は偽物。/api/maps-info は応答を差し替える）
// サーバー側の取り出し（店名と住所を分ける・住所をつなげる・近くの店を流用しない）は lib/maps-lookup.test.mjs で確認する。
// 実行：node tests/e2e/name-address-import-test.js http://localhost:8767
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8767';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
const STUB = src.split('const STUB = `')[1].split('`;\n\nconst SHOPS')[0];

const SEARCH_LINK = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('一蘭 渋谷店 東京都渋谷区道玄坂');
const SHORT = 'https://maps.app.goo.gl/AbCd1234efGh';

const base = { ok: true, lat: 35.662, lng: 139.699, prefecture: '東京都', city: '渋谷区', ward: '', town: '道玄坂', area: '東京都渋谷区', category: '飲食店', categoryGuess: false, categorySource: 'チェーン店の名前から', categoryDetail: '', categoryRaw: '', phone: '', hours: '', website: '', insta: '', notes: [], nameGuess: false, nameSource: '', addressGuess: false, addressSource: '' };
const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra: String(extra) });

async function open(browser, answer) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, timezoneId: 'Asia/Tokyo', locale: 'ja-JP' }); // 日本時間に固定（マップリストは日本時間で日付を数えるため。UTC のままだと、日本時間の0時〜9時にずれる）
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('ERR_FAILED')) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('https://www.gstatic.com/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: STUB });
    if (/\/api\/maps-info\?/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...base, ...answer(new URL(u).searchParams.get('url')) }) });
    if (/\/api\//.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, urls: {}, demos: [] }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  return { page, errors };
}
const paste = async (page, link) => {
  await page.evaluate(() => document.querySelector('.tab[data-tab="visits"]').click());
  await page.waitForTimeout(300);
  await page.evaluate((l) => { const b = document.getElementById('bulkLinks'); b.value = l; b.dispatchEvent(new Event('paste', { bubbles: true })); }, link);
  await page.waitForTimeout(1200);
};
const snap = (page) => page.evaluate(() => {
  const row = document.querySelector('#visitRows .row-card');
  const f = (id) => { const e = row.querySelector(`[data-field-id="${id}"]`); return e ? { value: e.value, guess: e.dataset.guess || '', note: !!e.closest('label').querySelector('.guess-note') } : null; };
  return { name: f('shopName'), address: f('address'), category: f('category'), prefecture: f('prefecture'), city: f('city'), notes: row.querySelectorAll('.guess-note').length, summary: row.querySelector('.row-summary').innerText, status: row.querySelector('.lookup-status')?.textContent || '' };
});

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  try {
    // 1) 検索の形のリンク：店名に住所が混ざっていた → 住所を除いた店名と、リンクの住所が、それぞれの欄に入る（推定の注記）
    {
      const { page, errors } = await open(browser, () => ({ name: '一蘭 渋谷店', nameGuess: true, nameSource: '検索の言葉から（住所を除きました）', address: '東京都渋谷区道玄坂', addressGuess: false, addressSource: 'リンクに書かれていた住所' }));
      await paste(page, SEARCH_LINK);
      const a = await snap(page);
      ok('店名の欄に、住所を除いた店名が入る', a.name.value === '一蘭 渋谷店', JSON.stringify(a.name));
      ok('住所の欄に、リンクの住所が入る', a.address.value === '東京都渋谷区道玄坂', JSON.stringify(a.address));
      ok('都道府県・市の欄も入る', a.prefecture.value === '東京都' && a.city.value === '渋谷区', JSON.stringify([a.prefecture, a.city]));
      ok('店名は推定の注記が出る（住所を除いた）', a.name.guess === 'name' && a.name.note, JSON.stringify(a.name));
      ok('住所はリンクに書かれていたものなので、推定の注記は出ない', !a.address.guess && !a.address.note, JSON.stringify(a.address));
      ok('要約の店名に「（推定）」が付く', /一蘭 渋谷店（推定）/.test(a.summary), a.summary);
      ok('ページのエラーなし（取り込み）', errors.length === 0, errors.join(' | '));
    }
    // 2) 座標から補った住所・推定の店名：注記が出て、直すとその項目の注記だけが消える。再描画しても残る
    {
      const { page } = await open(browser, () => ({ name: '一蘭 渋谷店', nameGuess: true, address: '東京都渋谷区宇田川町1', addressGuess: true, addressSource: '座標から引いた住所' }));
      await paste(page, SHORT);
      const a = await snap(page);
      ok('座標から補った住所：住所の欄に入り、注記が出る', a.address.value === '東京都渋谷区宇田川町1' && a.address.guess === 'address' && a.address.note, JSON.stringify(a.address));
      ok('店名・住所の注記が、それぞれ別に出る（2か所）', a.notes === 2, a.notes);
      await page.click('#addVisitRow');
      await page.waitForTimeout(400);
      const kept = await snap(page);
      ok('行を追加して再描画しても、店名・住所の注記は残る', kept.name.guess === 'name' && kept.address.guess === 'address' && kept.notes === 2, JSON.stringify([kept.name, kept.address]));
      // 住所を直す → 住所の注記だけが消え、店名の注記は残る
      await page.evaluate(() => {
        const e = document.querySelector('#visitRows .row-card [data-field-id="address"]');
        e.value = '東京都渋谷区神南1-22-7';
        e.dispatchEvent(new Event('input', { bubbles: true }));
        e.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await page.waitForTimeout(300);
      const fixed = await snap(page);
      ok('住所を直すと、住所の注記だけが消える（直した値は残る）', !fixed.address.guess && !fixed.address.note && fixed.address.value === '東京都渋谷区神南1-22-7' && fixed.name.guess === 'name', JSON.stringify([fixed.address, fixed.name]));
      await page.evaluate(() => {
        const e = document.querySelector('#visitRows .row-card [data-field-id="shopName"]');
        e.value = '一蘭 渋谷店 本館';
        e.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await page.waitForTimeout(300);
      const fixed2 = await snap(page);
      ok('店名を直すと、店名の注記も消え、要約の「（推定）」も消える', !fixed2.name.guess && !fixed2.name.note && !/（推定）/.test(fixed2.summary.split('\n')[0]), JSON.stringify([fixed2.name, fixed2.summary]));
    }
    // 3) 長いURL：店名・住所がリンク・OSMの店のデータから取れたとき（推定でない）は、注記を出さない
    {
      const { page } = await open(browser, () => ({ name: '一蘭 渋谷店', nameGuess: false, address: '東京都渋谷区神南一丁目22-7', addressGuess: false, addressSource: 'OpenStreetMap の店のデータ' }));
      await paste(page, 'https://www.google.com/maps/place/%E4%B8%80%E8%98%AD+%E6%B8%8B%E8%B0%B7%E5%BA%97/@35.6617,139.6987,17z');
      const a = await snap(page);
      ok('長いURL（推定でない）：店名・住所が入り、注記は出ない', a.name.value === '一蘭 渋谷店' && a.address.value === '東京都渋谷区神南一丁目22-7' && a.notes === 0 && !/（推定）/.test(a.summary), JSON.stringify(a));
    }
    // 4) 店名が取れなかったとき（リンクに店名がなく、近くにも店がない）：空欄のまま、エラーにはしない
    {
      const { page } = await open(browser, () => ({ name: '', address: '東京都渋谷区宇田川町1', addressGuess: true }));
      await paste(page, 'https://www.google.com/maps/@35.66205,139.699,19z');
      const a = await snap(page);
      ok('店名なし・住所は座標から：店名は空のまま、住所は入る（注記つき）', a.name.value === '' && a.address.value === '東京都渋谷区宇田川町1' && a.address.note, JSON.stringify([a.name, a.address]));
    }
  } catch (e) {
    ok('テストの実行（例外）', false, e.message);
  }
  await browser.close();
  let fail = 0;
  for (const r of results) { if (!r.pass) fail++; console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra && !r.pass ? '  ' + r.extra : ''}`); }
  console.log(`\n${results.length - fail}/${results.length} 通過`);
  process.exit(fail ? 1 : 0);
})();
