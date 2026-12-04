// 時間指定（何時から・何時まで）：編集で保存 → 地図のピン（色と時間）→「時間指定」タブ（開始の早い順）（390px）
// 実行：python3 -m http.server 8767 --directory public & node tests/e2e/time-spec-test.js http://localhost:8767
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://localhost:8767';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
let STUB = src.match(/const STUB = `([\s\S]*?)`;/)[1];
const d = new Date(); const pad = (n) => String(n).padStart(2, '0');
const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// 店そのものの座標（!3d!4d）が入った長いリンク → 通信せずにピンが立つ
const link = (lat, lng) => `https://www.google.com/maps/place/x/@${lat},${lng},17z/data=!3d${lat}!4d${lng}`;
const mk = (id, caseNo, name, lat, lng, spec) => ({ id, caseNo, visitDate: today, authorUid: 'u1', authorEmail: 'tester', items: [
  { id: 'mapsUrl', type: 'maps', label: 'GoogleマップのURL', value: link(lat, lng) },
  { id: 'shopName', type: 'text', label: '店舗名', value: name },
  { id: 'address', type: 'text', label: '住所', value: '埼玉県戸田市上戸田1-1-1' },
  ...(spec ? [{ id: 'specFrom', type: 'timespec', label: '時間指定（何時から）', value: spec[0] }, { id: 'specTo', type: 'timespec', label: '時間指定（何時まで）', value: spec[1] }] : []),
] });
const SEEDS = [mk('s1', 'A001', '遅い店', 35.81, 139.68, ['14:00', '16:00']), mk('s2', 'A002', '早い店', 35.82, 139.69, ['09:30', '']), mk('s3', 'A003', '指定なしの店', 35.83, 139.70, null)];
if (!/export const deleteField/.test(STUB)) STUB += '\nexport const deleteField = () => ({});\n'; // 本体が使う関数が、共通の偽物に無いときの補い
STUB = STUB.replace('const VISITS = [];', `const VISITS = ${JSON.stringify(SEEDS)};`);

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra: String(extra) });

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('dialog', async (dg) => { await dg.accept(); });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('https://www.gstatic.com/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: STUB });
    if (/\/api\//.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, urls: {}, demos: [], shops: [] }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);

    // 1) 編集画面：時間指定の欄があり、保存できる（「指定なしの店」に 11:00〜12:00 を入れる）
    await page.click('button.tab[data-tab="today"]'); await page.waitForTimeout(600);
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('[data-sedit]')].find((x) => { let n = x; while (n && n.querySelectorAll('[data-sedit]').length < 2 && n.parentElement) { n = n.parentElement; if (n.textContent.includes('指定なしの店') && n.querySelectorAll('[data-sedit]').length === 1) return true; } return false; });
      b.click();
    });
    await page.waitForTimeout(600);
    const fields = await page.evaluate(() => [...document.querySelectorAll('#visitRows .row-spec [data-field-id]')].map((i) => i.dataset.fieldId));
    ok('編集画面に「何時から」「何時まで」の欄がある', fields.join() === 'specFrom,specTo', fields.join());
    for (const [idx, hh, mm] of [[0, '11', '00'], [1, '12', '00']]) {
      await page.locator('#visitRows .row-spec .time-btn').nth(idx).click();
      await page.waitForTimeout(300);
      await page.evaluate(([h, m]) => {
        const hc = document.querySelector('#tsH'), mc = document.querySelector('#tsM');
        const go = (col, v) => { const it = [...col.children].find((c) => c.dataset.v === v); col.scrollTop = it.offsetTop - col.clientHeight / 2 + it.offsetHeight / 2; col.dispatchEvent(new Event('pointerdown')); };
        go(hc, h); go(mc, m);
      }, [hh, mm]);
      await page.waitForTimeout(700);
      await page.click('.ts-foot [data-ts="close"]');
      await page.waitForTimeout(300);
    }
    const vals = await page.evaluate(() => ['specFrom', 'specTo'].map((id) => document.querySelector(`#visitRows [data-field-id="${id}"]`).value));
    ok('時間を選ぶと、入力欄に入る', vals.join() === '11:00,12:00', vals.join());
    await page.click('#saveVisits'); await page.waitForTimeout(1200);

    // 2) 訪問リストのカードに時間指定が出る
    await page.click('button.tab[data-tab="visits"]'); await page.waitForTimeout(600);
    const listTxt = await page.evaluate(() => document.querySelector('#visitList')?.textContent || '');
    ok('訪問リストに「時間指定 11時〜12時」が出る（保存できた）', /時間指定\s*11時〜12時/.test(listTxt), listTxt.replace(/\s+/g, ' ').slice(0, 200));

    // 3) 地図：時間指定のある店だけピンの色（.spec）が変わり、上に時間が出る
    await page.click('button.tab[data-tab="today"]'); await page.waitForTimeout(500);
    await page.click('#mapViewBtn'); await page.waitForTimeout(2500);
    const pins = await page.evaluate(() => [...document.querySelectorAll('.vm-pin')].map((p) => ({ spec: p.classList.contains('spec'), t: p.querySelector('.vm-pin-t')?.textContent || '' })));
    ok('地図のピンが3つ出る', pins.length === 3, JSON.stringify(pins));
    const times = pins.filter((p) => p.spec).map((p) => p.t).sort().join();
    ok('3つとも時間指定ありのピン（.spec）で、上に時間が出る', times === '09:30-,11:00-12:00,14:00-16:00', times);
    // 4) 「時間指定」タブ：開始の早い順
    await page.click('[data-vm-sort="spec"]'); await page.waitForTimeout(500);
    const order = await page.evaluate(() => [...document.querySelectorAll('#vmList li b')].map((b) => b.textContent));
    ok('「時間指定」タブは、時間指定のある店だけを開始の早い順に並べる', order.join() === '早い店,指定なしの店,遅い店', order.join());
    await page.screenshot({ path: (process.env.SHOTS || '/tmp') + '/time-spec-map.png' });
  } catch (e) { errors.push('test: ' + e.message); }
  await browser.close();
  let fail = 0;
  for (const r of results) { if (!r.pass) fail++; console.log((r.pass ? 'PASS  ' : 'FAIL  ') + r.name + (r.pass ? '' : '  → ' + r.extra)); }
  if (errors.length) { console.log('ERRORS:', errors.join(' | ')); fail++; }
  process.exit(fail ? 1 : 0);
})();
