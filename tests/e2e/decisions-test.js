// 全体監査の判断事項（短縮リンクの案内・「Googleの評価」欄・業種タブの説明・訪問リストのMaplistボタン）の確認
// 実行：node tests/e2e/decisions-test.js http://localhost:8767（テスト専用。Firebase は偽物）
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8767';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
const STUB = src.split('const STUB = `')[1].split('`;\n\nconst SHOPS')[0];

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra: String(extra) });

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
    if (/\/api\//.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, urls: {}, demos: [], shops: [] }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    // 6) 訪問リストの見出し横の Maplist ボタンがない。ヘッダーの切り替えと三本線メニューの入口は残る
    await page.evaluate(() => document.querySelector('.tab[data-tab="visits"]').click());
    await page.waitForTimeout(400);
    const entry = await page.evaluate(() => ({
      btn: document.querySelectorAll('.maplist-btn').length,
      head: [...document.querySelectorAll('#visitForm .card-head a')].length,
      seg: document.querySelectorAll('.app-seg[data-app="ml"]').length,
      menu: document.querySelectorAll('[data-app-go="ml"]').length,
    }));
    ok('訪問リスト：見出し横の Maplist ボタンがない', entry.btn === 0 && entry.head === 0, JSON.stringify(entry));
    ok('ヘッダーの切り替え（Maplist）と三本線メニューの入口は残っている', entry.seg === 1 && entry.menu === 1, JSON.stringify(entry));

    // 1) 案内は「短縮URLでも長いURLでもOK」（短いリンクは読めない、という案内は無い）
    const text = await page.evaluate(() => ({
      ph: document.getElementById('bulkLinks').placeholder,
      form: document.getElementById('bulkBox').innerText,
      about: document.getElementById('tab-about').textContent,
    }));
    ok('訪問リスト：入力例に短縮URL（goo.gl）と長いURL（google.com/maps）の両方がある', /goo\.gl/.test(text.ph) && /google\.com\/maps/.test(text.ph), text.ph);
    ok('訪問リスト：案内は「短縮URLでも長いURLでもOK」で、「読めません」は無い', /短縮URLでも長いURLでも/.test(text.form) && !/読めません/.test(text.form), text.form.slice(0, 160));
    ok('このアプリについて：「共有」から「リンクをコピー」で、短縮URLでも長いURLでもOK', /「共有」から「リンクをコピー」/.test(text.about) && /短縮URLでも/.test(text.about) && !/読めません/.test(text.about));

    // 2) 「Googleの評価」欄が訪問リストの形式から消えている（手入力のカードにも出ない）
    await page.click('#addVisitRow');
    await page.waitForTimeout(400);
    const labels = await page.evaluate(() => [...document.querySelectorAll('#visitRows .row-card label, #visitRows .row-card .field-label')].map((l) => l.textContent.trim()));
    ok('訪問リスト：手入力のカードに「Googleの評価」が出ない', labels.length > 3 && !labels.some((l) => /Googleの評価/.test(l)), labels.join(' / '));
    const ph = await page.evaluate(() => document.querySelector('#visitRows input[type="url"]')?.placeholder || '');
    ok('訪問リスト：カードのURL欄の入力例は短縮URLと長いURLの両方', /google\.com\/maps/.test(ph) && /goo\.gl/.test(ph), ph);

    // 4) 業種タブの説明：開いているタブに合う
    await page.click('.app-seg[data-app="ml"]');
    await page.waitForTimeout(900);
    const hint = () => page.evaluate(() => document.getElementById('mlHost').shadowRoot.querySelector('#s-ind .hint').textContent.trim());
    const click = (sel) => page.evaluate((s) => document.getElementById('mlHost').shadowRoot.querySelector(s).click(), sel);
    ok('業種：何も開いていないとき「飲食店と、それ以外の店を探します」', (await hint()) === '飲食店と、それ以外の店を探します', await hint());
    await click('[data-act="gt-genre"][data-name="飲食店"]');
    ok('業種：飲食店のタブ「飲食店を探します…」', /^飲食店を探します/.test(await hint()), await hint());
    await click('[data-act="gt-genre"][data-name="飲食店"]');
    const other = await page.evaluate(() => [...document.getElementById('mlHost').shadowRoot.querySelectorAll('[data-act="gt-genre"]')].map((b) => b.dataset.name).find((n) => n !== '飲食店'));
    await click(`[data-act="gt-genre"][data-name="${other}"]`);
    const h2 = await hint();
    ok(`業種：「${other}」のタブでは、そのタブの名前が説明に出る（「飲食店以外を探します」だけにならない）`, h2.includes(other) && h2 !== '飲食店以外を探します', h2);
    await click('[data-act="gt-kid"]');
    ok('業種：細かいジャンルを選ぶと「選んだ1件のジャンルの店を探します」', (await hint()) === '選んだ1件のジャンルの店を探します', await hint());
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
