(function () {
  'use strict';

  // ---------- 小さな道具 ----------
  // 完了報告アプリの中に、影の根（shadow root）として組み込まれている。この画面の中の要素・クリックだけを扱う
  const root = window.__mlRoot;
  const $ = (s, r = root) => r.querySelector(s);
  const $$ = (s, r = root) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const D = window.VLA_DATA;

  // ---------- 日付（すべて日本時間 JST 基準） ----------
  const JST_MS = 9 * 3600 * 1000;
  const pad = (n) => String(n).padStart(2, '0');
  const WD_JP = ['日', '月', '火', '水', '木', '金', '土'];
  const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // 月曜始まりで表示
  const ymdOf = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const todayJst = () => ymdOf(new Date(Date.now() + JST_MS));
  const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return ymdOf(new Date(Date.UTC(y, m - 1, d + n))); };
  const wdOf = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
  const weekKey = (s) => DAY_KEYS[wdOf(s)];
  const fmtDate = (s) => { const [, m, d] = s.split('-').map(Number); return `${m}月${d}日（${WD_JP[wdOf(s)]}）`; };

  // ---------- 定数 ----------
  const RADIUS = [
    ['1km', '1km', 1000],
    ['2km', '2km', 2000],
    ['3km', '3km', 3000],
    ['5km', '5km', 5000],
  ];
  // 保存されていた半径（今の選択肢に無いもの：4km・500m・町名まるごとなど）は、一番近い選択肢に丸める
  function radiusKey(v) {
    const km = /^(\d+(?:\.\d+)?)km$/.exec(String(v || ''));
    const m0 = /^(\d+)m$/.exec(String(v || ''));
    const m = km ? Number(km[1]) * 1000 : m0 ? Number(m0[1]) : 1000;
    return RADIUS.reduce((best, r) => (Math.abs(r[2] - m) < Math.abs(best[2] - m) ? r : best), RADIUS[0])[0];
  }
  // 業種の選び方（簡易）：全て・飲食店・飲食店以外。検索の分類になる（API の category）
  const CATS = [['all', '全て'], ['food', '飲食店'], ['other', '飲食店以外']];
  const catLabel = (k) => (CATS.find(([c]) => c === k) || CATS[0])[1];
  // 業種の大きなジャンル（7）と子ジャンル：データ（data.js の GROUPS）が正。検索画面と提案リストで同じものを使う
  const GENRE_GROUPS = D.GROUPS;
  const MAX_PAGES = 10;   // 1分類あたり200件まで（サーバーの MAX_PAGES と同じ）
  const REASONS_BLOCK = ['出禁', '廃業・閉店', 'ターゲット外'];
  const SCREENS = ['search', 'proposal', 'list', 'later'];
  const NAV = [['search', '検索', 'search'], ['proposal', '提案', 'target'], ['list', '訪問予定', 'list'], ['later', '後で訪問', 'later']];
  const SITE_URL = 'https://kanryohkk-app.pages.dev';

  // ---------- 線のアイコン（1.5px・塗りつぶしなし） ----------
  const ICON_PATHS = {
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
    later: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/>',
    map: '<path d="M9 4L3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4z"/><path d="M9 4v14M15 6v14"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    pin: '<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
    cal: '<rect x="4" y="5.5" width="16" height="14.5" rx="3"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
    insta: '<rect x="4" y="4" width="16" height="16" rx="4.5"/><circle cx="12" cy="12" r="3.6"/><path d="M16.8 7.2h.01"/>',
    down: '<path d="M6 9l6 6 6-6"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
    gps: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
    block: '<circle cx="12" cy="12" r="8.5"/><path d="M6 18L18 6"/>',
    back: '<path d="M15 6l-6 6 6 6"/>',
    next: '<path d="M9 6l6 6-6 6"/>',
    ext: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  };
  const ic = (name, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;

  // ---------- 保存（端末内。訪問リストの本番保存は別途） ----------
  const LS = {
    get(k, def) { try { const v = localStorage.getItem('vla:' + k); return v ? JSON.parse(v) : def; } catch (e) { return def; } },
    set(k, v) { try { localStorage.setItem('vla:' + k, JSON.stringify(v)); } catch (e) { /* 保存できない端末では無視 */ } },
  };

  // ---------- おすすめの点数（情報の充実度ベース。店の情報は OpenStreetMap から。評価・口コミ・価格帯は使わない） ----------
  // 4つの項目（同じ重み25%）。ある＝5点、ない＝1点（ない項目を0点にはしない）
  const KEYS = ['hours', 'address', 'industry', 'contact'];
  const W = { hours: 0.25, address: 0.25, industry: 0.25, contact: 0.25 };
  // 点数の中身（4項目）は計算に使う。画面には出さない
  const has = (v) => (typeof v === 'string' ? v.trim() !== '' : !!v);
  // 営業時間が1日分でも入っているか（データが無い店は「不明」。定休日とは区別する）
  // 「時間不明」は、営業時間が分からないという印（データが入っているとは数えない）
  const UNKNOWN_HOURS = '時間不明';
  const hasHoursData = (s) => Object.values(s.hours || {}).some((t) => has(t) && t !== UNKNOWN_HOURS);
  // 候補に出してよい店：ウェブサイトのある店・チェーン店は出さない（どの経路から来ても、ここで外す）
  // 名前がチェーン（lib/chain-list.js と同じ一覧。public/maplist/chain-list.js が読み込まれている）
  const isChainName = (name) => !!(window.VLA_IS_CHAIN && window.VLA_IS_CHAIN(name));
  const keepable = (s) => !s.website && !s.brand && !isChainName(s.name);

  // ---------- すでに登録されている店は、提案リストに出さない ----------
  // 訪問予定・後で訪問・完了報告（訪問済み）・訪問NG のどこかにある店。店名だけに頼らず、マップリストID・座標・住所の市区町村を組み合わせて同じ店か見る
  const nameKey = (n) => String(n || '').normalize('NFKC').toLowerCase().replace(/[\s・･·\-‐−―ー()（）「」『』\[\]【】,，、.。'’"”“]/g, '').replace(/(本店|支店)$/, '');
  const similarName = (a, b) => {
    const x = nameKey(a), y = nameKey(b);
    if (!x || !y) return false;
    if (x === y) return true;
    const [sh, lo] = x.length <= y.length ? [x, y] : [y, x];
    return sh.length >= 3 && lo.includes(sh);
  };
  const cityOfAddr = (a) => { const t = String(a || '').normalize('NFKC'); const m = t.match(/[都道府県]\s*([^\d\s]+?[市区町村])/) || t.match(/^\s*([^\d\s]+?[市区町村])/); return m ? m[1] : ''; };
  function sameStore(k, s) {
    if (k.placeId && String(k.placeId) === String(s.id)) return true;
    if (String(k.id) === String(s.id)) return true;
    const kp = Number.isFinite(k.lat) && Number.isFinite(k.lng), sp = Number.isFinite(s.lat) && Number.isFinite(s.lng);
    const sim = similarName(k.name, s.name);
    if (kp && sp) {
      const d = distM(k, s);
      if (d <= 25) return true;                 // ほぼ同じ場所
      return d <= 150 && sim;                    // 近くて店名が同じ
    }
    if (!sim) return false;                      // 座標が分からない：店名が同じで、市区町村が食い違わなければ同じ店とみなす
    const c1 = cityOfAddr(k.address), c2 = cityOfAddr(s.address);
    return !(c1 && c2 && c1 !== c2);
  }
  const knownList = () => { try { return (window.dcVisitBridge && window.dcVisitBridge.knownShops) ? window.dcVisitBridge.knownShops() : []; } catch (e) { return []; } };
  // 訪問NGリスト（店ID・店名）にある店か
  const inBlocks = (s) => (state.blocks || []).some((b) => String(b.id) === String(s.id) || (b.name && nameKey(b.name) && nameKey(b.name) === nameKey(s.name)));
  const isRegistered = (s, known) => inBlocks(s) || (known || knownList()).some((k) => sameStore(k, s));
  // 保存する候補・検索の鍵の版。除外や営業時間の決まりを変えたら上げる（古い版の保存は使わない）
  const POOL_VER = 'v8';
  function itemHas(s, k) {
    if (k === 'hours') return hasHoursData(s);
    if (k === 'address') return has(s.address);
    if (k === 'industry') return has(s.industry);
    return has(s.phone) || has(s.website) || has(s.insta);
  }
  function subScores(s) {
    return Object.fromEntries(KEYS.map((k) => [k, itemHas(s, k) ? 5 : 1]));
  }
  // 根拠：取れている中身だけを書く（無い項目は「データはありません」とだけ）
  function evidence(s, k) {
    if (k === 'hours') return hasHoursData(s) ? '営業時間が曜日ごとに入っています' : '営業時間のデータはありません（Googleマップで確認）';
    if (k === 'address') return has(s.address) ? `住所：${s.address}` : '住所のデータはありません';
    if (k === 'industry') return has(s.industry) ? `業種：${s.industry}` : '業種のデータはありません';
    const got = [has(s.phone) && '電話番号', has(s.website) && 'サイト', has(s.insta) && 'SNS'].filter(Boolean);
    return got.length ? `連絡先：${got.join('・')}があります` : '連絡先のデータはありません';
  }

  // 店ならではの特徴（その店のデータから分かることだけ。0〜3個。無いときは作らない。「近い」などは書かない）
  // 優先順：専門（料理の種類）→ 毎日営業 → 夜遅く → 朝早く → Instagram。
  const CUISINE_NAME = { sushi: '寿司', ramen: 'ラーメン', yakitori: '焼き鳥', izakaya: '居酒屋', italian: 'イタリアン', french: 'フレンチ',
    chinese: '中華', japanese: '和食', korean: '韓国料理', indian: 'インド料理', thai: 'タイ料理', vietnamese: 'ベトナム料理', curry: 'カレー',
    pizza: 'ピザ', burger: 'ハンバーガー', steak_house: 'ステーキ', udon: 'うどん', soba: 'そば', noodle: '麺類', bakery: 'パン',
    barbecue: '焼肉', donut: 'ドーナツ' };   // カフェ・喫茶は業種そのものなので、専門には入れない
  function specialtyOf(s) {
    const parts = (s.types || []).flatMap((t) => String(t || '').split(';'));
    const hit = parts.map((p) => CUISINE_NAME[p]).find(Boolean);
    return hit ? `${hit}を専門にしているお店です` : '';
  }
  function hoursSpan(s) {
    const opens = [], closes = [];
    let days = 0;
    for (const t of Object.values(s.hours || {})) {
      if (typeof t !== 'string' || !t.trim()) continue;
      days += 1;
      const o = t.match(/^\s*(\d{1,2})/), c = t.match(/〜\s*(\d{1,2})/);
      if (o) opens.push(Number(o[1]));
      if (c) closes.push(Number(c[1]));
    }
    return { days, earliest: opens.length ? Math.min(...opens) : null, latest: closes.length ? Math.max(...closes) : null };
  }
  function featuresOf(s) {
    const out = [];
    const sp = specialtyOf(s);
    if (sp) out.push(sp);
    const { days, earliest, latest } = hoursSpan(s);
    if (days === 7) out.push('毎日営業していて、定休日がありません');
    if (latest != null && latest >= 21) out.push(`${latest}時まで営業していて、夜遅くにも訪問しやすいお店です`);
    if (earliest != null && earliest <= 8) out.push(`${earliest}時から営業していて、朝早くにも訪問しやすいお店です`);
    if (s.insta) out.push('Instagramで店の様子を発信しています');
    return out.slice(0, 3);
  }

  function buildReasons(s) { return featuresOf(s); }

  function withScores(s) {
    const sub = subScores(s);
    const total5 = KEYS.reduce((a, k) => a + sub[k] * W[k], 0);   // 4項目は必ずどれか（5か1）なので、平均はそのまま
    const overall = Math.round(total5 * 2 * 10) / 10;
    return { ...s, sub, total5, overall, reasons: buildReasons(s) };
  }

  const SORTERS = {
    rec: (a, b) => b.overall - a.overall || a.distance - b.distance,
    dist: (a, b) => a.distance - b.distance,
  };
  // ルート順：並べる元はおすすめ順（出発点を決めるときに使う）。実際の順番は routeList で作る
  SORTERS.route = SORTERS.rec;

  // 2つの店の間の距離（m）。地図と同じ球面距離
  function geoDist(a, b) {
    const R = 6371000, t = Math.PI / 180;
    const dLat = (b.lat - a.lat) * t, dLng = (b.lng - a.lng) * t;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * t) * Math.cos(b.lat * t) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  const hasPos = (s) => s.lat != null && s.lng != null;
  // ルートの出発点：検索の中心（あれば）→ 現在地 → 一覧の先頭の店 の順
  function routeStart(list) {
    const c = state.searchArgs && state.searchArgs.center;
    if (c && c.lat != null && c.lng != null) return { lat: c.lat, lng: c.lng };
    if (state.area.lat != null && state.area.lng != null) return { lat: state.area.lat, lng: state.area.lng };
    const first = list.find(hasPos);
    return first ? { lat: first.lat, lng: first.lng } : null;
  }
  // ルート順：出発点から、いちばん近い店を順に選ぶ（最近傍法）。そのあと2-opt を1パス（区間を入れ替えて短くなるところを直す）。
  // 位置の無い店は最後に回す。各店に、前の店からの区間距離（leg）を入れる（出発点からの最初の店は、出発点からの距離）
  function routeList(list) {
    const from = routeStart(list);
    const pts = list.filter(hasPos);
    const none = list.filter((s) => !hasPos(s));
    if (!from || !pts.length) return list.map((s) => ({ ...s, leg: null }));
    const left = pts.slice(), seq = [];
    let cur = from;
    while (left.length) {
      let bi = 0, bd = Infinity;
      left.forEach((s, i) => { const d = geoDist(cur, s); if (d < bd) { bd = d; bi = i; } });
      cur = left.splice(bi, 1)[0];
      seq.push(cur);
    }
    // 2-opt（1パス）：出発点は動かさない。途中を反転して、合計が短くなるときだけ入れ替える
    const P = [from, ...seq], n = seq.length;
    for (let i = 1; i <= n - 1; i++) {
      for (let j = i + 1; j <= n; j++) {
        const before = geoDist(P[i - 1], P[i]) + (j < n ? geoDist(P[j], P[j + 1]) : 0);
        const after = geoDist(P[i - 1], P[j]) + (j < n ? geoDist(P[i], P[j + 1]) : 0);
        if (after < before - 1e-6) P.splice(i, j - i + 1, ...P.slice(i, j + 1).reverse());
      }
    }
    const out = [];
    let prev = from;
    P.slice(1).forEach((s) => { out.push({ ...s, leg: geoDist(prev, s) }); prev = s; });
    none.forEach((s) => out.push({ ...s, leg: null }));
    return out;
  }
  // 合計の道のり（ルート順の区間の和）。道のりの表示に使う
  const routeTotal = (list) => list.reduce((a, s) => a + (s.leg || 0), 0);

  // ---------- 状態 ----------
  const today = todayJst();
  const state = {
    area: { mode: 'address', address: '', lat: null, lng: null },
    radius: '1km',
    date: addDays(today, 1), // 訪問する日（デフォルトは翌日・JST）
    category: 'all',         // 検索する分類：'food'（飲食店）／'other'（飲食店以外）／'all'（全て）
    searchArgs: null,        // 最後の検索の中身（追加で取るときに同じ条件で次のページを取る）
    nextPage: 1,             // 次に取るページ（1ページ20件）
    mapSel: null,            // 地図で選ばれている店の id（ピン・一覧・店名をそろえる）
    hasMore: false,          // まだ次のページがあるか（API の hasMore）
    user: null,              // ログイン中の利用者（{name}）。未ログインは null
    blocks: [],
    pool: [],                // 検索で取得した候補（おすすめ点つき）
    poolKey: null,           // その候補を取った検索の条件（エリア・半径・業種・日付）
    poolDay: null,           // その候補を取った日（JST）。前の日の候補は使い回さない
    snap: null,              // 検索時の条件（提案画面の要約用）
    pSort: 'rec',
    pView: 'list',           // 提案の表示：一覧（list）か地図（map）
    pIndustries: new Set(),  // 提案画面の業種絞り込み（空＝全業種）
    pIndOpen: false,         // 業種の一覧を開いているか（最初は閉じる）
    openOnly: true,
    searchId: 0, vSeen: new Set(), verify: null,
    expanded: new Set(),
    visit: [],                   // [{id, shop, visitDate}]。完了報告アプリの訪問リスト（visits）と同じもの（syncVisits で読む）
    later: [],                   // 後で訪問：完了報告の visits（ml_later の印）。syncVisits で読む
    listSort: 'default',
    userPos: null,
  };
  let dateCb = null;

  // ---------- 再読み込みしても消えないように（端末内。検索条件・提案の候補・表示の状態） ----------
  // 訪問予定・後で訪問は完了報告の visits（Firestore）から読むので、ここには入れない。
  // 候補（提案）は、同じ日（JST）のものだけ戻す。前の日の候補は消して、もう一度検索してもらう。
  const UI_KEY = 'ui';
  let uiSaveTimer = null;
  function saveUi() {
    LS.set(UI_KEY, {
      day: today, at: Date.now(),
      area: state.area, radius: state.radius, date: state.date,
      poolKey: state.poolKey, poolDay: state.poolDay,
      category: state.category, searchArgs: state.searchArgs, nextPage: state.nextPage, hasMore: state.hasMore,
      pool: state.pool, snap: state.snap,
      pSort: state.pSort, pView: state.pView, pIndustries: [...state.pIndustries], pIndOpen: state.pIndOpen,
      openOnly: state.openOnly, expanded: [...state.expanded], listSort: state.listSort,
      screen: curScreen,
    });
  }
  function saveUiSoon() { clearTimeout(uiSaveTimer); uiSaveTimer = setTimeout(saveUi, 300); }
  // 古い保存（業種を33業種の名前で持っていた頃）を、今の3択に読み替える。業種の名前は「全て」にする
  function snapFromSaved(snap) {
    if (!snap || typeof snap !== 'object') return null;
    const labels = CATS.map(([, l]) => l);
    return { ...snap, industry: labels.includes(snap.industry) ? snap.industry : '全て' };
  }

  // 戻せたら true。前の日の候補があって消したときは 'stale' を返す
  function restoreUi() {
    const d = LS.get(UI_KEY, null);
    if (!d || typeof d !== 'object') return null;
    const sameDay = d.day === today;
    const arr = (v) => (Array.isArray(v) ? v : []);
    if (d.area && typeof d.area === 'object') state.area = { ...state.area, ...d.area };
    state.radius = radiusKey(d.radius);
    state.date = sameDay && d.date ? d.date : addDays(today, 1);
    state.category = CATS.some(([k]) => k === d.category) ? d.category : 'all';
    state.searchArgs = d.searchArgs || null;
    state.nextPage = Number.isFinite(d.nextPage) ? d.nextPage : 1;
    state.hasMore = d.hasMore === true;
    if (Object.prototype.hasOwnProperty.call(SORTERS, d.pSort)) state.pSort = d.pSort;
    if (d.pView === 'map' || d.pView === 'list') state.pView = d.pView;
    state.pIndustries = new Set(arr(d.pIndustries));
    state.pIndOpen = d.pIndOpen === true;
    if (typeof d.openOnly === 'boolean') state.openOnly = d.openOnly;
    state.expanded = new Set(arr(d.expanded));
    if (typeof d.listSort === 'string') state.listSort = d.listSort;
    if (SCREENS.includes(d.screen)) curScreen = d.screen;
    state.poolKey = typeof d.poolKey === 'string' ? d.poolKey : null;
    state.poolDay = typeof d.poolDay === 'string' ? d.poolDay : null;
    // 保存した候補は、今の版の検索で取ったものだけ使う（古い版は、除外や時間の読み方が違うことがある）
    const poolOk = typeof d.poolKey === 'string' && d.poolKey.includes('"ver":"' + POOL_VER + '"');
    if (!poolOk) { state.poolKey = null; state.poolDay = null; return 'restored'; }
    if (sameDay && arr(d.pool).length) { state.pool = arr(d.pool).filter(keepable); state.snap = snapFromSaved(d.snap); return 'restored'; }
    return arr(d.pool).length ? 'stale' : 'restored';
  }

  // ---------- 共通の部品 ----------
  const weekRange = (k) => { const d = addDays(today, k); return d; };
  // Googleマップのリンク（一覧・詳細・コピー・提案文はすべてこれ）：店の座標があれば、その地点（拡大19）で店名を探す。
  // 店名だけの検索にしない（同名の店が全国から出るため）。座標が無いときだけ「店名＋住所」。
  const mapUrl = (s) => {
    const name = encodeURIComponent(s.name || '');
    if (Number.isFinite(s.lat) && Number.isFinite(s.lng)) return `https://www.google.com/maps/search/${name}/@${s.lat},${s.lng},19z`;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([s.name, s.address].filter(Boolean).join(' '))}`;
  };
  // 住所の表示：取れなかった店は空欄にせず、取れていないと分かる文にする
  // 座標のある店は、座標から住所（都道府県＋市区町村＋町名）を求めて入れる。座標が無い店だけ「未登録」
  const addrTried = new Set(), addrFail = new Set();
  const addrText = (s) => (has(s.address) ? s.address
    : hasPos(s) ? (addrFail.has(s.id) ? '住所を取得できませんでした（地図で確認）' : '住所を取得しています…')
    : '住所は未登録（地図で確認）');
  let addrBusy = false;
  async function fillAddresses() {
    if (addrBusy) return;
    addrBusy = true;
    try {
      const todo = [
        ...[...state.visit, ...state.later].map((it) => ({ shop: it.shop, kind: 'visit' })),
        ...state.pool.map((s) => ({ shop: s, kind: 'pool' })),
      ].filter((t) => !has(t.shop.address) && hasPos(t.shop) && !addrTried.has(t.shop.id)).slice(0, 12);
      for (const t of todo) {
        addrTried.add(t.shop.id);
        let a = null;
        try { a = await D.addressOf({ lat: t.shop.lat, lng: t.shop.lng }); } catch (e) { a = null; }
        if (!a) { addrFail.add(t.shop.id); continue; }
        if (t.kind === 'visit') { try { await D.visits.setAddress(t.shop.id, a); } catch (e) { addrFail.add(t.shop.id); } }   // 保存（開くたびに取り直さない）
        else { const i = state.pool.findIndex((x) => x.id === t.shop.id); if (i >= 0) state.pool[i] = { ...state.pool[i], address: a }; }
        renderSoon();
        await new Promise((r) => setTimeout(r, 1100));   // OpenStreetMap は1秒に1回まで
      }
    } finally { addrBusy = false; }
    if ([...state.visit, ...state.later].map((it) => it.shop).concat(state.pool).some((s) => !has(s.address) && hasPos(s) && !addrTried.has(s.id))) setTimeout(fillAddresses, 300);   // 残りがあれば続ける（「取得しています…」のまま止めない）
    fillDetails();
  }

  // 訪問予定・後で訪問の店で、住所が番地まで無い／営業時間が無い店を、確認結果（Googleマップの店ページ。検索時の確認と同じ仕組み）で補う。
  // 空欄は埋める。入っている住所・営業時間は、番地まで無い住所を詳しい住所に置き換えるときだけ変える。確認できなかった店は、この端末で1週間は聞き直さない
  const hasHouseNo = (a) => /(\d+\s*[-−]\s*\d+|\d+\s*番地?|丁目\s*\d+)/.test(String(a || '').normalize('NFKC'));
  const needsDetail = (s) => hasPos(s) && (!has(s.address) || !hasHouseNo(s.address) || !hasHoursData(s));
  const DETAIL_KEY = 'vla:detail-tried';
  const triedDetail = () => { try { const o = JSON.parse(localStorage.getItem(DETAIL_KEY) || '{}'); const lim = Date.now() - 7 * 86400000; return Object.fromEntries(Object.entries(o).filter(([, t]) => t > lim)); } catch (e) { return {}; } };
  const markDetail = (id) => { try { const o = triedDetail(); o[id] = Date.now(); localStorage.setItem(DETAIL_KEY, JSON.stringify(o)); } catch (e) { /* 覚えられなくても動く */ } };
  let detailBusy = false;
  async function fillDetails() {
    if (detailBusy) return;
    const tried = triedDetail();
    const list = [...state.visit, ...state.later].map((it) => it.shop).filter((s) => needsDetail(s) && !tried[s.id]).slice(0, 8);
    if (!list.length) return;
    detailBusy = true;
    try {
      let left = list.slice();
      const apply = async (res) => {
        for (const s of left.slice()) {
          const r = res[String(s.id)];
          if (!r) continue;
          left = left.filter((x) => x !== s);
          markDetail(s.id);
          if (r.s === 'none' && r.p) { try { await D.visits.setDetails(s.id, r.p); } catch (e) { /* 次に開いた時にもう一度 */ } }
        }
      };
      let j = await D.siteLookup(left, false);
      await apply(j.results || {});
      for (let i = 0; i < 12 && left.length; i++) {    // 裏の確認を待つ（最大およそ3分）
        await new Promise((r) => setTimeout(r, 15000));
        j = await D.siteLookup(left, true);
        await apply(j.results || {});
      }
      left.forEach((s) => markDetail(s.id));            // 確認できなかった店は、1週間は聞き直さない
    } catch (e) { /* 次に開いた時にもう一度 */ } finally { detailBusy = false; }
  }
  const HOURS_UNCONFIRMED = '営業時間は未確認（Googleマップで確認）';
  const fmtDist = (m) => (m < 1000 ? `${Math.round(m)}m` : `${(m / 1000).toFixed(1)}km`);
  // 営業時間のデータが無い店は「不明」として、営業中のフィルタで落とさない（定休日とは区別する）
  // 営業時間が分からない日は、外さない（定休とは違う）
  const isOpenOn = (s, date) => {
    if (!hasHoursData(s)) return true;
    const v = (s.hours || {})[weekKey(date)];
    return v === UNKNOWN_HOURS || !!v;
  };
  const findIn = (list, id) => list.find((x) => x.id === id);
  const findShop = (id) => findIn(state.pool, id) || (findIn(state.visit, id) || {}).shop || (findIn(state.later, id) || {}).shop;
  const inVisit = (id) => state.visit.some((x) => x.id === id);
  const inLater = (id) => state.later.some((x) => x.id === id);

  function distM(a, b) {
    const R = 6371000, rad = (x) => (x * Math.PI) / 180;
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function hoursRow(s, date) {
    if (!hasHoursData(s)) return has(s.hoursRaw) ? `<p class="meta hours-unknown">営業時間（地図データの原文）：${esc(s.hoursRaw)}</p>` : `<p class="meta hours-unknown">${HOURS_UNCONFIRMED}</p>`;   // 7日分の「時間不明」を並べない
    const wk = date ? weekKey(date) : '';
    return `<div class="hours">${DAY_ORDER.map((i) => {
      const k = DAY_KEYS[i];
      const h = (s.hours || {})[k];
      return `<span class="hpill${h ? '' : ' closed'}${k === wk ? ' sel' : ''}"><b>${WD_JP[i]}</b>${h ? esc(h) : '定休日'}</span>`;
    }).join('')}</div>`;
  }

  // ---------- 日付：今日・明日＋カレンダー（月をまたいで選べる） ----------
  // 選べる範囲：2日前〜120日先（JST）
  const DATE_MIN = () => addDays(todayJst(), -2);
  const DATE_MAX = () => addDays(todayJst(), 120);
  const CAL = { search: null, sheet: null }; // 表示中の月（YYYY-MM）
  const CAL_OPEN = { search: false, sheet: false }; // カレンダーを開いているか（普段は閉じている）

  // 選んだ日付だけの簡易表示。タップするとカレンダーが開く（もう一度で閉じる）
  function calToggleHTML(kind, sel) {
    const open = CAL_OPEN[kind];
    return `<button class="cal-toggle${open ? ' open' : ''}" data-act="cal-toggle" data-kind="${kind}" aria-expanded="${open}">
      <span>${fmtDate(sel)}</span>${ic('down')}</button>`;
  }
  let dateCtx = null;                        // 訪問日シートの対象 {id, kind, sel}

  function shiftMonth(ym, d) {
    const [y, m] = ym.split('-').map(Number);
    return ymdOf(new Date(Date.UTC(y, m - 1 + d, 1))).slice(0, 7);
  }

  // 今日・明日のボタン（選ばれている日は縁を光らせる）
  function quickDates(sel, act, extra = '') {
    const t = todayJst();
    return `<div class="quick">${[['今日', t], ['明日', addDays(t, 1)]].map(([l, d]) =>
      `<button class="pill-btn${d === sel ? ' on' : ''}" data-act="${act}" data-date="${d}" ${extra}>${l}　${Number(d.slice(5, 7))}/${Number(d.slice(8))}</button>`).join('')}</div>`;
  }

  // カレンダー（kind は 'search' か 'sheet'）
  function calHTML(kind, sel, act, extra = '') {
    const min = DATE_MIN(), max = DATE_MAX(), t = todayJst();
    if (!CAL[kind]) CAL[kind] = (sel || t).slice(0, 7);
    const ym = CAL[kind];
    const [y, m] = ym.split('-').map(Number);
    const last = ymdOf(new Date(Date.UTC(y, m, 0)));
    const prevOk = last >= min;
    const nextOk = addDays(last, 1) <= max;
    let cells = '';
    for (let i = 0; i < wdOf(`${ym}-01`); i++) cells += '<span></span>';
    for (let day = 1; day <= Number(last.slice(8)); day++) {
      const d = `${ym}-${pad(day)}`;
      const off = d < min || d > max;
      cells += `<button class="cal-day${d === sel ? ' on' : ''}${d === t ? ' today' : ''}" data-act="${act}" data-date="${d}" ${extra}${off ? ' disabled' : ''} aria-label="${fmtDate(d)}">${day}</button>`;
    }
    return `<div class="cal">
      <div class="cal-head">
        <button class="icon-btn cal-nav" data-act="cal-nav" data-kind="${kind}" data-d="-1" ${prevOk ? '' : 'disabled'} aria-label="前の月">${ic('back')}</button>
        <b>${y}年${m}月</b>
        <button class="icon-btn cal-nav" data-act="cal-nav" data-kind="${kind}" data-d="1" ${nextOk ? '' : 'disabled'} aria-label="次の月">${ic('next')}</button>
      </div>
      <div class="cal-grid">${WD_JP.map((w) => `<span class="cal-wd">${w}</span>`).join('')}${cells}</div>
    </div>`;
  }

  // 横にスクロールする行の端に、続きがある合図（グラデーション）を出す
  function markEdges() {
    $$('.hscroll').forEach((el) => {
      const w = el.parentElement;
      if (!w) return;
      const max = el.scrollWidth - el.clientWidth;
      w.classList.toggle('edge-l', el.scrollLeft > 4);
      w.classList.toggle('edge-r', max > 4 && el.scrollLeft < max - 4);
    });
  }
  root.addEventListener('scroll', (e) => {
    if (e.target && e.target.classList && e.target.classList.contains('hscroll')) markEdges();
  }, true);
  window.addEventListener('resize', markEdges);

  // （旧）日付チップ行。新しい日付の表示では使わない
  function dateStrip(sel, act, extra = '') {
    const t = todayJst();
    let h = '';
    for (let k = -2; k <= 7; k++) {
      const d = addDays(t, k);
      const lab = k === 0 ? '今日' : k === 1 ? '明日' : ' ';
      h += `<button class="dchip${d === sel ? ' on' : ''}" data-act="${act}" data-date="${d}" ${extra}><small>${lab}</small><b>${Number(d.slice(5, 7))}/${Number(d.slice(8))}</b><span>${WD_JP[wdOf(d)]}</span></button>`;
    }
    return `<div class="dstrip">${h}</div>`;
  }

  function copyText(text, msg = 'コピーしました') {
    const fallback = () => {
      const t = document.createElement('textarea');
      t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      t.remove();
      toast(ok ? msg : 'コピーできませんでした');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast(msg), fallback);
    } else fallback();
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  function openSheet(title, html) {
    const sheet = $('#sheet');
    sheet.innerHTML = `<div class="scrim" data-close></div><section class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}"><header class="sheet-head"><h2>${esc(title)}</h2><button class="icon-btn" data-close aria-label="閉じる">${ic('x')}</button></header><div class="sheet-body">${html}</div></section>`;
    sheet.hidden = false;
    root.host.classList.add('lock'); // 開いている間は、後ろの画面を動かさない（完了報告アプリ側のクラス）
    return sheet;
  }
  function closeSheet() {
    const sheet = $('#sheet');
    sheet.hidden = true;
    sheet.innerHTML = '';
    root.host.classList.remove('lock');
    dateCb = null;
  }

  // ---------- 検索画面 ----------
  function renderArea() {
    const a = state.area;
    $('#s-area').innerHTML = `
      <div class="seg three">
        <button class="${a.mode === 'address' ? 'on' : ''}" data-act="area-mode" data-v="address">住所・町名</button>
        <button class="${a.mode === 'gps' ? 'on' : ''}" data-act="area-mode" data-v="gps">現在地</button>
        <button class="${a.mode === 'map' ? 'on' : ''}" data-act="area-mode" data-v="map">地図で探す</button>
      </div>
      ${a.mode === 'map'
        ? `<button class="btn wide" data-act="map-draw">${ic('map')}地図を開いて円を描く</button>
           <p class="hint">地図を指でなぞって円を描くと、その円の中から探します。</p>`
        : a.mode === 'address'
        ? `<label class="field"><span class="sr">住所・町名</span><input id="addr" type="text" placeholder="例：〇〇区〇〇" value="${esc(a.address)}" autocomplete="off"></label>`
        : `<button class="btn wide" data-act="gps">${ic('gps')}${a.lat == null ? '現在地を取得する' : '現在地を取得済み（取り直す）'}</button>
           ${a.lat == null ? '<p class="hint">位置情報を許可すると、今いる場所の周りから探します。</p>' : hereHTML(a)}`}`;
  }
  // 取った現在地の住所（何県・何市・何町）を、ボタンの下にはっきり出す。調べ中・取れなかったときも分かるように
  function hereHTML(a) {
    const name = a.place ? esc(a.place) : (a.place === '' ? '住所は取れませんでした' : '住所を調べています…');
    return `<div class="here" aria-live="polite">
        <span class="here-label">${ic('gps')}今いる場所</span>
        <strong class="here-name">${name}</strong>
        <p class="hint">この場所の周りから探します。</p>
      </div>`;
  }

  function renderRadius() {
    $('#s-radius').innerHTML = `<div class="hwrap"><div class="seg scroll hscroll">${RADIUS.map(([k, l]) =>
      `<button class="${state.radius === k ? 'on' : ''}" data-act="radius" data-v="${k}">${l}</button>`).join('')}</div></div>`;
  }

  function renderDate() {
    const el = $('#s-date');
    el.innerHTML = `${calToggleHTML('search', state.date)}${quickDates(state.date, 'search-date')}${CAL_OPEN.search ? calHTML('search', state.date, 'search-date') : ''}`;
  }

  let genreOpen = null;    // 開いている大タブ（押すと、その子ジャンルの小タブが出る）
  // 業種：横にスクロールする大タブ（全て・飲食店・飲食店以外・美容院…）。大タブを選ぶと、その下に子ジャンルの小タブが出る
  function renderInd() {
    const sel = state.pIndustries;
    // 説明は、今開いている大タブと、実際の絞り込み（選んだ細かいジャンルがあればそれだけ。なければ大タブの区分）に合わせる
    const openGroup = GENRE_GROUPS.find((g) => g.name === genreOpen);
    const hint = sel.size
      ? `選んだ${sel.size}件のジャンルの店を探します`
      : !openGroup
        ? '飲食店と、それ以外の店を探します'
        : state.category === 'food'
          ? '飲食店を探します。細かいジャンルを選ぶと、その店だけに絞ります'
          : `細かいジャンルを選ぶと、${openGroup.name}の店に絞ります。選ぶまでは、飲食店以外の店すべてです`;
    const food = GENRE_GROUPS[0], rest = GENRE_GROUPS.slice(1);
    const tab = (on, attrs, label, n = 0) => `<button class="gtab${on ? ' on' : ''}" ${attrs} aria-pressed="${on}">${esc(label)}${n ? `<span class="genre-n">${n}</span>` : ''}</button>`;
    const countOf = (g) => g.items.filter((i) => sel.has(i)).length;
    const tabs = [
      tab(genreOpen === food.name, `data-act="gt-genre" data-name="${esc(food.name)}"`, food.name, countOf(food)),
      ...rest.map((g) => tab(genreOpen === g.name, `data-act="gt-genre" data-name="${esc(g.name)}"`, g.name, countOf(g))),
    ].join('');
    const open = GENRE_GROUPS.find((g) => g.name === genreOpen);
    let kids = '';
    if (open) {
      const allOn = open.items.every((i) => sel.has(i));
      kids = `<div class="kids-head"><span class="genre-sum">${esc(open.name)}の細かいジャンル</span><button class="btn small" data-act="gt-all-kids">${allOn ? 'この中を全部外す' : 'この中を全部選択'}</button></div>
        <div class="genre-kids" role="group" aria-label="${esc(open.name)}の細かいジャンル">${open.items.map((n) => `<button class="chip${sel.has(n) ? ' on' : ''}" data-act="gt-kid" data-name="${esc(n)}" aria-pressed="${sel.has(n)}">${esc(n)}</button>`).join('')}</div>`;
    }
    const everyName = GENRE_GROUPS.flatMap((g) => g.items);
    const genreAll = root.querySelector('#genreAll');
    if (genreAll) genreAll.textContent = everyName.every((i) => sel.has(i)) ? '全てを外す' : '全てを選択';
    // 「○件 選択中」は残す（全部外すのは、右上の「全てを外す」だけ）
    const picked = sel.size ? `<div class="stack-row"><span class="genre-sum">${sel.size}件 選択中</span></div>` : '';
    // 検索画面と提案リスト（絞り込み）で、同じ業種の区分を出す。描くのは今見えている画面の方だけ（もう一方は空にする）。
    // どちらで選んでも、同じ選びになる
    const html = `
      <div class="gtabs" role="tablist" aria-label="業種">${tabs}</div>
      <p class="hint">${hint}</p>
      ${kids}
      ${picked}
      <p class="hint">選んだジャンルは、取得した結果の中から絞ります（検索はし直しません）。</p>`;
    const onProposal = curScreen === 'proposal';
    $('#s-ind').innerHTML = onProposal ? '' : html;
    const pInd = $('#pInd');
    if (pInd) pInd.innerHTML = onProposal ? html : '';
    renderProposal(); // 業種を変えたら、提案の一覧も合わせる（renderProposal は renderInd を呼ばない）
  }

  // ---------- 提案リスト ----------
  // 提案の見出しに出す「探している業種」：今選んでいる業種の名前。選んでいなければ、今の大タブの区分（検索時の名前は使わない）
  function filterLabel() {
    const picked = [...state.pIndustries];
    if (!picked.length) return catLabel(state.category);
    return picked.length > 2 ? `${picked.slice(0, 2).join('・')} ほか${picked.length - 2}件` : picked.join('・');
  }
  // 選んだ業種があれば、業種だけで絞る（大タブの区分は、業種を選んでいないときだけ効く）。
  // 区分まで掛けると、別の大タブで選んだ業種や「全てを選択」が、区分の外として消えてしまうため
  function visibleList() {
    let list = state.pool.slice().sort(SORTERS[state.pSort] || SORTERS.rec);
    list = list.filter(keepable);   // チェーン・サイトのある店は、どの経路から来ても出さない（最後の守り）
    if (state.pIndustries.size) list = list.filter((s) => state.pIndustries.has(s.industry));
    else if (state.category !== 'all') list = list.filter((s) => s.group === state.category);   // 飲食店・飲食店以外（取得済みの結果から）
    if (state.openOnly) list = list.filter((s) => isOpenOn(s, state.date));
    { const known = knownList(); list = list.filter((s) => !isRegistered(s, known)); }   // 登録済みの店（訪問予定・後で訪問・完了報告・訪問NG）は出さない。訪問予定に入れた店も、ここで提案から消える
    // サイトが無いと確認できた店を先に、確認できなかった店（未確認）は後ろに
    const unv = list.filter((s) => s.siteUnverified);
    if (unv.length) list = list.filter((s) => !s.siteUnverified);
    // ルート順は、絞り込みのあとの店で、毎回作り直す（業種や営業中の変更にも合う）
    if (state.pSort === 'route') list = routeList(list);
    return unv.length ? list.concat(unv) : list; // 件数の指定はなし。候補（1ページ目の20件・追加ぶんも含む）すべてから作る
  }
  // 距離の表示：ルート順のときは、前の店からの区間距離（出発点からの最初の店は、その距離）
  const legText = (s) => (state.pSort === 'route' ? (s.leg == null ? '—' : fmtDist(s.leg)) : fmtDist(s.distance));

  function renderProposal() {
    const sn = state.snap;
    // 並び替えは、完了報告アプリの上のバーに出す（その並びの印を合わせる）
    window.dispatchEvent(new CustomEvent('ml-proposal', { detail: { sort: state.pSort } }));
    if (!sn) {
      $('#pSummary').textContent = 'まだ提案がありません。';
      $('#pView').innerHTML = '';
      $('#pOpenLabel').textContent = '';
      $('#pList').innerHTML = `<div class="empty"><p>まだ提案がありません。</p><button class="btn primary" data-act="go-search">条件を決める</button></div>`;
      return;
    }
    $('#pSummary').textContent = `${sn.area}／半径 ${sn.radius}／候補 ${state.pool.length}件／訪問日 ${fmtDate(state.date)}／${filterLabel()}${state.verify ? `／サイトの有無などを確認中 ${state.verify.done}/${state.verify.total}件` : ''}`;
    // 一覧／地図の切り替えは、画面の下のドックに出す
    $('#pView').innerHTML = [['list', '一覧'], ['map', '地図で見る']].map(([k, l]) =>
      `<button class="${state.pView === k ? 'on' : ''}" data-act="p-view" data-v="${k}">${l}</button>`).join('');

    // 業種は折りたたみ（中の区分は renderInd が描く）。閉じているときも、選んだ業種が分かるように小さく出す
    const picked = [...state.pIndustries];
    $('#pIndSum').textContent = picked.length ? `${picked.slice(0, 2).join('・')}${picked.length > 2 ? ` ほか${picked.length - 2}件` : ''}` : '全業種';
    $('#pIndFold').open = !!state.pIndOpen;

    $('#pOpenLabel').textContent = `${fmtDate(state.date)}営業している店のみ`;
    const sw = $('#pOpen');
    sw.setAttribute('aria-checked', String(state.openOnly));

    const list = visibleList();
    if (state.pView === 'map') {
      $('#pList').innerHTML = mapPanelHTML(list) + moreHTML();
      mountMap(list);
      return;
    }
    dropInline();   // 一覧に戻すときは、地図を外す
    $('#pList').innerHTML = (list.length
      ? list.map((s, i) => proposalCard(s, i + 1)).join('')
      : state.verify ? `<div class="empty"><p>店を1件ずつ確認しています（${state.verify.done}/${state.verify.total}件）。</p><p class="hint">確認が済んだ店から、ここに増えていきます。</p></div>`
      : `<div class="empty"><p>条件に合う店がありませんでした。</p><p class="hint">半径を広げるか、条件を変えてもう一度お試しください。</p></div>`) + moreHTML();
  }

  // 店のカード：評価の点数（○/10）は出さない。おすすめ順の並びには、内部の点数を使う（画面には出さない）
  function proposalCard(s, rank) {
    const open = isOpenOn(s, state.date);
    const inList = inVisit(s.id) || inLater(s.id);
    const banner = s.visited
      ? `<div class="banner">${ic('info')}訪問済みの店です</div>`
      : inList ? `<div class="banner">${ic('info')}訪問予定に入っています</div>` : '';
    return `<article class="card shop">
      ${banner}
      <div class="shop-head">
        <span class="rank">${rank}位</span><span class="tag">${esc(s.industry)}</span>
      </div>
      <h3 class="shop-name">${esc(s.name)}</h3>
      ${s.reasons.length ? `<ul class="reasons">${s.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
      <p class="meta">${ic('pin')}<span>${esc(addrText(s))}</span></p>
      ${s.siteUnverified ? '<p class="meta hours-unknown">サイトの有無は未確認</p>' : ''}
      <div class="meta-row">
        <span class="dist">${state.pSort === 'route' ? '前から ' : ''}${legText(s)}</span>
        ${!hasHoursData(s) ? `<span class="vtime">${has(s.hoursRaw) ? esc(s.hoursRaw) : HOURS_UNCONFIRMED}</span>` : open ? `<span class="vtime">${esc((s.hours || {})[weekKey(state.date)])}</span>` : '<span class="vtime closed">選択日は定休日</span>'}
        ${s.insta ? `<a class="pill-btn" href="https://www.instagram.com/${esc(s.insta)}" target="_blank" rel="noopener">${ic('insta')}@${esc(s.insta)}</a>` : ''}
      </div>
      <div class="actions">
        <button class="btn" data-act="add" data-id="${s.id}" ${inVisit(s.id) ? 'disabled' : ''}>${ic('plus')}${inVisit(s.id) ? '追加済み' : '訪問予定に追加'}</button>
        <button class="btn" data-act="copy-map" data-id="${s.id}">${ic('copy')}Map URLコピー</button>
        <a class="btn icon" href="${esc(mapUrl(s))}" target="_blank" rel="noopener" aria-label="地図で開く">${ic('map')}</a>
        <button class="btn text" data-act="block" data-id="${s.id}">${ic('block')}訪問NG</button>
      </div>
    </article>`;
  }

  // ---------- 訪問リスト・後で訪問 ----------
  // 同じ店が別の案件でも予定に入っているときの表示（本体の予定・詳細と同じ判定と文面）
  function dupFlag(id) {
    const o = D.visits.dupOf(id);
    if (!o.length) return '';
    const t = o.slice(0, 3).map((x) => `${x.caseNo || '案件'}（${x.visitDate ? fmtDate(x.visitDate) : '日付未定'}）`).join('、') + (o.length > 3 ? ` ほか${o.length - 3}件` : '');
    return `<p class="dup-flag">${ic('x')}<span>すでに同じお店が別案件であります：${esc(t)}</span></p>`;
  }
  function visitCard(it, kind) {
    const s = it.shop;
    const date = it.visitDate;
    const dateTag = date ? `<span class="vdate">${fmtDate(date)}</span>` : '<span class="vdate none">日付未定</span>';
    const common = `
      <button class="btn" data-act="copy-map" data-id="${s.id}">${ic('copy')}Map URLコピー</button>
      <a class="btn icon" href="${esc(mapUrl(s))}" target="_blank" rel="noopener" aria-label="地図で開く">${ic('map')}</a>`;
    const actions = kind === 'visit'
      ? `${common}<button class="btn" data-act="later-move" data-id="${s.id}">後で訪問</button>
         <button class="btn danger" data-act="remove" data-src="visit" data-id="${s.id}">${ic('x')}外す</button>`
      : `<button class="btn" data-act="back-visit" data-id="${s.id}">${ic('back')}訪問予定に戻す</button>
         ${common}
         <button class="btn danger" data-act="remove" data-src="later" data-id="${s.id}">${ic('x')}外す</button>`;
    return `<article class="card visit${D.visits.dupOf(s.id).length ? ' dup' : ''}">
      <div class="visit-top">${dateTag}<button class="pill-btn" data-act="pick-date" data-id="${s.id}" data-kind="${kind}">${ic('cal')}日付を変える</button></div>
      ${dupFlag(s.id)}
      <h3 class="shop-name">${esc(s.name)}</h3>
      <div class="row"><span class="tag">${esc(s.industry)}</span></div>
      <p class="meta">${ic('pin')}<span>${esc(addrText(s))}</span></p>
      ${has(s.phone) ? `<div class="row"><a class="pill-btn" href="tel:${esc(s.phone)}">電話 ${esc(s.phone)}</a></div>` : ''}
      ${hoursRow(s, date)}
      <div class="actions">${actions}</div>
    </article>`;
  }

  function sortForList(items) {
    if (state.listSort === 'dist' && state.userPos) {
      return items.slice().sort((a, b) => distM(state.userPos, a.shop) - distM(state.userPos, b.shop));
    }
    return items;
  }

  function renderVisitList() {
    const items = state.visit;
    $('#lCount').textContent = `${items.length}件`;
    if (!items.length) {
      $('#lList').innerHTML = `<div class="empty"><p>訪問予定は空です。</p><p class="hint">提案リストから店を追加できます。</p></div>`;
      return;
    }
    const groups = new Map();
    items.forEach((it) => {
      const k = it.visitDate || '';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(it);
    });
    const keys = [...groups.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a < b ? -1 : a > b ? 1 : 0));
    $('#lList').innerHTML = keys.map((k) => {
      const list = sortForList(groups.get(k));
      return `<h2 class="date-head">${k ? fmtDate(k) : '日付未定'}<span class="cnt">${list.length}件</span></h2>${list.map((it) => visitCard(it, 'visit')).join('')}`;
    }).join('');
  }

  function renderLaterList() {
    const items = state.later;
    $('#gCount').textContent = `${items.length}件`;
    $('#gList').innerHTML = items.length
      ? items.map((it) => visitCard(it, 'later')).join('')
      : `<div class="empty"><p>後で訪問の店はありません。</p><p class="hint">訪問予定の「後で訪問」から移せます。</p></div>`;
  }

  // 下のタブは、完了報告アプリの下のタブ（同じ棒・同じ見た目）を使う。ここでは作らない（app.js の mlTabs）
  function renderNav() {}
  function renderBadges() {
    const n = { list: state.visit.length, later: state.later.length };
    $$('[data-badge]').forEach((el) => { const c = n[el.dataset.badge]; el.textContent = c ? String(c) : ''; });
  }

  // ---------- ログイン（Googleログインのみ） ----------
  function renderAccount() {
    const el = $('#account');
    if (!el) return;
    const u = state.user;
    el.innerHTML = u
      ? `<div class="acct"><div class="acct-who"><span class="sub">ログイン中</span><b>${esc(u.name)}</b></div>
           <button class="btn small" data-act="logout">ログアウト</button></div>`
      : `<div class="acct"><div class="acct-who"><span class="sub">ログインしてください</span></div>
           <button class="btn small" data-act="login">Googleでログイン</button></div>`;
  }

  // ログインの状態を読み直す（未ログインなら一覧は空・候補も消す）
  // 後から始めた読み直しを優先する（古い結果が新しいログイン結果を上書きしない）
  let userSeq = 0;
  async function refreshUser() {
    const mine = ++userSeq;
    let user = null;
    try {
      const u = await D.currentUser();
      user = u ? { name: u.displayName || u.email || 'ログイン中' } : null;
    } catch (e) {
      user = null;
    }
    if (mine !== userSeq) return; // より新しい読み直しがあれば、この結果は捨てる
    state.user = user;
    state.blocks = await D.getBlocks(); // 未ログインでも、この端末の訪問NGを使う
    renderAll();
  }

  async function login() {
    try {
      await D.signIn();
      await refreshUser();
      if (state.user) toast('ログインしました');
    } catch (e) {
      toast(e && e.code === 'auth/popup-closed-by-user' ? 'ログインを中止しました' : 'ログインできませんでした。もう一度お試しください');
    }
  }

  async function logout() {
    try {
      await D.signOut();
      await refreshUser();
      toast('ログアウトしました');
    } catch (e) {
      toast('ログアウトできませんでした。もう一度お試しください');
    }
  }

  function renderAll() {
    renderAccount();
    requestAnimationFrame(markEdges);
    renderArea(); renderRadius(); renderDate(); renderInd();
    renderProposal(); renderVisitList(); renderLaterList(); renderBadges();
  }

  // ---------- 画面の切り替え ----------
  // 画面の名前は、この画面の中で持つ（完了報告アプリの URL の # は使わない）
  let curScreen = 'search';
  function currentName() {
    return SCREENS.includes(curScreen) ? curScreen : 'search';
  }
  function showScreen() {
    const name = currentName();
    $$('.screen').forEach((s) => s.classList.toggle('active', s.dataset.screen === name));
    renderAll();
    window.scrollTo(0, 0);
    // 下のタブ（完了報告アプリの棒）の選ばれている印を合わせる
    window.dispatchEvent(new CustomEvent('ml-screen', { detail: name }));
  }
  function go(name) {
    curScreen = name;
    showScreen();
  }

  // 「地図で探す」「地図から探す」：全画面の地図で円を描く（描画は draw-map.js、検索は searchCircle）。円を描かずに閉じたら、エリア選択を元の選びに戻す
  async function openDrawMap() {
    if (!window.MLDrawMap) {
      await new Promise((res) => { const s = document.createElement('script'); s.src = '/maplist/draw-map.js'; s.onload = res; s.onerror = res; document.head.appendChild(s); });
    }
    if (!window.MLDrawMap) return toast('地図を読み込めませんでした');
    if (!state.areaMapWired) {
      state.areaMapWired = true;
      root.host.addEventListener('ml:close', (e) => {
        if (!e.detail && state.area.mode === 'map' && curScreen === 'search') { state.area.mode = state.area.prevMode || 'address'; renderArea(); }
      });
    }
    window.MLDrawMap.open({ center: state.area.lat != null ? { lat: state.area.lat, lng: state.area.lng } : (state.userPos || null), onCircle: searchCircle, geocode: D.geocode });
  }

  // ---------- 検索の実行 ----------
  // 検索の条件（件数は持たない。提案は取れている候補（1ページ目20件＋追加ぶん）から作る）
  function searchKey() {
    const a = state.area;
    return JSON.stringify({
      ver: POOL_VER,
      mode: a.mode,
      where: a.mode === 'address' ? a.address.trim() : [a.lat, a.lng],
      radius: state.radius,
      category: 'all',
      date: state.date,
    });
  }

  async function runSearch() {
    const a = state.area;
    if (a.mode === 'map') return openDrawMap();   // 地図で探す：地図で円を描いて探す
    let center, viewport = null;
    const key = searchKey();
    // 同じ条件・同じ日なら、検索せず、保存してある候補から作る（再検索の回数を減らす）
    if (key === state.poolKey && state.poolDay === todayJst() && state.pool.length) {
      const blocked0 = new Set(state.blocks.map((b) => b.id));
      state.pool = state.pool.filter((s) => !blocked0.has(s.id));
      state.pSort = 'dist';     // 検索結果が出たときは、近い順から（地図の切り替えより優先）
      go('proposal');
      saveUiSoon();
      toast('保存してある候補から作りました（検索はしていません）');
      return;
    }
    const btn = $('[data-act="run-search"]');
    btn.disabled = true; btn.textContent = '探しています…';
    try {
      if (a.mode === 'address') {
        const text = a.address.trim();
        if (!text) return toast('住所か町名を入力してください');
        center = await D.geocode(text);
        if (!center) return toast('場所が見つかりませんでした');
        viewport = center.viewport || null;
      } else {
        if (a.lat == null) return toast('先に現在地を取得してください');
        center = { lat: a.lat, lng: a.lng };
      }
      const town = state.radius === 'town';
      const radiusM = RADIUS.find((r) => r[0] === state.radius)[2];
      // 最初は1ページ目（20件）だけ。次のページは「追加で20件を見る」で取る
      const args = { center, radius: radiusM, town, viewport: town ? viewport : null, category: 'all' };
      const { shops: raw, hasMore } = await D.searchShops({ ...args, page: 1 });
      state.searchId++; state.vSeen = new Set(); state.verify = null;
      state.pool = [];
      state.searchArgs = args;
      state.nextPage = 2;
      state.hasMore = hasMore && 1 < MAX_PAGES;
      state.poolKey = key;
      state.poolDay = todayJst();
      await beginVerify(raw, center);      // 確認済みの店から順に state.pool へ足していく（残りは裏で）
      state.snap = {
        area: a.mode === 'address' ? a.address.trim() : '現在地',
        radius: RADIUS.find((r) => r[0] === state.radius)[1],
      };
      state.openOnly = true;
      state.expanded = new Set();
      state.pSort = 'dist';     // 検索結果が出たときは、近い順から（地図の切り替えより優先）
      go('proposal');
      saveUiSoon();
    } catch (e) {
      toast(e && e.message ? e.message : '取得に失敗しました。時間をおいてもう一度お試しください');
    } finally {
      btn.disabled = false; btn.textContent = '提案リストを作る';
    }
  }

  // ---------- 1件ずつ確認してから出す ----------
  // 検索で取れた店（OpenStreetMap）を、ウェブサイトの有無・正しい住所・業種・営業時間まで確認してから、通った店から順に提案リストへ足す。
  // サイトのある店は出さない。確認できなかった店は、待ちすぎずに「サイトの有無は未確認」として後ろに出す。1件の失敗で検索全体は止めない。
  let renderTimer = null;
  const renderSoon = () => {
    if (renderTimer) return;
    renderTimer = setTimeout(() => { renderTimer = null; saveUiSoon(); if (root.querySelector('#pSummary')) renderProposal(); fillAddresses(); }, 200);
  };
  // 検索した場所の市区町村（例：東京都板橋区）。確認（Googleの店検索）で、同じ名前の別の店と取り違えないために付ける。取れなければ空（待たない）
  const areaCache = new Map();
  async function searchArea(c) {
    if (!c || !Number.isFinite(c.lat) || !Number.isFinite(c.lng)) return '';
    const k = c.lat.toFixed(3) + ',' + c.lng.toFixed(3);
    if (areaCache.has(k)) return areaCache.get(k);
    let a = '';
    try {
      const t = await Promise.race([D.addressOf(c), new Promise((r) => setTimeout(() => r(null), 3000))]);
      const m = String(t || '').match(/^(.{2,3}[都道府県])(.+?[市区町村])/);
      a = m ? m[1] + m[2] : '';
    } catch (e) { a = ''; }
    if (a) areaCache.set(k, a);
    return a;
  }
  async function beginVerify(raw, center) {
    const sid = state.searchId;
    const blocked = new Set(state.blocks.map((b) => b.id));
    const known = knownList();
    const fresh = raw.filter((s) => keepable(s) && !blocked.has(s.id) && !state.vSeen.has(s.id) && !isRegistered(s, known));
    fresh.forEach((s) => state.vSeen.add(s.id));
    if (!fresh.length) return;
    state.verify = { done: (state.verify && state.verify.done) || 0, total: ((state.verify && state.verify.total) || 0) + fresh.length };
    const hooks = {
      cancelled: () => sid !== state.searchId,
      onShop: (shop, verified) => {
        if (sid !== state.searchId) return;
        const s2 = withScores({ ...shop, siteUnverified: !verified });
        if (!keepable(s2) || blocked.has(s2.id) || isRegistered(s2)) return;
        const i = state.pool.findIndex((x) => x.id === s2.id);
        if (i >= 0) state.pool[i] = s2; else state.pool.push(s2);
        renderSoon();
      },
      onOwn: (id) => {                                              // 独自サイトあり：出さない（あとで分かった場合は取り除く）
        if (sid !== state.searchId) return;
        const n = state.pool.length;
        state.pool = state.pool.filter((x) => x.id !== id);
        if (state.pool.length !== n) renderSoon();
      },
      onProgress: (done, total) => {
        if (sid !== state.searchId) return;
        state.verify = done >= total ? null : { done, total: state.verify ? state.verify.total : total };   // 全部決まったら、確認中の表示を消す
        renderSoon();
      },
      onSettled: () => { if (sid === state.searchId) { state.verify = null; renderSoon(); } },
    };
    state.verify = { done: 0, total: fresh.length };
    hooks.area = await searchArea(center);
    // 確認の失敗・遅れで検索は止めない。12秒たっても最初の確認が返らなければ、全部を「未確認」として先に進む
    const verifying = D.verifyShops(fresh, center, hooks).then(() => 'ok', () => 'fail');
    const r = await Promise.race([verifying, new Promise((res) => setTimeout(() => res('slow'), 12000))]);
    if (r !== 'ok') { fresh.forEach((s) => { if (!state.pool.some((x) => x.id === s.id)) hooks.onShop(s, false); }); if (r === 'fail') state.verify = null; }
  }

  // 「地図から探す」：描いた円（中心と半径）の中の店を、いつもと同じ検索（OSM/Overpass・無料。チェーンとサイトのある店は除外）で探して、提案リストに出す
  const DRAW_MAX_M = 10000;   // サーバーの検索は半径10kmまで
  const radiusLabel = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1).replace(/\.0$/, '')}km` : `${Math.round(m / 10) * 10}m`);
  let circleBusy = false;
  async function searchCircle(c) {
    if (circleBusy || !c) return;
    circleBusy = true;
    const go0 = root.querySelector('[data-dm="go"]');
    if (go0) { go0.disabled = true; go0.dataset.html = go0.innerHTML; go0.textContent = '探しています…'; }
    try {
      const radiusM = Math.min(DRAW_MAX_M, Math.max(100, Math.round(c.radiusM)));
      if (c.radiusM > DRAW_MAX_M) toast('広すぎるので、半径10kmの範囲で探します');
      const center = { lat: c.lat, lng: c.lng };
      const args = { center, radius: radiusM, town: false, viewport: null, category: 'all' };
      const { shops: raw, hasMore } = await D.searchShops({ ...args, page: 1 });
      state.searchId++; state.vSeen = new Set(); state.verify = null;
      state.pool = [];
      state.searchArgs = args;
      state.nextPage = 2;
      state.hasMore = hasMore && 1 < MAX_PAGES;
      await beginVerify(raw, center);
      state.poolKey = JSON.stringify({ ver: POOL_VER, circle: [+center.lat.toFixed(5), +center.lng.toFixed(5), radiusM], category: 'all', date: state.date });
      state.poolDay = todayJst();
      state.snap = { area: '地図で描いた円', radius: radiusLabel(radiusM) };
      state.openOnly = true;
      state.expanded = new Set();
      state.pSort = 'dist';     // 検索結果は近い順から（ピンは「地図で見る」で番号つきで出る）
      state.pView = 'list';
      if (window.MLDrawMap) window.MLDrawMap.close();
      go('proposal');
      saveUiSoon();
    } catch (e) {
      toast(e && e.message ? e.message : '取得に失敗しました。時間をおいてもう一度お試しください');
      const g = root.querySelector('[data-dm="go"]');
      if (g) { g.disabled = false; g.innerHTML = g.dataset.html || 'この範囲で探す'; }
    } finally { circleBusy = false; }
  }

  // 「追加で20件を見る」：同じ条件で次のページを取り、候補と提案に足す（自動では取りに行かない）
  async function loadMore() {
    if (!state.hasMore || !state.searchArgs || !state.pool.length) return;
    const page = state.nextPage;
    const btn = $('[data-act="more-results"]');
    if (btn) { btn.disabled = true; btn.textContent = '取りに行っています…'; }
    try {
      const { shops, hasMore } = await D.searchShops({ ...state.searchArgs, page });
      const have = new Set(state.pool.map((s) => s.id));
      const add = shops.filter((s) => keepable(s) && !have.has(s.id) && !state.vSeen.has(s.id));
      state.nextPage = page + 1;
      state.hasMore = hasMore && page < MAX_PAGES;
      renderProposal();
      toast(add.length ? `${add.length}件を確認しながら足します` : '新しい候補はありませんでした');
      await beginVerify(add, state.searchArgs.center);
    } catch (e) {
      renderProposal();
      toast((e && e.message) || '追加で取れませんでした。もう一度お試しください');
    }
  }

  // 提案リストの下の「追加で20件を見る」（次がないときは押せない表示）
  function moreHTML() {
    if (!state.searchArgs || !state.pool.length) return '';
    return state.hasMore
      ? `<div class="more"><button class="btn wide" data-act="more-results">追加で20件を見る</button>
           <p class="hint">いま${state.pool.length}件。押したときだけ、次の20件を取りに行きます（1分類は60件まで）</p></div>`
      : `<div class="more"><button class="btn wide" disabled>これ以上の候補はありません</button>
           <p class="hint">1分類あたり60件までです（いま${state.pool.length}件）</p></div>`;
  }

  function locate(done) {
    if (!navigator.geolocation) return toast('この端末では現在地を使えません');
    toast('現在地を取得しています');
    navigator.geolocation.getCurrentPosition((p) => {
      state.area.lat = p.coords.latitude;
      state.area.lng = p.coords.longitude;
      state.area.place = null;
      state.userPos = { lat: p.coords.latitude, lng: p.coords.longitude };
      renderArea();
      toast('現在地を取得しました');
      saveUiSoon();
      resolvePlace();
      if (done) done();
    }, () => toast('現在地を取得できませんでした'), { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
  }

  // 現在地の住所（何県・何市・何町）を取る。取れたら表示して端末に保存する。取れなければ「取れませんでした」と出す
  function resolvePlace() {
    const at = { lat: state.area.lat, lng: state.area.lng };
    if (at.lat == null) return;
    const same = () => state.area.lat === at.lat && state.area.lng === at.lng; // 取り直していたら、古い結果は捨てる
    state.area.place = null;
    renderArea();
    D.placeName(at).then((name) => {
      if (!same()) return;
      state.area.place = name || '';
      renderArea();
      saveUiSoon();
    }).catch(() => {
      if (!same()) return;
      state.area.place = '';
      renderArea();
      saveUiSoon();
    });
  }

  // ---------- 日付選択 ----------
  function openDatePick(id, kind) {
    const it = findIn(kind === 'later' ? state.later : state.visit, id);
    if (!it) return;
    dateCb = (d) => setVisitDate(id, d, kind);
    dateCtx = { id, kind, sel: it.visitDate || state.date };
    CAL.sheet = null; // 選ばれている日の月から表示
    CAL_OPEN.sheet = false; // 普段は閉じておく
    openSheet('訪問予定日', '<div id="dateBody"></div>');
    renderDateSheet();
  }

  // 訪問日シートの中身（今日・明日＋カレンダー）
  function renderDateSheet() {
    const el = $('#dateBody');
    if (!el || !dateCtx) return;
    const { id, kind, sel } = dateCtx;
    const extra = `data-id="${id}" data-kind="${kind}"`;
    el.innerHTML = `${calToggleHTML('sheet', sel)}${quickDates(sel, 'dpick', extra)}${CAL_OPEN.sheet ? calHTML('sheet', sel, 'dpick', extra) : ''}
      <div class="stack"><button class="btn text wide" data-act="dpick-none" data-id="${id}" data-kind="${kind}">日付未定にする</button></div>`;
  }

  async function setVisitDate(id, date) {
    try {
      await D.visits.setDate(id, date); // 訪問リスト・後で訪問とも、同じ visits の日付を変える
    } catch (e) {
      toast((e && e.message) || '日付を変えられませんでした。もう一度お試しください');
    }
    // 表示は、完了報告アプリの変更を受けて読み直す（dc-visits-changed）
  }

  // ---------- 訪問リストの操作 ----------
  // 保存は、完了報告アプリの visits に対して行う（この端末には何も保存しない）
  function saveAll() {}

  // 訪問リストと後で訪問の読み直し（完了報告アプリの visits が変わったとき・画面を開いたとき）
  function syncVisits() {
    state.visit = D.visits.list();
    state.later = D.visits.laterList();
    setTimeout(fillAddresses, 0);   // 住所が空で座標がある店の住所を、座標から入れる
  }

  function addVisit(id) {
    const s = findIn(state.pool, id) || findShop(id);
    if (!s || inVisit(id) || !keepable(s)) return;   // チェーン・サイトのある店は訪問予定にも入れない
    if (isRegistered(s)) { toast('同じお店がすでにあります（訪問予定・後で訪問・完了報告・訪問NGのどれか）'); renderAll(); return; }   // 別の登録番号で同じ店を重ねて入れない
    D.visits.add(stripScores(s), state.date)
      .then(() => toast('訪問予定に追加しました'))
      .catch((e) => toast((e && e.message) || '訪問予定に追加できませんでした。もう一度お試しください'));
  }

  function stripScores(s) {
    const { sub, total5, overall, reasons, ...rest } = s; // 一覧に必要な店の情報だけ残す
    return rest;
  }

  // 訪問リスト ⇄ 後で訪問。訪問リストに出し入れするときは、完了報告アプリの visits を変える
  async function moveList(id, from, to) {
    const src = from === 'visit' ? state.visit : state.later;
    const it = findIn(src, id);
    if (!it) return;
    try {
      // 同じ訪問のまま、後で訪問の印だけを付け外しする（訪問リストと同じデータ）
      await D.visits.setLater(id, to === 'later');
      syncVisits();
      toast(to === 'later' ? '後で訪問に移しました' : '訪問予定に戻しました');
    } catch (e) {
      toast((e && e.message) || '移せませんでした。もう一度お試しください');
    }
    renderAll();
  }

  async function removeFrom(id, src) {
    const msg = 'この店を外しますか？（ゴミ箱に7日間残り、その間は元に戻せます）';
    if (!(await (window.dcConfirm ? window.dcConfirm(msg, { danger: true, okText: '外す' }) : window.confirm(msg)))) return;
    try {
      await D.visits.remove(id); // 訪問リストでも後で訪問でも、同じ visits から外す（ゴミ箱へ）
      toast('外しました（ゴミ箱から7日間は元に戻せます）');
    } catch (e) {
      toast((e && e.message) || '外せませんでした。もう一度お試しください');
    }
    renderAll();
  }

  function copyAll(src) {
    const list = src === 'visit' ? state.visit : state.later;
    if (!list.length) return toast('コピーする店がありません');
    const text = list.map((x, i) => `${i + 1}. ${x.shop.name}\n${mapUrl(x.shop)}`).join('\n\n');
    copyText(text, `${list.length}件のリンクをコピーしました`);
  }

  function sortByDistance() {
    const apply = () => { state.listSort = 'dist'; renderVisitList(); toast('近い順に並べました'); };
    if (state.userPos) return apply();
    locate(apply);
  }

  // ---------- 訪問NG（永久ブロック） ----------
  // ログインしていない人への案内（訪問NGは、メンバーがログインしたときだけ使える）
  function openLoginPrompt(message) {
    openSheet('ログインが必要です', `
      <p class="sub">${esc(message)}</p>
      <p class="hint">検索や提案リストは、ログインしなくても使えます。</p>
      <div class="stack">
        <button class="btn primary wide" data-act="login-from-sheet">Googleでログイン</button>
        <button class="btn text wide" data-close>あとで</button>
      </div>`);
  }

  function openBlockSheet(id) {
    if (!state.user) return openLoginPrompt('訪問NGの登録には、ログインが必要です。');
    const s = findShop(id);
    if (!s) return;
    openSheet('訪問NGに登録', `<p class="sub">${esc(s.name)}</p>
      <p class="hint">登録すると、以降の提案から永久に除外されます。</p>
      <div class="stack">
        ${REASONS_BLOCK.map((r) => `<button class="btn wide" data-act="block-reason" data-id="${esc(id)}" data-r="${esc(r)}">${esc(r)}</button>`).join('')}
        <button class="btn text wide" data-close>スキップ</button>
      </div>`);
  }

  async function doBlock(id, reason) {
    const s = findShop(id);
    if (!s) return;
    try {
      state.blocks = await D.addBlock({ id, name: s.name, reason, at: Date.now(), shop: stripScores(s) });
    } catch (e) {
      // 保存できなかったときは、登録できたように見せない（シートは開いたまま）
      console.error('訪問NGの保存に失敗', e);
      // 原因の見分けに、エラーの種類（例：permission-denied）を出す
      toast(`保存できませんでした（${(e && (e.code || e.name)) || '原因不明'}）。もう一度お試しください`);
      return;
    }
    state.pool = state.pool.filter((x) => x.id !== id);
    closeSheet();
    toast('訪問NGに登録しました');
    renderAll();
  }

  async function openBlockList() {
    if (!state.user) return openLoginPrompt('訪問NGの一覧は、ログインすると見られます。');
    try {
      state.blocks = await D.getBlocks();
    } catch (e) {
      console.error('訪問NG一覧の読み込みに失敗', e);
      return openSheet('訪問NG一覧', '<p class="hint">一覧を読み込めませんでした。少し待ってから開き直してください</p>');
    }
    const body = state.blocks.length
      ? `<ul class="blist">${state.blocks.map((b) => `<li><div><b>${esc(b.name)}</b><small>${esc(b.reason)}</small></div>
          <button class="btn small" data-act="unblock" data-id="${esc(b.id)}">解除</button></li>`).join('')}</ul>`
      : '<p class="hint">登録した店はありません</p>';
    openSheet('訪問NG一覧', body);
  }

  async function unblock(id) {
    try {
      state.blocks = await D.removeBlock(id);
    } catch (e) {
      console.error('訪問NGの解除に失敗', e);
      toast(`解除できませんでした（${(e && (e.code || e.name)) || '原因不明'}）。もう一度お試しください`);
      return;
    }
    toast('解除しました（次の検索から表示されます）');
    renderAll();
    openBlockList();
  }

  // ---------- 地図で見る（店の位置を番号つきのピンで並べる） ----------
  // 番号：1, 2, 3 … と数字で続ける（9の次は10）。2けたのときは、ピンの文字を小さくして枠に収める
  const pinLabel = (i) => String(i + 1);
  const pinClass = (i) => (i + 1 > 9 ? " two" : "");
  const SORT_LABEL = { rec: 'おすすめ順', dist: '近い順', route: 'ルート順' };
  // ---------- 地図（対話式：Leaflet＋OpenStreetMap。店は番号つきのピン。自分の位置は青い点） ----------
  // 指で動かして拡大縮小できる。ピンか一覧の店を押すと、その店が選ばれる（ピン・一覧・店名を同じにそろえる）
  const MAP_TILE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const MAP_ATTR = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>';
  let leafletReady = null;
  let inlineMap = null;          // 提案リストの中の地図
  let fullMap = null;            // 全画面の地図（開いているときだけ）
  const mapSets = new Set();     // 開いている地図（選んだ店を、どの地図にも出すため）

  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (!leafletReady) {
      leafletReady = new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = '/vendor/leaflet/leaflet.js';
        s.onload = () => (window.L ? res(window.L) : rej(new Error('地図を読み込めませんでした')));
        s.onerror = () => rej(new Error('地図を読み込めませんでした。時間をおいてもう一度お試しください'));
        document.head.appendChild(s);
      });
    }
    return leafletReady;
  }
  // 地図の見た目（Leaflet の css）は、この画面（シャドウ）の中だけに入れる（完了報告の画面には効かせない）
  function ensureLeafletCss() {
    if (root.querySelector('link[data-leaflet]')) return;
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = '/vendor/leaflet/leaflet.css';
    l.dataset.leaflet = '1';
    root.appendChild(l);
  }

  function selText(list) {
    const s = list.find((x) => x.id === state.mapSel);
    return s ? `${esc(s.name)}　<small>${fmtDist(s.distance)}</small>` : '店のピンを押すと、ここに店名が出ます';
  }

  function mapPanelHTML(list) {
    if (!list.length) return `<div class="empty"><p>条件に合う店がありませんでした。</p></div>`;
    const routeHint = state.pSort === 'route'
      ? `ルートの合計は約${fmtDist(routeTotal(list))}です（出発点から、番号の順に回ります）。`
      : `並び順は「${SORT_LABEL[state.pSort]}」です。番号の順に回ると効率的です。`;
    return `<div class="map-card">
      <div class="map-box" id="mapBox"><p class="hint">地図を読み込んでいます…</p></div>
      <div class="map-tools"><button class="pill-btn" data-act="map-full">${ic('ext')}全画面で見る</button></div>
      <p class="map-sel" id="mapSel">${selText(list)}</p>
      <p class="hint">${routeHint}</p>
      <ol class="map-order">${list.map((s, i) => `<li class="${state.mapSel === s.id ? 'on' : ''}" data-act="map-pick" data-id="${esc(s.id)}"><span class="pin-no${pinClass(i)}">${pinLabel(i)}</span><span class="map-name">${esc(s.name)}</span><small>${state.pSort === 'route' ? '前から ' : ''}${legText(s)}</small></li>`).join('')}</ol>
    </div>`;
  }

  function pinIcon(L, label, id) {
    return L.divIcon({
      className: 'lp-wrap',
      html: `<span class="lp-pin${label.length > 1 ? ' two' : ''}${state.mapSel === id ? ' on' : ''}">${label}</span>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });
  }

  // 地図を作る：店の番号ピン・自分の位置（取得済みのときだけ）。全部が入るように広さを合わせる。
  // ルート順のときは、出発点から①②…へ線で結ぶ
  function buildMap(el, list) {
    const L = window.L;
    const baseClass = el.getAttribute("class") || "";   // Leaflet を付ける前の印（外すときに戻す）
    const map = L.map(el, { zoomControl: true, attributionControl: false, minZoom: 3, maxZoom: 19 });
    // 帰属表示は「© OpenStreetMap contributors」だけ残す（Leaflet の名前は外して、小さく）
    L.control.attribution({ prefix: false }).addTo(map);
    L.tileLayer(MAP_TILE, { maxZoom: 19, attribution: MAP_ATTR }).addTo(map);
    const markers = new Map();
    const pts = [];
    list.forEach((s, i) => {
      if (!hasPos(s)) return;
      const m = L.marker([s.lat, s.lng], { icon: pinIcon(L, pinLabel(i), s.id), keyboard: false, title: s.name }).addTo(map);
      m.on('click', () => selectShop(s.id, false));
      markers.set(s.id, m);
      pts.push([s.lat, s.lng]);
    });
    if (state.pSort === 'route') {
      const from = routeStart(list);
      const line = from ? [[from.lat, from.lng]] : [];
      list.forEach((s) => { if (hasPos(s)) line.push([s.lat, s.lng]); });
      if (line.length > 1) L.polyline(line, { color: '#7DD3FF', weight: 3, opacity: .85, dashArray: '6 6', interactive: false }).addTo(map);
    }
    if (state.area.lat != null && state.area.lng != null) {
      L.marker([state.area.lat, state.area.lng], {
        icon: L.divIcon({ className: 'lp-wrap', html: '<span class="lp-me" title="いまの位置"></span>', iconSize: [20, 20], iconAnchor: [10, 10] }),
        interactive: false,
        keyboard: false,
      }).addTo(map);
      pts.push([state.area.lat, state.area.lng]);
    }
    if (pts.length > 1) map.fitBounds(pts, { padding: [28, 28], maxZoom: 17 });
    else if (pts.length === 1) map.setView(pts[0], 16);
    else map.setView([35.68, 139.76], 12);
    const entry = { map, markers, el, baseClass };
    mapSets.add(entry);
    return entry;
  }

  // 地図を外す。Leaflet は要素の中身と印（leaflet-container）を残すことがあるので、元の要素に戻す（二重に数えられないように）
  function dropMap(entry) {
    if (!entry) return;
    mapSets.delete(entry);
    entry.map.remove();
    entry.el.setAttribute("class", entry.baseClass);
    entry.el.innerHTML = "";
    if (inlineMap === entry) inlineMap = null;
  }

  function dropInline() { if (inlineMap) dropMap(inlineMap); }

  // 提案リストの中の地図を出す。描き直しが重なったら、いちばん新しい一回だけ残す（同じ要素に二重に作らない）
  let mapGen = 0;
  async function mountMap(list) {
    const gen = ++mapGen;
    dropInline();
    const el = $('#mapBox');
    if (!el) return;
    ensureLeafletCss();
    try { await loadLeaflet(); } catch (e) { if (gen === mapGen && $('#mapBox')) $('#mapBox').innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
    if (gen !== mapGen) return;            // 待っている間に、もっと新しい描き直しが始まった
    if (fullMap || fullOpening) return;    // 全画面を開いている間は、提案の地図を出さない（二重になるため）
    if (state.pView !== 'map') return;
    dropInline();
    let box = $('#mapBox');
    if (!box) return;
    if (box._leaflet_id) { const fresh = box.cloneNode(false); box.replaceWith(fresh); box = fresh; } // Leaflet が使い終えていない要素は作り直す
    try { inlineMap = buildMap(box, list); } catch (e) { box.innerHTML = '<p class="hint">地図を出せませんでした。もう一度お試しください</p>'; return; }
    selectShop(state.mapSel, false);
  }

  // 店を選ぶ：ピン・一覧・下の店名を、同じにそろえる（pan=true なら、地図もその店へ動かす）
  function selectShop(id, pan) {
    state.mapSel = id || null;
    mapSets.forEach((entry) => {
      entry.markers.forEach((m, mid) => {
        const el = m.getElement && m.getElement();
        const pin = el && el.querySelector('.lp-pin');
        if (pin) pin.classList.toggle('on', mid === state.mapSel);
      });
      if (pan && state.mapSel) {
        const m = entry.markers.get(state.mapSel);
        if (m) entry.map.panTo(m.getLatLng());
      }
    });
    root.querySelectorAll('.map-order li').forEach((li) => li.classList.toggle('on', li.dataset.id === state.mapSel));
    const sel = root.querySelector('#mapSel');
    if (sel) {
      const li = state.mapSel ? root.querySelector(`.map-order li[data-id="${CSS.escape(state.mapSel)}"]`) : null;
      sel.textContent = li ? `${li.querySelector('.map-name').textContent}　${li.querySelector('small').textContent}` : '店のピンを押すと、ここに店名が出ます';
    }
    renderFullBar();
  }

  // 全画面の地図（指で動かして、拡大縮小。下の一覧と同じ番号・同じ店）
  // 開くときは、提案の地図を外す（二重に出ないように）。閉じたら、提案の地図をまた出す
  let fullOpening = false;
  function openFullMap() {
    if (fullMap || fullOpening) return;     // 連打しても、一度だけ開く
    const list = visibleList();
    if (!list.length) return;
    fullOpening = true;                     // 読み込みを待つ間も、二回目は弾く
    dropInline();
    ensureLeafletCss();
    loadLeaflet().then(() => {
      if (fullMap) return;
      dropInline();
      const wrap = document.createElement('div');
      wrap.className = 'mapfull';
      wrap.setAttribute('role', 'dialog');
      wrap.setAttribute('aria-modal', 'true');
      wrap.setAttribute('aria-label', '地図（全画面）');
      wrap.innerHTML = `<div class="mapfull-map" id="mapFullBox"></div>
        <div class="mapfull-top"><span class="mapfull-title">店の位置</span><button type="button" class="mapfull-x" aria-label="閉じる">${ic('x')}</button></div>
        <p class="mapfull-hint">ピンを押すと、その店の情報が下に出ます</p>
        <div class="mapfull-bar" id="mapFullBar" hidden></div>`;
      root.appendChild(wrap);
      const entry = buildMap(wrap.querySelector('#mapFullBox'), list);
      fullMap = { wrap, entry, list };
      root.host.classList.add('mapfull-open');
      wrap.querySelector('.mapfull-x').addEventListener('click', closeFullMap);
      wrap.querySelector('#mapFullBar').addEventListener('click', (e) => {
        if (e.target.closest('[data-fb="detail"]') && state.mapSel) openShopSheet(state.mapSel);
      });
      document.addEventListener('keydown', fullKey);
      setTimeout(() => { if (fullMap && fullMap.entry === entry) entry.map.invalidateSize(); }, 60);   // 開いた直後の大きさを合わせる
      selectShop(state.mapSel, false);
    }).catch((e) => toast(e.message)).finally(() => { fullOpening = false; });
  }
  function fullKey(e) { if (e.key === 'Escape') closeFullMap(); }
  function closeFullMap() {
    if (!fullMap) return;
    dropMap(fullMap.entry);
    fullMap.wrap.remove();
    document.removeEventListener('keydown', fullKey);
    root.host.classList.remove('mapfull-open');
    fullMap = null;
    if (!$('#sheet').hidden) closeSheet();
    if (state.pView === 'map' && $('#mapBox')) mountMap(visibleList());   // 提案の地図を、もう一度出す
  }

  // 全画面の下のバー：選んだ店の番号・店名・業種・住所・距離・当日の営業時間（定休日・不明も分かるように）
  function hoursLine(s) {
    if (!hasHoursData(s)) return has(s.hoursRaw) ? `営業時間（原文）：${esc(s.hoursRaw)}` : HOURS_UNCONFIRMED;
    const t = (s.hours || {})[weekKey(state.date)];
    return t ? `${fmtDate(state.date)}　${esc(t)}` : `${fmtDate(state.date)}は定休日`;
  }
  function renderFullBar() {
    if (!fullMap) return;
    const bar = fullMap.wrap.querySelector('#mapFullBar');
    const idx = fullMap.list.findIndex((x) => x.id === state.mapSel);
    fullMap.wrap.classList.toggle('has-sel', idx >= 0);
    if (idx < 0) { bar.hidden = true; bar.innerHTML = ''; return; }
    const s = fullMap.list[idx];
    bar.hidden = false;
    bar.innerHTML = `<div class="fb-top"><span class="pin-no${pinClass(idx)}">${pinLabel(idx)}</span><span class="fb-name">${esc(s.name)}</span><span class="fb-dist">${state.pSort === 'route' ? '前から ' : ''}${legText(s)}</span></div>
      <div class="fb-row"><span class="tag">${esc(s.industry) || '業種は不明'}</span><span class="fb-addr">${esc(addrText(s))}</span></div>
      <p class="fb-hours">${hoursLine(s)}</p>
      <button type="button" class="btn small" data-fb="detail">詳しく見る</button>`;
  }

  // 店の詳細（既存の openSheet を使う）：電話・サイト・Instagram・訪問の状態・訪問予定に追加・Map URLコピー・訪問NG
  function openShopSheet(id) {
    const s = visibleList().find((x) => x.id === id) || findShop(id);   // 一覧の中の店（ルート順の区間距離も入っている）
    if (!s) return;
    const links = [
      has(s.phone) ? `<a class="pill-btn" href="tel:${esc(s.phone)}">電話 ${esc(s.phone)}</a>` : '',
      has(s.website) && /^https?:\/\//.test(s.website) ? `<a class="pill-btn" href="${esc(s.website)}" target="_blank" rel="noopener">サイトを見る</a>` : '',
      has(s.insta) ? `<a class="pill-btn" href="https://www.instagram.com/${esc(s.insta)}" target="_blank" rel="noopener">${ic('insta')}@${esc(s.insta)}</a>` : '',
    ].filter(Boolean).join('');
    const status = s.visited ? '訪問済みの店です' : inVisit(id) ? '訪問予定に入っています' : inLater(id) ? '後で訪問に入っています' : '';
    openSheet(s.name, `
      <p class="sub">${esc(s.industry) || '業種は不明'}　${esc(addrText(s))}</p>
      <p class="sub">${state.pSort === 'route' ? '前から ' : ''}${legText(s)}　${hoursLine(s)}</p>
      ${status ? `<div class="banner">${ic('info')}${status}</div>` : ''}
      ${links ? `<div class="meta-row">${links}</div>` : ''}
      <div class="actions">
        <button class="btn" data-act="add" data-id="${esc(id)}" ${inVisit(id) ? 'disabled' : ''}>${ic('plus')}${inVisit(id) ? '追加済み' : '訪問予定に追加'}</button>
        <button class="btn" data-act="copy-map" data-id="${esc(id)}">${ic('copy')}Map URLコピー</button>
        <button class="btn text" data-act="block" data-id="${esc(id)}">${ic('block')}訪問NG</button>
      </div>`);
  }

  // ---------- 固定ヘッダーのメニュー ----------
  // メニューは完了報告アプリの三本線メニュー（右上）に出す。その中の「訪問NG一覧」は
  // 下の mlActions から呼ばれる。ここでは何もしない（旧・この画面の中のメニューは使わない）
  function closeMenu() {}

  // 下のタブの出し入れ（ゆっくり隠れる・少し上に動かすと出る）は、完了報告アプリ側（app.js）が両方のモードで行う

  // ---------- 操作の登録（クリックの委任） ----------
  const ACT = {
    login: () => login(),
    logout: () => logout(),
    'area-mode': (el) => {
      const v = el.dataset.v;
      if (v === 'map') { state.area.prevMode = state.area.mode === 'map' ? (state.area.prevMode || 'address') : state.area.mode; state.area.mode = 'map'; renderArea(); openDrawMap(); return; }
      state.area.mode = v; renderArea();
    },
    gps: () => locate(() => renderArea()),
    radius: (el) => { state.radius = el.dataset.v; renderRadius(); },
    'search-date': (el) => { state.date = el.dataset.date; CAL_OPEN.search = false; renderDate(); }, // 選んだら閉じる
    'cal-toggle': (el) => {
      const kind = el.dataset.kind;
      CAL_OPEN[kind] = !CAL_OPEN[kind];
      if (kind === 'search') renderDate(); else renderDateSheet();
    },
    'cal-nav': (el) => {
      const kind = el.dataset.kind;
      CAL[kind] = shiftMonth(CAL[kind], Number(el.dataset.d));
      if (kind === 'search') renderDate(); else renderDateSheet();
    },
    'menu-close': () => closeMenu(),
    'go-dc': () => { if (window.dcSwitchApp) window.dcSwitchApp('dc'); }, // 完了報告の画面に戻る（同じ画面の中で切り替える）
    'menu-block': () => { closeMenu(); openBlockList(); },
    'login-from-sheet': () => { closeSheet(); login(); },
    'menu-logout': () => { closeMenu(); logout(); },
    'menu-login': () => { closeMenu(); login(); },
    // 「地図で見る」はルート順、「一覧で見る」はおすすめ順が初めの並び（並べ替えのボタンで変えられる）
    'p-view': (el) => { state.pView = el.dataset.v; state.pSort = state.pView === 'map' ? 'route' : 'rec'; saveUiSoon(); renderProposal(); },
    'map-full': () => openFullMap(),
    'map-draw': () => openDrawMap(),
    'map-pick': (el) => selectShop(el.dataset.id, true),
    'more-results': () => loadMore(),
    'block-list': openBlockList,
    'run-search': runSearch,
    'go-search': () => go('search'),
    'go-list': () => go('list'),
    'p-sort': (el) => { state.pSort = el.dataset.v; renderProposal(); },
    // 大タブ（ジャンル）：開く・閉じる。飲食店は「飲食店だけ」の検索区分にもなる（3択の飲食店を兼ねる）。ほかの大タブは検索の区分を変えない
    'gt-genre': (el) => {
      const n = el.dataset.name;
      if (genreOpen === n) { genreOpen = null; if (!state.pIndustries.size) state.category = 'all'; }   // 閉じる（選びがなければ、区分は「全て」に戻す）
      else { genreOpen = n; state.category = n === GENRE_GROUPS[0].name ? 'food' : 'other'; }   // 開くと、その区分（飲食店の子は飲食店、ほかは飲食店以外）
      renderInd();
    },
    'gt-kid': (el) => { const n = el.dataset.name; state.pIndustries.has(n) ? state.pIndustries.delete(n) : state.pIndustries.add(n); renderInd(); },
    // 業種の見出しの「全てを選択」：すべての大ジャンルの子ジャンルを全部選ぶ（もう一度で全部外す）
    'gt-select-all': () => {
      const every = GENRE_GROUPS.flatMap((g) => g.items);
      const allOn = every.every((i) => state.pIndustries.has(i));
      state.pIndustries = allOn ? new Set() : new Set(every);
      state.category = 'all';   // 全部（全て）を選んだ・外した＝区分は「全て」
      renderInd();
    },
    'gt-all-kids': () => {
      const open = GENRE_GROUPS.find((g) => g.name === genreOpen);
      if (!open) return;
      const allOn = open.items.every((i) => state.pIndustries.has(i));
      open.items.forEach((i) => (allOn ? state.pIndustries.delete(i) : state.pIndustries.add(i)));
      renderInd();
    },
    'open-only': () => { state.openOnly = !state.openOnly; renderProposal(); },
    'p-expand': (el) => {
      const id = el.dataset.id, k = el.dataset.k;
      const key = id + ':' + k;
      if (k === 'overall') {
        state.expanded.has(key) ? state.expanded.delete(key) : state.expanded.add(key);
      } else {
        // 内訳は1つだけ開く：別の項目を押したら、今開いている方は閉じる
        const wasOpen = state.expanded.has(key);
        KEYS.forEach((x) => state.expanded.delete(id + ':' + x));
        if (!wasOpen) state.expanded.add(key);
      }
      renderProposal();
    },
    add: (el) => addVisit(el.dataset.id),
    'copy-map': (el) => { const s = findShop(el.dataset.id); if (s) copyText(mapUrl(s), 'Map URLをコピーしました'); },
    block: (el) => openBlockSheet(el.dataset.id),
    'block-reason': (el) => doBlock(el.dataset.id, el.dataset.r),
    unblock: (el) => unblock(el.dataset.id),
    'later-move': (el) => moveList(el.dataset.id, 'visit', 'later'),
    'back-visit': (el) => moveList(el.dataset.id, 'later', 'visit'),
    remove: (el) => removeFrom(el.dataset.id, el.dataset.src),
    'copy-all': (el) => copyAll(el.dataset.src),
    'sort-dist': sortByDistance,
    'pick-date': (el) => openDatePick(el.dataset.id, el.dataset.kind),
    dpick: (el) => { if (dateCb) dateCb(el.dataset.date); closeSheet(); },
    'dpick-none': (el) => { setVisitDate(el.dataset.id, null, el.dataset.kind); closeSheet(); },
  };

  // クリックは、この画面（shadow root）の中だけで受ける。下のタブ（data-nav）も、ここで画面を切り替える
  root.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-nav]');
    if (nav) { e.preventDefault(); go(nav.dataset.nav); return; }
    if (e.target.closest('[data-close]')) { closeSheet(); return; }
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const fn = ACT[el.dataset.act];
    if (fn) fn(el);
  });

  root.addEventListener('input', (e) => {
    if (e.target.id === 'addr') state.area.address = e.target.value;
  });

  // ---------- 起動 ----------
  // 完了報告アプリの訪問リストが変わったら、この画面も読み直す（同じデータを見る）
  function visitsChanged() {
    syncVisits();
    // 訪問NGは訪問リストと同じデータ。本体側で入れた・戻したNGも、ここに反映する
    if (state.user) D.getBlocks().then((b) => { state.blocks = b; renderAll(); }).catch(() => {});
    renderAll();
  }
  async function init() {
    renderNav();
    const note = $('#demoNote');
    if (note) note.hidden = !D.isSample;
    const restored = restoreUi();
    // 再読み込みしても、保存した現在地の位置と住所が戻る（住所が取れていなかったときは、もう一度取る）
    if (state.area.lat != null) {
      state.userPos = { lat: state.area.lat, lng: state.area.lng };
      if (state.area.place == null) setTimeout(resolvePlace, 0);
    }
    syncVisits();
    renderAll();
    showScreen();
    // 操作のたびに、条件・候補・表示の状態を端末に保存する（再読み込みしても戻る）
    ['input', 'change', 'click'].forEach((ev) => root.addEventListener(ev, saveUiSoon));
    // 業種の一覧を開いた・閉じたときも覚える（toggle は泡立たないので、捕まえる段階で受ける）
    root.addEventListener('toggle', (e) => {
      if (e.target && e.target.id === 'pIndFold') { state.pIndOpen = e.target.open; saveUiSoon(); }
    }, true);
    if (restored === 'stale') toast('前の日の提案は消しました。もう一度検索してください');
    D.onVisitsChange(visitsChanged);
    D.onAuthChange(() => refreshUser());
    // 完了報告アプリの三本線メニューから呼ぶ（訪問NG一覧）
    window.mlActions = {
      blockList: () => openBlockList(),
      // 完了報告アプリの上のバーから、提案リストの並び順を変える
      sort: (v) => { if (Object.prototype.hasOwnProperty.call(SORTERS, v)) { state.pSort = v; saveUiSoon(); renderProposal(); } },
      go: (name) => go(name), // 下のタブ（完了報告アプリの棒）から画面を切り替える
    };
    await refreshUser(); // 画面は先に出し、ログイン状態は後から反映する
  }
  init();
})();
