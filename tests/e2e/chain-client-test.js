// 画面側のチェーン除外：サーバーを通らない店（名前だけチェーン）と、保存されていた候補が、画面に出ないこと（390px）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://localhost:8767';
const src = fs.readFileSync(path.join(__dirname, 'integration-test.js'), 'utf8');
const STUB = src.match(/const STUB = `([\s\S]*?)`;/)[1];
const ALL = { mon: '11:00〜21:00', tue: '11:00〜21:00', wed: '11:00〜21:00', thu: '11:00〜21:00', fri: '11:00〜21:00', sat: '11:00〜21:00', sun: '11:00〜21:00' };
const mk = (id, name, industry, group) => ({ id, name, industry, group, types: [], address: '東京都テスト区1-1', lat: 35.6605, lng: 139.70, hours: ALL, phone: '03-0000-0000', website: '', insta: '', brand: '', visited: false });
// 名前だけがチェーン（ブランドやサイトの印は無い）。画面が必ず外すこと
const SHOPS = [
  mk('osm:node/1', '独立のラーメン店', 'ラーメン・中華そば', 'food'),
  mk('osm:node/2', 'すき家 新宿店', '居酒屋・大衆酒場', 'food'),
  mk('osm:node/3', 'ＡＯＫＩ 渋谷店', 'セレクト・婦人服', 'other'),
  mk('osm:node/4', 'ＱＢハウス 池袋店', '理容室・バーバー', 'other'),
  mk('osm:node/5', 'てもみん 錦糸町店', 'リラクゼーション', 'other'),
  mk('osm:node/6', '明光義塾 大宮教室', '学習塾（個別指導・小中高）', 'other'),
  mk('osm:node/7', 'アパマンショップ 大宮店', '賃貸仲介', 'other'),
  mk('osm:node/8', 'タマホーム 宇都宮店', '工務店・注文住宅・リフォーム', 'other'),
  mk('osm:node/11', 'スエヒロ館 池袋店', '焼肉・ホルモン', 'food'),
  mk('osm:node/12', '焼肉スエヒロ館 本店', '焼肉・ホルモン', 'food'),
];
const CHAIN_NAMES = ['すき家 新宿店', 'ＡＯＫＩ 渋谷店', 'ＱＢハウス 池袋店', 'てもみん 錦糸町店', '明光義塾 大宮教室', 'アパマンショップ 大宮店', 'タマホーム 宇都宮店', 'スエヒロ館 池袋店', '焼肉スエヒロ館 本店'];

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra: String(extra) });

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('https://www.gstatic.com/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: STUB });
    if (u.endsWith('/api/ml-geocode')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, lat: 35.66, lng: 139.70, label: 'テスト区', viewport: null }) });
    if (u.endsWith('/api/ml-search')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shops: SHOPS, hasMore: false }) });
    if (/\/api\/(demo-url|demo-queue|maps-info)$/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, urls: {}, demos: [] }) });
    if (u.startsWith(BASE)) return route.fallback();
    return route.abort();
  });
  const names = () => page.evaluate(() => [...document.getElementById('mlHost').shadowRoot.querySelectorAll('#pList .shop-name')].map((n) => n.textContent.trim()));
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    await page.click('.app-seg[data-app="ml"]');
    await page.waitForTimeout(900);
    await page.evaluate(() => { const i = document.getElementById('mlHost').shadowRoot.querySelector('#addr'); i.value = 'テスト区'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.evaluate(() => document.getElementById('mlHost').shadowRoot.querySelector('[data-act="run-search"]').click());
    await page.waitForTimeout(1200);
    const shown = await names();
    const leaked = shown.filter((n) => CHAIN_NAMES.includes(n));
    ok('名前だけがチェーンの店は、画面に出ない（業種を問わず）', leaked.length === 0, JSON.stringify(leaked));
    ok('独立の店は出る', shown.includes('独立のラーメン店'), JSON.stringify(shown));

    // 保存されていた候補（チェーンが入っていた古い保存）も、再読み込み後に出ない
    const oldPool = [mk('osm:node/9', 'スターバックスコーヒー 新宿店', 'カフェ・喫茶', 'food'), mk('osm:node/10', 'マクドナルド 上野店', 'パン・洋菓子・和菓子', 'food')];
    await page.evaluate((pool) => {
      const saved = JSON.parse(localStorage.getItem('vla:ui') || '{}');
      saved.pool = [...(saved.pool || []), ...pool];
      localStorage.setItem('vla:ui', JSON.stringify(saved));
    }, oldPool);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    await page.click('.app-seg[data-app="ml"]').catch(() => {});
    await page.waitForTimeout(900);
    await page.evaluate(() => document.querySelector('#mainNav .ml-tab[data-ml-nav="proposal"]')?.click());
    await page.waitForTimeout(900);
    const reloaded = await names();
    ok('保存されていた候補のチェーン（スターバックス・マクドナルド）は、再読み込み後も出ない', !reloaded.some((n) => /スターバックス|マクドナルド/.test(n)), JSON.stringify(reloaded));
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
