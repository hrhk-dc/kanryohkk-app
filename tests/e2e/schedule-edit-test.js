// 予定タブの訪問先：編集・削除（訪問リストと同じ動き。同じデータなので、両方に反映される）（390px）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://localhost:8767';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
let STUB = src.match(/const STUB = `([\s\S]*?)`;/)[1];
// 今日の訪問先を1件入れておく（予定タブに出る。作った人は、ログイン中の人）
const d = new Date(); const pad = (n) => String(n).padStart(2, '0');
const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const SEED = { id: 'seed1', caseNo: 'A001', visitDate: today, authorUid: 'u1', authorEmail: 'tester', items: [
  { id: 'shopName', type: 'text', label: '店舗名', value: 'テスト寿司店' }, { id: 'area', type: 'text', label: '地域', value: '東京都テスト区' } ] };
STUB = STUB.replace('const VISITS = [];', `const VISITS = [${JSON.stringify(SEED)}];`);

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra: String(extra) });

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  let dialogs = [];
  page.on('dialog', async (dg) => { dialogs.push(dg.message()); await dg.accept(); });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('https://www.gstatic.com/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: STUB });
    if (/\/api\/(demo-url|demo-queue|maps-info|ml-search|ml-geocode)$/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, urls: {}, demos: [], shops: [] }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  const todayNames = () => page.evaluate(() => [...document.querySelectorAll('#todayVisits .mini-shop')].map((n) => n.textContent.trim()));
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    await page.click('button.tab[data-tab="today"]'); await page.waitForTimeout(600);
    const before = await todayNames();
    ok('予定タブに今日の訪問先が出る', before.includes('テスト寿司店'), JSON.stringify(before));
    const hasBtns = await page.evaluate(() => ({ edit: !!document.querySelector('#todayVisits [data-sedit="seed1"]'), del: !!document.querySelector('#todayVisits [data-sdel="seed1"]') }));
    ok('予定タブの各項目に「編集」「削除」がある', hasBtns.edit && hasBtns.del, JSON.stringify(hasBtns));

    // 編集：訪問リストの入力欄に入り、店舗名を直して更新する
    await page.evaluate(() => document.querySelector('#todayVisits [data-sedit="seed1"]').click()); await page.waitForTimeout(700);
    const formTitle = await page.evaluate(() => document.getElementById('visitFormTitle').textContent.trim());
    const tabVisitsOn = await page.evaluate(() => !document.getElementById('tab-visits').classList.contains('hidden'));
    ok('編集を押すと、訪問リストの入力欄（訪問先を編集）が開く', formTitle === '訪問先を編集' && tabVisitsOn, formTitle);
    await page.evaluate(() => { const i = document.querySelector('#visitRows [data-field-id="shopName"]'); i.value = 'テスト寿司店（編集）'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.evaluate(() => document.getElementById('saveVisits').click()); await page.waitForTimeout(900);
    await page.click('button.tab[data-tab="today"]'); await page.waitForTimeout(600);
    const afterEdit = await todayNames();
    ok('編集した内容が予定タブに反映される', afterEdit.includes('テスト寿司店（編集）') && !afterEdit.includes('テスト寿司店'), JSON.stringify(afterEdit));
    await page.click('button.tab[data-tab="list"]'); await page.waitForTimeout(600);
    const listNames = await page.evaluate(() => document.getElementById('visitList').textContent);
    ok('同じ内容が訪問リストにも反映される（同じデータ）', listNames.includes('テスト寿司店（編集）'), listNames.slice(0, 120));

    // 削除：確認が出て、OK で消える（予定タブからも消える）
    await page.click('button.tab[data-tab="today"]'); await page.waitForTimeout(600);
    await page.evaluate(() => document.querySelector('#todayVisits [data-sdel="seed1"]').click()); await page.waitForTimeout(700);
    ok('削除の前に、確認が出る', dialogs.some((m) => m.includes('削除しますか')), JSON.stringify(dialogs));
    const afterDel = await todayNames();
    ok('削除すると、予定タブから消える', !afterDel.includes('テスト寿司店（編集）'), JSON.stringify(afterDel));
    ok('エラーなし', errors.length === 0, errors.join(' | ').slice(0, 200));
  } catch (e) {
    ok('テストが最後まで走った', false, e.message.split('\n')[0]);
  } finally {
    await browser.close();
  }
  let fail = 0;
  for (const r of results) { if (!r.pass) fail++; console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra.slice(0, 200) + ']' : ''}`); }
  console.log(`\n${results.length - fail}/${results.length} passed`);
  process.exitCode = fail ? 1 : 0;
})();
