/*
 * maplist-app：データの受け口（VLA_DATA）
 *
 * 画面（app.js）はこの VLA_DATA の関数だけを呼ぶ。
 *  - 店舗検索：サーバー（/api/ml-search）が OpenStreetMap の店データを返す（評価・口コミ・価格帯は無い）。住所の座標変換は /api/ml-geocode。
 *    APIキーはサーバーの環境変数 GOOGLE_MAPS_API_KEY にあり、ブラウザには出ない。
 *  - 訪問NG：完了報告アプリと同じ Firebase（dc-report-8e1d1）の vla_blocks に保存する。
 *  - ログインは完了報告アプリと同じ Googleログイン。許可は settings/members（メンバーだけ）。
 */
(function () {
  'use strict';

  // 業種：大タブ8つ（飲食店・美容・理容・整体・整骨院・アパレル・住まい・建築・教室・スクール・小売・販売店・その他）と、その子ジャンル。
  // 検索画面と提案リストの両方が、この並びと名前を使う（ここが正）。子ジャンルは検索（サーバー）の業種の名前と同じ
  const GROUPS = [
    { name: '飲食店', items: ['寿司・割烹', '焼き鳥・やきとん', 'ラーメン・中華そば', '居酒屋・大衆酒場', 'カフェ・喫茶', '焼肉・ホルモン', 'そば・うどん', 'パン・洋菓子・和菓子', 'イタリアン・フレンチ・ビストロ', '中華・餃子', '定食・食堂・とんかつ・洋食', 'バー・スナック'] },
    { name: '美容・理容', items: ['美容室（ヘア）', 'ネイル・まつげ', 'エステ・脱毛', '理容室・バーバー'] },
    { name: '整体・整骨院', items: ['整体・カイロ', '鍼灸', 'リラクゼーション', '整骨院・接骨院'] },
    { name: 'アパレル', items: ['セレクト・婦人服', '古着', '呉服・着物', '靴・バッグ・小物'] },
    { name: '住まい・建築', items: ['賃貸仲介', '売買・買取', '工務店・注文住宅・リフォーム', '外壁・屋根塗装', '水道・電気・設備', '外構・造園', '土木・解体'] },
    { name: '教室・スクール', items: ['学習塾（個別指導・小中高）', 'スクール（語学・教習・専門）'] },
    { name: '小売・販売店', items: ['雑貨・文具・書店', '酒屋・食料品・青果', '花屋・園芸・ペット', '家電・日用品・ホームセンター'] },
    { name: 'その他', items: ['汎用（例：クリーニング）'] },
  ];
  const ALL_ITEMS = GROUPS.flatMap((g) => g.items);

  const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';
  const BLOCKS = 'vla_blocks';
  const LOCAL_BLOCKS = 'vla:blocks'; // 以前の端末内データ（一度だけ取り込む）

  function haversine(a, b) {
    const R = 6371000, rad = (x) => (x * Math.PI) / 180;
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  // ---------- Firebase（完了報告アプリと同じプロジェクト・Googleログイン） ----------
  // 完了報告アプリの画面と同じ Firebase（同じログイン・同じ Firestore）を使う。二重に初期化しない
  let fbPromise = null;
  function firebase() {
    if (!fbPromise) {
      fbPromise = (async () => {
        const { firebaseConfig } = await import('../firebase-config.js');
        const [appM, authM, fsM] = await Promise.all([
          import(FB + 'firebase-app.js'), import(FB + 'firebase-auth.js'), import(FB + 'firebase-firestore.js'),
        ]);
        const app = appM.getApps().length ? appM.getApp() : appM.initializeApp(firebaseConfig);
        return { authM, fsM, auth: authM.getAuth(app), db: fsM.getFirestore(app) };
      })();
    }
    return fbPromise;
  }

  // ログインの状態が決まるまで待ってから、今の利用者を返す（ログインしていなければ null）
  async function currentUser() {
    const f = await firebase();
    if (f.auth.currentUser) return f.auth.currentUser;
    return new Promise((resolve) => {
      const off = f.authM.onAuthStateChanged(f.auth, (u) => { off(); resolve(u); });
    });
  }

  async function signIn() {
    const f = await firebase();
    const provider = new f.authM.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await f.authM.signInWithPopup(f.auth, provider);
    } catch (e) {
      if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment')) {
        await f.authM.signInWithRedirect(f.auth, provider);
        return null;
      }
      throw e;
    }
    return f.auth.currentUser;
  }

  async function signOut() {
    const f = await firebase();
    await f.authM.signOut(f.auth);
  }

  // サーバーへの通信（ログイン不要。サーバー側でIPごとの回数制限をかけている）
  // ログインしていれば、トークンを付ける（付けなくても検索できる）
  async function api(path, body) {
    const u = await currentUser();
    const headers = { 'Content-Type': 'application/json' };
    if (u) headers.Authorization = 'Bearer ' + (await u.getIdToken());
    let res;
    try {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), 80000) : null;   // 返事が来ないまま待ち続けない（検索はサーバーの予備経路を含めても1分ほど）
      try {
        res = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body), ...(ctl ? { signal: ctl.signal } : {}) });
      } finally { if (timer) clearTimeout(timer); }
    } catch (e) {
      throw new Error(e && e.name === 'AbortError' ? '検索に時間がかかりすぎています。少し待ってからもう一度お試しください' : '通信できませんでした。電波の良いところでもう一度お試しください');
    }
    let j = {};
    try { j = await res.json(); } catch (e) { /* 空の応答 */ }
    if (!res.ok || !j.ok) throw new Error(j.error || '取得に失敗しました。時間をおいてもう一度お試しください');
    return j;
  }

  // ---------- 訪問NG（vla_blocks） ----------
  // ログイン中：Firestore（vla_blocks）。未ログイン：この端末の中だけに保存する
  const blockOf = (d) => ({ id: d.id, name: d.name || '', reason: d.reason || '', at: d.at || 0 });
  // Firestore の書類の名前には「/」を使えない。店の id（例：osm:node/123）は「/」を含むので、書類の名前は符号化して作る。
  // 本当の id は書類の名前（符号化されたもの）から戻す。書類の中に shopId 欄は作らない：
  // 本番の firestore.rules（vla_blocks）は、書ける欄を name・reason・at・createdBy・createdByName だけに決めている
  const blockDocId = (id) => encodeURIComponent(String(id));
  const blockIdOf = (snapDoc) => {
    try { return decodeURIComponent(snapDoc.id); } catch (e) { return String(snapDoc.id); }
  };

  function localBlocks() {
    try { const v = JSON.parse(localStorage.getItem(LOCAL_BLOCKS) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  }
  function saveLocalBlocks(list) {
    try { localStorage.setItem(LOCAL_BLOCKS, JSON.stringify(list)); } catch (e) { /* 保存できない端末では無視 */ }
    return list;
  }

  // 以前の端末内データを一度だけ Firestore に移す
  async function migrateLocal(f, u) {
    let list = [];
    try { list = JSON.parse(localStorage.getItem(LOCAL_BLOCKS) || '[]'); } catch (e) { return; }
    if (!Array.isArray(list) || !list.length) return;
    let failed = 0;
    for (const b of list) {
      try {
        await f.fsM.setDoc(f.fsM.doc(f.db, BLOCKS, blockDocId(b.id)), {
          name: b.name || '', reason: b.reason || '', at: b.at || Date.now(),
          createdBy: u.uid, createdByName: u.displayName || '',
        });
      } catch (e) { failed++; } // 1件の失敗で全体を止めない（失敗した分は端末の中に残す）
    }
    if (!failed) { try { localStorage.removeItem(LOCAL_BLOCKS); } catch (e) { /* 無視 */ } }
  }

  const migratedNg = new Set();   // 訪問NGリストへ移す操作を、同じ画面の間は1店1回だけにする
  async function listBlocks() {
    const f = await firebase();
    const u = await currentUser();
    if (!u) return localBlocks(); // 未ログインは、この端末の中の一覧
    await migrateLocal(f, u);
    const snap = await f.fsM.getDocs(f.fsM.collection(f.db, BLOCKS));
    return snap.docs.map((d) => blockOf({ ...d.data(), id: blockIdOf(d) }));
  }

  // ---------- 1件ずつ確認してから出す（ウェブサイトの有無・正しい住所・業種・営業時間） ----------
  // 確認は GitHub Actions が Google マップの店ページを読んで行い、結果は KV に残る。ここは結果を受け取るだけ。
  //  ・確認済みでサイトが無い店 → onShop(店, true)（住所・ピン・業種・営業時間は確認結果で置き換えた店）
  //  ・サイトがある店 → 出さない（onOwn）
  //  ・確認がまだの店 → 待ちすぎない（WAIT_S 秒）。過ぎたら onShop(店, false) で「未確認」として後ろに出す（検索がいつまでも空にならない）。そのあと結果が来たら更新する
  const WAIT_S = 8, LATE_S = 360;
  const pollMs = (t0) => (Date.now() - t0 < 40000 ? 3000 : 10000);
  // Google の地図検索は、店名だけだと場所が決まらず何も返らない。住所が無い店は、検索した場所の市区町村（area）を付けて調べる
  const siteShops = (list, area) => list.slice(0, 20).map((s) => ({ id: String(s.id), name: s.name, address: s.address || area || '', lat: s.lat, lng: s.lng }));
  const groupOfItem = (item) => { const g = GROUPS.find((x) => x.items.includes(item)); return g ? g.name : ''; };
  function mergeVerified(shop, p, center) {
    const m = { ...shop };
    if (p) {
      if (p.a) m.address = p.a;                                         // 確認で分かった正しい住所（番地まで）
      if (Number.isFinite(p.la) && Number.isFinite(p.ln)) { m.lat = p.la; m.lng = p.ln; m.distance = haversine(center, m); }   // ピンも確認した位置で
      if (p.h) { m.hours = p.h; m.hasHours = true; }                    // 営業時間
      if (p.c && p.c !== 'その他') {                                      // 業種（8分類）を確認結果に合わせる。小分類が別の大分類なら、Googleのカテゴリ名にする
        if (groupOfItem(m.industry) !== p.c) { m.industry = p.d || p.c; }
        m.group = p.c === '飲食店' ? 'food' : 'other';
      }
    }
    return m;
  }
  // list を確認する。最初の問い合わせ（確認済みの店の分）が済んだら返る。残りは裏で見回り、hooks に知らせる
  async function verifyShops(list, center, hooks) {
    const total = list.length;
    let done = 0;
    const byId = new Map(list.map((s) => [String(s.id), s]));
    let pending = list.slice();
    const t0 = Date.now();
    let gaveUp = false;
    const settle = (res) => {
      for (const s of pending.slice()) {
        const r = res[String(s.id)];
        if (!r) continue;
        pending = pending.filter((x) => x !== s);
        if (!gaveUp) done++;
        if (r.s === 'own') hooks.onOwn && hooks.onOwn(s.id);
        else hooks.onShop(mergeVerified(s, r.p, center), true);
      }
      hooks.onProgress && hooks.onProgress(done, total);
    };
    const giveUp = () => {
      gaveUp = true;
      for (const s of pending) hooks.onShop(s, false);    // 未確認として出す（後ろに並ぶ）
      done = total;
      hooks.onProgress && hooks.onProgress(done, total);
      hooks.onSettled && hooks.onSettled();
    };
    let first;
    try { first = await Promise.race([api('/api/ml-site-check', { shops: siteShops(list, hooks.area) }), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 6000))]); } catch (e) { giveUp(); return; }
    settle(first.results || {});
    if (!pending.length) { hooks.onSettled && hooks.onSettled(); return; }
    const loop = async () => {
      while (pending.length && Date.now() - t0 < LATE_S * 1000) {
        await new Promise((r) => setTimeout(r, pollMs(t0)));
        if (hooks.cancelled && hooks.cancelled()) return;
        try { const j = await api('/api/ml-site-check', { shops: siteShops(pending, hooks.area), poll: true }); settle(j.results || {}); } catch (e) { /* 次の見回りでもう一度 */ }
        if (!gaveUp && Date.now() - t0 >= WAIT_S * 1000 && pending.length) giveUp();
      }
    };
    loop();
  }

  // ---------- 公開する関数 ----------
  window.VLA_DATA = {
    GROUPS,
    verifyShops,
    isSample: false, // 本番のデータ（OpenStreetMap）

    // 店舗の候補を返す（近い順）。店の情報は name・lat/lng・address・industry・hours・phone/website/insta（ある場合だけ）
    //  center: {lat,lng}, radius: m, town: 町名まるごとか, viewport: 町名の範囲, industries: 業種名の配列（空＝全業種）
    // category: 'food'（飲食店）／'other'（飲食店以外）／'all'（両方）。page: 1から（1ページ20件）
    // 返す：{ shops（近い順）, hasMore（次のページがあるか） }
    async searchShops({ center, radius, town = false, viewport = null, category = 'all', page = 1 }) {
      const j = await api('/api/ml-search', { center, radius, town, viewport, category, page });
      const shops = (j.shops || [])
        .map((s) => ({ ...s, distance: haversine(center, s) }))
        .filter((s) => town || s.distance <= radius)  // 町名まるごとは範囲（矩形）で絞っている
        .filter((s) => !s.website && !s.brand && !(window.VLA_IS_CHAIN && window.VLA_IS_CHAIN(s.name)))   // 絶対条件（二重の確認）：サイトのある店・チェーン店は、画面に出さない（名前でも見る）
        .sort((a, b) => a.distance - b.distance);
      const kept = shops;
      return { shops: kept, hasMore: j.hasMore === true };
    },

    // 店ごとの確認結果（住所・営業時間・業種）を引く。{ results: { id: { s, p } }, pending: [id] }。未確認の店は裏で調べが始まる（poll=true は読むだけ）
    async siteLookup(shops, poll = false, area = '') {
      return api('/api/ml-site-check', { shops: shops.slice(0, 20).map((s) => ({ id: String(s.id), name: s.name, address: s.address || area || '', lat: s.lat, lng: s.lng })), poll });
    },

    // 座標 → 住所（都道府県＋市区町村＋町名。取れるなら町丁目まで）。無料の仕組み（OpenStreetMap／国土地理院）。取れなければ null
    async addressOf({ lat, lng }) {
      try {
        const r = await fetch('/api/maps-info?quick=1&url=' + encodeURIComponent(`https://www.google.com/maps?q=${lat},${lng}`));
        const j = await r.json();
        return j && j.ok && j.address ? j.address : null;
      } catch (e) { return null; }
    },

    // 住所・町名 → 座標（範囲も返す）。見つからなければ null
    async geocode(address) {
      const j = await api('/api/ml-geocode', { q: address });
      return { lat: j.lat, lng: j.lng, label: j.label, viewport: j.viewport || null };
    },

    // 現在地 → 付近の地名（「○○県○○市○○町」）。取れなければ例外（画面は元の文のまま）
    async placeName({ lat, lng }) {
      const j = await api('/api/ml-geocode', { reverse: { lat, lng } });
      return j.label || null;
    },

    // 訪問NG。ログイン中は、完了報告アプリの訪問NGリストと同じもの（visits の ml_ng の印）。未ログインは、この端末の中だけ。
    // 以前の訪問NG（vla_blocks）は、読み込むときに訪問NGリストへ移す（元のデータは残す。解除するときに一緒に外す）
    async getBlocks() {
      const u = await currentUser();
      const br = window.dcVisitBridge;
      if (!u || !br || !br.ngList) return listBlocks();
      let legacy = [];
      try { legacy = await listBlocks(); } catch (e) { legacy = []; }
      const ng = br.ngList();
      const have = new Set(ng.map((b) => String(b.id)));
      const ready = !!(br.ngReady && br.ngReady());
      for (const b of legacy) {
        if (have.has(String(b.id))) continue;
        if (ready && !migratedNg.has(String(b.id))) {
          migratedNg.add(String(b.id));
          try { await br.addNg({ id: b.id, name: b.name }, b.reason); } catch (e) { /* 移せなかった分は次の機会に（元のデータは残っている） */ }
        }
        ng.push(b);   // 訪問の読み込み前・移せなかった分も、見せるだけは見せる
        have.add(String(b.id));
      }
      return ng;
    },
    async addBlock(block) {
      const u = await currentUser();
      const br = window.dcVisitBridge;
      if (!u) {
        const list = localBlocks().filter((b) => String(b.id) !== String(block.id));
        list.push({ id: String(block.id), name: block.name || '', reason: block.reason || '', at: block.at || Date.now() });
        return saveLocalBlocks(list);
      }
      if (!br || !br.addNg) throw new Error('訪問リストを読み込み中です。少し待ってからもう一度お試しください');
      await br.addNg(block.shop || { id: block.id, name: block.name }, block.reason);
      const ng = br.ngList();
      const id = String(block.id);
      return ng.some((b) => String(b.id) === id) ? ng : ng.concat([{ id, name: block.name || '', reason: block.reason || '', at: block.at || Date.now() }]);   // 読み込みの反映前でも、登録した店を入れて返す
    },
    async removeBlock(id) {
      const f = await firebase();
      const u = await currentUser();
      if (!u) return saveLocalBlocks(localBlocks().filter((b) => String(b.id) !== String(id)));
      const br = window.dcVisitBridge;
      if (br && br.removeNg) await br.removeNg(id);
      try { await f.fsM.deleteDoc(f.fsM.doc(f.db, BLOCKS, blockDocId(id))); } catch (e) { /* 以前の登録が無い場合は無視（移し済み） */ }
      return br && br.ngList ? br.ngList().filter((b) => String(b.id) !== String(id)) : [];
    },

    // 提案の地図画像（PNG）。店の位置を番号つきのピンで並べたもの。APIキーはサーバーの中だけ
    // view を渡すと、その中心と拡大で取り直す（画像ビューアで拡大したとき）。省くと店の位置に合わせて自動
    async mapImage(points, view) {
      const u = await currentUser();
      const headers = { 'Content-Type': 'application/json' };
      if (u) headers.Authorization = 'Bearer ' + (await u.getIdToken());
      let res;
      try {
        res = await fetch('/api/ml-map', {
          method: 'POST',
          headers,
          body: JSON.stringify(view ? { points, center: view.center, zoom: view.zoom } : { points }),
        });
      } catch (e) {
        throw new Error('通信できませんでした。電波の良いところでもう一度お試しください');
      }
      if (!res.ok) {
        let j = {};
        try { j = await res.json(); } catch (e) { /* 空の応答 */ }
        throw new Error(j.error || '地図を取得できませんでした');
      }
      return res.blob();
    },

    // 訪問リスト：完了報告アプリの「訪問リスト（visits）」そのもの。別のデータは持たない。
    // 実体は完了報告アプリの画面の処理（app.js の window.dcVisitBridge）。ここは窓口だけ
    visits: {
      list: () => (window.dcVisitBridge ? window.dcVisitBridge.list() : []),
      // 後で訪問も visits の中（ml_later の印）。完了報告の画面には出ない
      laterList: () => (window.dcVisitBridge ? window.dcVisitBridge.laterList() : []),
      dupOf: (id) => (window.dcVisitBridge && window.dcVisitBridge.dupOf ? window.dcVisitBridge.dupOf(id) : []),
      add: (shop, visitDate) => window.dcVisitBridge.add(shop, visitDate),
      setLater: (id, on) => window.dcVisitBridge.setLater(id, on),
      setDate: (id, visitDate) => window.dcVisitBridge.setDate(id, visitDate),
      setAddress: (id, address) => window.dcVisitBridge.setAddress(id, address),
      setDetails: (id, d) => window.dcVisitBridge.setDetails(id, d),
      remove: (id) => window.dcVisitBridge.remove(id),
    },
    onVisitsChange: (cb) => window.addEventListener('dc-visits-changed', cb),
    onAuthChange: (cb) => window.addEventListener('dc-auth-changed', cb),

    // ログイン（画面のボタンから呼ぶ）
    signIn,
    signOut,
    currentUser: async () => (await currentUser()) || null,
  };
})();
