// リンクの取り込みで、業種（ジャンル）がフォームの「業種」欄に入る（テスト専用。Firebase は偽物。/api/maps-info は応答を差し替える）
// 実際のURLの形（長いURL・短縮URL）を貼る。サーバー側の判定そのものは lib/maps-lookup.test.mjs で確認する。
// 実行：node tests/e2e/category-import-test.js http://localhost:8767
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8767';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
const STUB = src.split('const STUB = `')[1].split('`;\n\nconst SHOPS')[0];

const RAMEN_LONG = 'https://www.google.com/maps/place/%E4%B8%80%E8%98%AD+%E6%B8%8B%E8%B0%B7%E5%BA%97/@35.6617,139.6987,17z/data=!3m1!4b1!4m6!3m5!1s0x60188b1:0xabc!8m2!3d35.6620!4d139.6990!16s%2Fg%2F11abc?entry=ttu';
const SHORT = 'https://maps.app.goo.gl/AbCd1234efGh';
const hrs = Object.fromEntries(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((k) => [k, '10:00〜20:00']));

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra: String(extra) });

const info = (name, category, guess = false) => ({ ok: true, name, lat: 35.662, lng: 139.699, prefecture: '東京都', city: '', ward: '渋谷区', town: '宇田川町', area: '東京都渋谷区', address: '東京都渋谷区宇田川町', category, categoryGuess: guess, categoryDetail: '', categoryRaw: '', categorySource: guess ? '推定：店名の言葉から' : 'OpenStreetMap のタグ', phone: '', hours: '', website: '', insta: '', notes: [] });

async function open(browser, answer) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, timezoneId: 'Asia/Tokyo', locale: 'ja-JP' }); // 日本時間に固定（マップリストは日本時間で日付を数えるため。UTC のままだと、日本時間の0時〜9時にずれる）
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('ERR_FAILED')) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('https://www.gstatic.com/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: STUB });
    if (/\/api\/maps-info\?/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer(new URL(u).searchParams.get('url'))) });
    if (/\/api\/ml-search$/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shops: [{ id: 'osm:node/9', name: 'テスト洋菓子', industry: 'パン・洋菓子・和菓子', group: 'food', address: '東京都テスト区', lat: 35.66, lng: 139.7, rating: 0, reviews: 0, opened: null, staff: null, insta: '', visited: false, hours: hrs, score: 8, reasons: [] }] }) });
    if (/\/api\/ml-geocode$/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, lat: 35.66, lng: 139.7, label: 'テスト区', viewport: null }) });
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
  return page.evaluate(() => {
    const row = document.querySelector('#visitRows .row-card');
    const s = row && row.querySelector('[data-field-id="category"]');
    return { value: s ? s.value : null, guess: !!(s && s.dataset.guess), note: !!(row && row.querySelector('.guess-note')), open: !!(row && row.querySelector('.row-more')?.open), summary: row ? (row.querySelector('.row-summary')?.innerText || '') : '', status: row ? (row.querySelector('.lookup-status')?.textContent || '') : '' };
  });
};

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  try {
    // 1) サーバーが業種（7つの値）を返す → 長いURLでも短縮URLでも、フォームの業種欄に入る
    {
      const { page, errors } = await open(browser, (link) => info('一蘭 渋谷店', '飲食店'));
      const a = await paste(page, RAMEN_LONG);
      ok('長いURL：業種欄が「飲食店」になる', a.value === '飲食店', JSON.stringify(a));
      ok('長いURL：読み取った内容の要約に業種が出る', /飲食店/.test(a.summary), a.summary);
      await page.reload(); await page.waitForTimeout(1000);
      const b = await paste(page, SHORT);
      ok('短縮URL：業種欄が「飲食店」になる', b.value === '飲食店', JSON.stringify(b));
      ok('ページのエラーなし（取り込み）', errors.length === 0, errors.join(' | '));
    }
    // 2) 選択肢に無い名前（細かいジャンル）が返っても、黙って空にならず、大きなくくりに直して入る
    {
      const { page } = await open(browser, () => info('洋菓子店', 'パン・洋菓子・和菓子'));
      const a = await paste(page, RAMEN_LONG);
      ok('細かいジャンル（パン・洋菓子・和菓子）が来ても、業種欄は「飲食店」になる', a.value === '飲食店', JSON.stringify(a));
    }
    {
      const { page } = await open(browser, () => info('不動産屋', '売買・買取'));
      const a = await paste(page, RAMEN_LONG);
      ok('細かいジャンル（売買・買取）が来ても、業種欄は「不動産」になる', a.value === '不動産', JSON.stringify(a));
    }
    // 3) 推定で入れた業種：「推定」と分かる表示が出て、人がその場で直せる
    {
      const { page } = await open(browser, () => info('山田ヘアサロン', '美容院', true));
      const a = await paste(page, RAMEN_LONG);
      ok('推定：業種欄に値が入る', a.value === '美容院', JSON.stringify(a));
      ok('推定：「推定で入れました」の注記が出ている', a.note && a.guess, JSON.stringify(a));
      ok('推定：「確認・修正」が開いていて、業種欄が見える', a.open, JSON.stringify(a));
      ok('推定：要約の業種に「（推定）」が付く', /美容院（推定）/.test(a.summary), a.summary);
      ok('推定：状態表示に「推定」と根拠が出る', /推定：店名の言葉から/.test(a.status), a.status);
      // 再描画（別の行を追加）しても、推定の印は残る
      await page.click('#addVisitRow');
      await page.waitForTimeout(400);
      const kept = await page.evaluate(() => { const s = document.querySelector('#visitRows .row-card [data-field-id="category"]'); return { guess: !!s.dataset.guess, note: !!s.closest('label').querySelector('.guess-note'), value: s.value }; });
      ok('推定：行を追加して再描画しても、印と値が残る', kept.guess && kept.note && kept.value === '美容院', JSON.stringify(kept));
      // 人が選び直したら、推定の印は消え、選んだ値になる
      await page.selectOption('#visitRows .row-card [data-field-id="category"]', '飲食店');
      await page.waitForTimeout(300);
      const fixed = await page.evaluate(() => { const row = document.querySelector('#visitRows .row-card'); const s = row.querySelector('[data-field-id="category"]'); return { value: s.value, guess: !!s.dataset.guess, note: !!row.querySelector('.guess-note'), summary: row.querySelector('.row-summary').innerText }; });
      ok('選び直すと、推定の印が消え、選んだ値（飲食店）になる', fixed.value === '飲食店' && !fixed.guess && !fixed.note && !/推定/.test(fixed.summary), JSON.stringify(fixed));
    }
    // 3b) 手がかりがゼロのときは「その他」が推定で入る（空にしない）
    {
      const { page } = await open(browser, () => info('そのへんの店', 'その他', true));
      const a = await paste(page, RAMEN_LONG);
      ok('手がかりがゼロ：業種欄は「その他」（推定）になる', a.value === 'その他' && a.guess && a.note, JSON.stringify(a));
    }
    // 3c) OSM・チェーン名から決まった業種は、推定の表示を出さない
    {
      const { page } = await open(browser, () => info('一蘭 渋谷店', '飲食店', false));
      const a = await paste(page, RAMEN_LONG);
      ok('OSM・チェーン名で決まった業種：推定の表示は出ない', a.value === '飲食店' && !a.guess && !a.note && !/推定/.test(a.summary), JSON.stringify(a));
    }
    // 4) マップリストから訪問リストに入れた店の業種も、同じ7つの値（細かいジャンルではなく）で入る
    {
      const { page } = await open(browser, () => info('x', ''));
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
      await page.click('.app-seg[data-app="dc"]');
      await page.waitForTimeout(500);
      await page.evaluate(() => document.querySelector('.tab[data-tab="today"]').click());
      await page.evaluate(() => document.querySelector('#todaySeg [data-day="1"]').click());
      await page.waitForTimeout(500);
      await page.selectOption('#schedIndustry', '飲食店');
      await page.waitForTimeout(300);
      const shown = await page.evaluate(() => document.getElementById('appView').innerText.includes('テスト洋菓子'));
      ok('マップリストから入れた洋菓子店が、予定の業種「飲食店」に出る', shown);
      // 訪問リストの編集画面の業種欄にも、飲食店が入っている（選択肢に無い値で空にならない）
      await page.evaluate(() => document.querySelector('.tab[data-tab="visits"]').click());
      await page.waitForTimeout(300);
      const edit = await page.evaluate(() => { const b = document.querySelector('#visitList button[data-vedit]'); if (b) b.click(); return !!b; });
      await page.waitForTimeout(600);
      const v = await page.evaluate(() => document.querySelector('#visitRows [data-field-id="category"]')?.value);
      ok('訪問リストの編集画面：業種欄が「飲食店」になっている', edit && v === '飲食店', `edit=${edit} value=${v}`);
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
