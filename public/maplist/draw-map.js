/* 「地図から探す」：全画面の地図に、指でなぞって円を描く（地図・円の描画だけ。検索はここではしない）
   Bとの受け渡し（検索側はこれだけ使う）：
     window.MLDrawMap.open({ center:{lat,lng}, onCircle:(c)=>{} })   c = { lat, lng, radiusM }
     window.MLDrawMap.circle      … いま描いてある円（なければ null）
     window.MLDrawMap.onCircle    … 「この範囲で探す」を押したとき呼ばれる関数（open の onCircle でも可）
     root.host に 'ml:circle'（円ができた／消えた：detail は c か null）と 'ml:circle-search'（探すを押した）を飛ばす
     window.MLDrawMap.close()     … 全画面の地図を閉じる */
(function () {
  'use strict';
  const root = window.__mlRoot;
  const MAP_TILE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const MAP_ATTR = '© OpenStreetMap contributors';
  const ICON = {
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    draw: '<path d="M4 20c3-1 5-3 7-6l5-8 3 3-8 5c-3 2-5 4-6 6z"/>',
    redo: '<path d="M4 12a8 8 0 1 0 3-6.2"/><path d="M4 4v4h4"/>',
    gps: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  };
  const ic = (n) => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;

  let leafletReady = null;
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
  function ensureCss() {
    if (root.querySelector('link[data-leaflet]')) return;
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = '/vendor/leaflet/leaflet.css'; l.dataset.leaflet = '1';
    root.appendChild(l);
  }

  // 軌跡（緯度経度の点の並び）から円を作る：中心＝点の平均、半径＝中心から各点までの距離の平均
  function circleFromTrace(map, pts) {
    if (pts.length < 8) return null;
    let la = 0, ln = 0;
    pts.forEach((p) => { la += p.lat; ln += p.lng; });
    const c = { lat: la / pts.length, lng: ln / pts.length };
    let sum = 0;
    pts.forEach((p) => { sum += map.distance([c.lat, c.lng], [p.lat, p.lng]); });
    const radiusM = Math.round(sum / pts.length);
    if (!(radiusM >= 30)) return null;    // 小さすぎる（ただのタップ）
    return { lat: c.lat, lng: c.lng, radiusM };
  }

  let cur = null;   // 開いている画面
  const API = { circle: null, onCircle: null, open, close };
  window.MLDrawMap = API;

  function emit(name, detail) { root.host.dispatchEvent(new CustomEvent(name, { detail })); }
  function setCircle(c) { API.circle = c; emit('ml:circle', c); }

  async function open(opts) {
    if (cur) return;
    opts = opts || {};
    if (typeof opts.onCircle === 'function') API.onCircle = opts.onCircle;
    cur = {};                                  // 読み込み中の連打を弾く
    ensureCss();
    try { await loadLeaflet(); } catch (e) { cur = null; alert(e.message); return; }
    const L = window.L;
    const wrap = document.createElement('div');
    wrap.className = 'drawmap';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-label', '地図から探す');
    wrap.innerHTML = `<div class="drawmap-map"></div>
      <div class="drawmap-catch" hidden></div>
      <div class="mapfull-top"><span class="mapfull-title">地図から探す</span><button type="button" class="mapfull-x" aria-label="閉じる">${ic('x')}</button></div>
      <form class="drawmap-find">
        <input type="search" class="drawmap-q" placeholder="住所・地名で探して移動" autocomplete="off" aria-label="住所・地名">
        <button type="submit" class="btn small">${ic('search')}移動</button>
        <button type="button" class="btn small" data-dm="here">${ic('gps')}現在地</button>
      </form>
      <p class="drawmap-hint"></p>
      <div class="drawmap-bar">
        <button type="button" class="btn" data-dm="draw">${ic('draw')}指でなぞる</button>
        <button type="button" class="btn" data-dm="redo" hidden>${ic('redo')}描き直す</button>
        <button type="button" class="btn primary" data-dm="go" hidden>${ic('search')}この範囲で探す</button>
      </div>`;
    root.appendChild(wrap);
    root.host.classList.add('mapfull-open');
    const map = L.map(wrap.querySelector('.drawmap-map'), { zoomControl: true, attributionControl: false, minZoom: 3, maxZoom: 19 });
    L.control.attribution({ prefix: false }).addTo(map);
    L.tileLayer(MAP_TILE, { maxZoom: 19, attribution: MAP_ATTR }).addTo(map);
    const cen = opts.center && opts.center.lat != null ? opts.center : (API.circle || { lat: 35.68, lng: 139.76 });
    map.setView([cen.lat, cen.lng], API.circle ? 15 : 14);
    const st = { wrap, map, drawing: false, trace: [], line: null, shape: null, pin: null };
    cur = st;
    const $ = (s) => wrap.querySelector(s);
    const catcher = $('.drawmap-catch');

    function showShape(c) {
      if (st.shape) { st.shape.remove(); st.shape = null; }
      if (!c) return;
      st.shape = L.circle([c.lat, c.lng], { radius: c.radiusM, color: '#7DD3FF', weight: 2, fillColor: '#7C5CFF', fillOpacity: .16, interactive: false }).addTo(map);
    }
    function refresh(msg) {
      const c = API.circle;
      $('[data-dm="draw"]').hidden = !!c || st.drawing;
      $('[data-dm="redo"]').hidden = !c && !st.drawing;
      $('[data-dm="go"]').hidden = !c || st.drawing;
      $('.drawmap-hint').textContent = msg || (st.drawing ? '地図の上を、指で円を描くようになぞってください'
        : c ? `半径およそ${c.radiusM >= 1000 ? (c.radiusM / 1000).toFixed(1) + 'km' : c.radiusM + 'm'}の範囲です`
        : '地図を動かしてから「指でなぞる」を押してください');
    }
    // 移動：その場所へ地図を動かす。pin=true なら、中心に目印を立てる（そのまわりに円を描きやすくする）。描いてある円は消す
    function moveTo(lat, lng, pin, zoom) {
      if (st.drawing) { endDraw(); }
      if (st.line) { st.line.remove(); st.line = null; }
      if (API.circle) { showShape(null); setCircle(null); }
      if (st.pin) { st.pin.remove(); st.pin = null; }
      map.setView([lat, lng], zoom || 16);
      if (pin) st.pin = L.marker([lat, lng], { icon: L.divIcon({ className: 'lp-wrap', html: '<span class="dm-pin"></span>', iconSize: [22, 22], iconAnchor: [11, 11] }), interactive: false, keyboard: false }).addTo(map);
    }
    function setMapInteraction(on) {
      ['dragging', 'touchZoom', 'scrollWheelZoom', 'doubleClickZoom', 'boxZoom', 'keyboard'].forEach((k) => { if (map[k]) map[k][on ? 'enable' : 'disable'](); });
    }
    function startDraw() {
      st.drawing = true; st.trace = [];
      if (st.line) { st.line.remove(); st.line = null; }
      setMapInteraction(false);            // なぞっている間は、地図のスクロール・ズームを止める
      catcher.hidden = false;              // 地図の上を覆う透明な層（touch-action:none）でなぞりを受ける
      refresh();
    }
    function endDraw() {                   // 描画モードを終えて、通常の操作に戻す
      st.drawing = false;
      catcher.hidden = true;
      setMapInteraction(true);
    }
    function clearAll() {
      endDraw();
      if (st.line) { st.line.remove(); st.line = null; }
      showShape(null);
      if (API.circle) setCircle(null);
    }
    const pt = (e) => {
      const r = catcher.getBoundingClientRect();
      return map.containerPointToLatLng([e.clientX - r.left, e.clientY - r.top]);
    };
    let pid = null;
    catcher.addEventListener('pointerdown', (e) => {
      if (!st.drawing || pid !== null) return;
      pid = e.pointerId;
      try { catcher.setPointerCapture(pid); } catch (_) { /* 無視 */ }
      st.trace = [pt(e)];
      e.preventDefault();
    });
    catcher.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pid) return;
      st.trace.push(pt(e));
      if (!st.line) st.line = L.polyline([], { color: '#7DD3FF', weight: 4, opacity: .95, interactive: false }).addTo(map);
      st.line.setLatLngs(st.trace);
      e.preventDefault();
    });
    const finish = (e) => {
      if (e.pointerId !== pid) return;
      pid = null;
      const c = circleFromTrace(map, st.trace);
      if (st.line) { st.line.remove(); st.line = null; }
      if (!c) { st.trace = []; refresh('円になりませんでした。もう少し大きく、ぐるっとなぞってください'); return; }
      endDraw();
      showShape(c);
      map.fitBounds(st.shape.getBounds(), { padding: [40, 40], animate: true });
      setCircle(c);
      refresh();
    };
    catcher.addEventListener('pointerup', finish);
    catcher.addEventListener('pointercancel', finish);

    const q = $('.drawmap-q');
    $('.drawmap-find').addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = q.value.trim();
      if (!text) return refresh('住所か地名を入力してください');
      if (typeof opts.geocode !== 'function') return refresh('住所の検索を使えません');
      refresh('探しています…');
      try {
        const r = await opts.geocode(text);
        if (cur !== st) return;
        if (!r || r.lat == null) return refresh('場所が見つかりませんでした');
        // 範囲（町名など）が分かるときは、その範囲が入る広さに。ピンは、そのだいたいの中心
        moveTo(r.lat, r.lng, true, 16);
        const v = r.viewport;
        if (v && v.south != null) map.fitBounds([[v.south, v.west], [v.north, v.east]], { maxZoom: 17 });
        refresh('ここを中心に、指でなぞって円を描けます');
      } catch (err) { if (cur === st) refresh(err && err.message ? err.message : '場所を探せませんでした'); }
    });
    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-dm]');
      if (!b) return;
      if (b.dataset.dm === 'here') {
        if (!navigator.geolocation) return refresh('この端末では現在地を使えません');
        refresh('現在地を取得しています…');
        navigator.geolocation.getCurrentPosition((p) => {
          if (cur !== st) return;
          moveTo(p.coords.latitude, p.coords.longitude, false, 16);
          st.me = st.me || L.marker([0, 0], { icon: L.divIcon({ className: 'lp-wrap', html: '<span class="lp-me" title="いまの位置"></span>', iconSize: [20, 20], iconAnchor: [10, 10] }), interactive: false, keyboard: false });
          st.me.setLatLng([p.coords.latitude, p.coords.longitude]).addTo(map);
          refresh('現在地へ移動しました。指でなぞって円を描けます');
        }, () => { if (cur === st) refresh('現在地を取得できませんでした'); }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
      }
      else if (b.dataset.dm === 'draw') startDraw();
      else if (b.dataset.dm === 'redo') { clearAll(); startDraw(); }          // 描き直し
      else if (b.dataset.dm === 'go' && API.circle) {
        emit('ml:circle-search', API.circle);
        if (typeof API.onCircle === 'function') API.onCircle(API.circle);
      }
    });
    $('.mapfull-x').addEventListener('click', close);
    st.key = (e) => { if (e.key === 'Escape') { if (st.drawing) { endDraw(); refresh(); } else close(); } };
    document.addEventListener('keydown', st.key);
    if (API.circle) showShape(API.circle);
    refresh();
    setTimeout(() => { if (cur === st) map.invalidateSize(); }, 60);
  }

  function close() {
    if (!cur || !cur.map) { cur = null; return; }
    document.removeEventListener('keydown', cur.key);
    cur.map.remove();
    cur.wrap.remove();
    root.host.classList.remove('mapfull-open');
    cur = null;
    emit('ml:close', API.circle);
  }
})();
