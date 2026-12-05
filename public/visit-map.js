// 予定の地図（「地図で見る」）
// 予定画面で選んでいる訪問（または報告がまだの訪問）を、番号つきのピンで地図に並べる。
// 地図は Leaflet＋OpenStreetMap（無料。Google の有料APIは使わない）。
// 並び替え：予定の順 ／ ルート順（移動が短くなる順。端末の中で計算）。
// 店の位置：Googleマップの長いリンク → そのまま座標を読む。短縮リンク → /api/maps-info?pos=1 で長いリンクにして読む。
//           登録された住所 → まずこの端末から国土地理院の住所検索で番地まで探す。番地まで分からなければ
//           /api/ml-geocode（国土地理院 → OpenStreetMap。どちらも無料）で番地・町名まで探す。
//           市町村までしか分からない店は、ピンを立てず「位置が不明」に出す（市の真ん中に重なって、番号が隠れるのを防ぐ）。
//           一度わかった位置は、この端末に覚えておく。
import { distM, pathLen, routeOrder, fmtDist, coordsFromMapsUrl, navUrl, oneFingerZoom } from "./visit-route.js";
import { geocodeJpAddress, withArea, sameMuni } from "./jp-geocode.js";
import { pinOfItems, pinFixedOfItems } from "./store-info.js";
import { pickPos } from "./pos-pick.js";

const TILE = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
const POS_KEY = "dc-visit-pos-v4"; // v1・v2 は町の真ん中や地図の中心の位置が混ざっているので使わない
const SORTS = [["route", "ルート順"], ["plan", "予定の順"], ["spec", "時間指定"]]; // 時間指定：時間指定のある店だけ、開始の早い順
// 業種で絞る：全て／飲食（業種が飲食店）／その他（飲食店以外。業種が未入力の店も含む）
const KINDS = [["all", "全て"], ["food", "飲食"], ["other", "その他"]];
// 時間指定の出し分け（時間指定のピンが多くて見づらいときに、時間指定なしだけ・時間指定だけを見る）
const SPECS = [["all", "ピン全て"], ["nospec", "時間指定なし"], ["spec", "時間指定のみ"]];
// 完了報告済みの訪問は、地図（一覧・番号・ピン・件数）に出さない
const active = (v, h) => !h.isDone(v);
// 非表示ピン：訪問に ml_hide の印を付けるだけ（表示だけの状態。開き直しても残る）。保存の反映待ちの間は S.hidOv で先に切り替える
const hideMark = (v) => (v.items || []).some((i) => i.id === "ml_hide" && String(i.value) === "1");
const isHidden = (v) => (S.hidOv && S.hidOv.has(v.id) ? S.hidOv.get(v.id) : hideMark(v));
const shown = (v, h) => active(v, h) && !isHidden(v);
const hiddenList = (h) => { const m = new Map(); for (const st of S.sets || []) for (const v of st.list || []) if (active(v, h) && isHidden(v)) m.set(v.id, v); return [...m.values()]; };
const isFood = (v, h) => (h.industryOf ? h.industryOf(v) : "") === "飲食店";
const specOk = (k, v, h) => k === "all" || (k === "spec" ? !!(h.specOf && h.specOf(v)) : !(h.specOf && h.specOf(v)));
const kindOk = (k, v, h) => k === "all" || (k === "food" ? isFood(v, h) : !isFood(v, h));
const IC = {
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  locate: '<circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r="7.5"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5"/>',
  fit: '<path d="M4.5 9V5.5a1 1 0 011-1H9M15 4.5h3.5a1 1 0 011 1V9M19.5 15v3.5a1 1 0 01-1 1H15M9 19.5H5.5a1 1 0 01-1-1V15"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  nav: '<path d="M12 3.5l7 16.5-7-4-7 4z"/>',
  map: '<path d="M9 4.5L3.5 6.5v13L9 17.5l6 2 5.5-2v-13L15 6.5z"/><path d="M9 4.5v13M15 6.5v13"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.3 2.4 3.4 5.2 3.4 8.5s-1.1 6.1-3.4 8.5c-2.3-2.4-3.4-5.2-3.4-8.5s1.1-6.1 3.4-8.5z"/>',
  up: '<path d="M6 14.5l6-6 6 6"/>',
  down: '<path d="M6 9.5l6 6 6-6"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  cal: '<rect x="4" y="5.5" width="16" height="14" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
  pinq: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0113 0c0 5.4-6.5 11-6.5 11z"/><path d="M10.2 8.6a1.9 1.9 0 113 1.5c-.8.5-1.2.9-1.2 1.7M12 14.2v.1"/>',
  edit: '<path d="M5 19l1-4L16.5 4.5l3 3L9 18z"/><path d="M14 7l3 3"/>',
  eyeoff: '<path d="M3.5 12s3-5.5 8.5-5.5S20.5 12 20.5 12s-3 5.5-8.5 5.5S3.5 12 3.5 12z"/><circle cx="12" cy="12" r="2.5"/><path d="M4.5 4.5l15 15"/>',
};
const ic = (n) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${IC[n] || ""}</svg>`;

// ---------- Leaflet の読み込み（初めて開いたときだけ） ----------
let leafletP = null;
function loadLeaflet() {
  if (!document.querySelector("link[data-leaflet-main]")) {
    const l = document.createElement("link");
    l.rel = "stylesheet"; l.href = "/vendor/leaflet/leaflet.css"; l.dataset.leafletMain = "1";
    document.head.appendChild(l);
  }
  if (window.L) return Promise.resolve(window.L);
  if (!leafletP) {
    leafletP = new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = "/vendor/leaflet/leaflet.js";
      s.onload = () => (window.L ? res(window.L) : rej(new Error("地図を読み込めませんでした")));
      s.onerror = () => { leafletP = null; rej(new Error("地図を読み込めませんでした。電波の良い所でもう一度お試しください")); };
      document.head.appendChild(s);
    });
  }
  return leafletP;
}

// ---------- 店の位置（この端末に覚えておく） ----------
const readCache = () => { try { return JSON.parse(localStorage.getItem(POS_KEY) || "{}") || {}; } catch { return {}; } };
function saveCache(key, pos) {
  try {
    const c = readCache();
    c[key] = { lat: +pos.lat.toFixed(6), lng: +pos.lng.toFixed(6), approx: !!pos.approx, level: pos.level || "", t: Date.now() };
    const keys = Object.keys(c);
    if (keys.length > 1000) keys.sort((a, b) => c[a].t - c[b].t).slice(0, keys.length - 1000).forEach((k) => delete c[k]);
    localStorage.setItem(POS_KEY, JSON.stringify(c));
  } catch { /* 覚えられなくても動く */ }
}
const okPos = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
const normUrl = (u) => String(u || "").trim().replace(/#.*$/, "").replace(/\/+$/, "");

// 通信は混まないように並べる：リンクの読み取りは3本まで同時、住所の検索は1秒に1回
function limiter(max, gapMs = 0) {
  let running = 0, last = 0;
  const q = [];
  const next = () => {
    if (running >= max || !q.length) return;
    const wait = Math.max(0, last + gapMs - Date.now());
    if (wait) { setTimeout(next, wait); return; }
    const { fn, ok, ng } = q.shift();
    running++; last = Date.now();
    fn().then(ok, ng).finally(() => { running--; next(); });
    next();
  };
  return (fn) => new Promise((ok, ng) => { q.push({ fn, ok, ng }); next(); });
}
const linkQ = limiter(3);
const geoQ = limiter(1, 1100);
const pending = new Map(); // 同じ店を二重に調べない

const RANK = { city: 1, view: 2, town: 2, addr: 3 }; // view：リンクの地図の表示の中心（店の近く）
const rank = (p) => (p ? RANK[p.level] || 0 : 0);
const asPos = (j, level) => ({ lat: j.lat, lng: j.lng, level, approx: level !== "addr" });

// 通信の失敗は例外（見つからなかったことにしない）。見つからなければ null
// → { pos, addr }。addr：リンクに書かれていた住所（Googleの検索の形のリンクは、番地まで入っていることが多い）
async function lookupLink(url) {
  const r = await fetch(`/api/maps-info?pos=1&url=${encodeURIComponent(url)}`);
  const j = await r.json();
  const addr = String(j?.addr || "").trim();
  if (!j || !j.ok || !okPos(j)) return { pos: null, addr };
  const level = j.level || (j.approx ? "town" : "addr");
  // approx：店名・住所から推し量った位置（店そのものの座標ではない）
  return { pos: { ...asPos(j, level), approx: !!j.approx || level !== "addr", exact: !j.approx }, addr };
}
async function postGeocode(body) {
  const r = await fetch("/api/ml-geocode", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (r.status === 404) return null;
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error || "geocode");
  return j && j.ok && okPos(j) ? j : null;
}
// 住所 → 位置。端末から国土地理院 → 番地まで分からなければサーバー（国土地理院・OpenStreetMap）
async function lookupAddr(addr, area) {
  let mine = null;
  try {
    const hit = await geocodeJpAddress(withArea(addr, area));
    if (hit && RANK[hit.level] >= 1) mine = asPos(hit, hit.level);
  } catch { /* 端末から聞けないときは、サーバーに任せる */ }
  if (mine && mine.level === "addr") return mine;
  try {
    const j = await postGeocode({ addr, area });
    const srv = j ? asPos(j, j.level || "town") : null;
    return rank(srv) > rank(mine) ? srv : mine;
  } catch (e) {
    if (mine) return mine;
    throw e;
  }
}
// 店名＋地域で探すとき：結果の地名が、登録された地域（県・市区）と食い違えば採用しない（同じ名前の別の街の店に立たないように）
const lookupText = async (q, area = "") => {
  const j = await postGeocode({ q });
  if (!j || (area && !sameMuni(j.label, area))) return null;
  return asPos(j, j.level === "addr" ? "addr" : j.level || "city");
};

const posKey = (v, h) => {
  const url = normUrl(h.mapsUrlOf(v)), addr = h.addrText(v).trim();
  return url || addr ? `k2:${url}|${addr}|${addr ? h.placeOf(v) : ""}` : (h.addrQuery(v) ? `q2:${h.addrQuery(v)}` : ""); // k2/q2：位置の選び方を直したので、古い覚えは使わない
};
const missMemo = new Map(); // この起動のあいだ、見つからなかった店を何度も調べない（通信の失敗は覚えない）

/** 訪問の位置を調べる。すぐ分かるもの（長いリンク・覚えている位置）は同期で返す */
function knownPos(v, h) {
  const fx = pinFixedOfItems(v.items); // 手で直した位置が最優先
  if (fx) return { ...fx, level: "addr", approx: false, fixed: true };
  const w = pinOfItems(v.items); // 書き戻した住所から求めたピン（住所を人が直すまで）
  if (w) return { ...w, level: "addr", approx: false };
  const url = h.mapsUrlOf(v);
  if (url) {
    const c = coordsFromMapsUrl(url);
    if (c) return { ...c, level: "addr", approx: false };
  }
  const key = posKey(v, h);
  const hit = key ? readCache()[key] : null;
  if (!okPos(hit) || !(RANK[hit.level] >= 1)) return null;
  // 番地まで分からなかった（おおよその）位置は、1時間たったら調べ直す
  return (hit.level === "addr" && !hit.approx) || Date.now() - (hit.t || 0) < 3600e3 ? hit : null;
}
/** 書き戻した住所から、無料の地図検索（国土地理院→OpenStreetMap）で位置を求める。{ lat, lng, level } か null */
export async function geocodeAddress(addr, area = "") { return geoQ(() => lookupAddr(addr, area)); }

const knownMiss = (v, h) => missMemo.get(posKey(v, h)) || null;

/**
 * 位置を調べる → { pos } か { why }
 * why：noaddr＝住所もリンクも無い / rough＝市町村までしか分からない / notfound＝見つからない / error＝通信の失敗
 */
function findPos(v, h) {
  const fx = pinFixedOfItems(v.items); // 手で直した位置が最優先（調べ直さない）
  if (fx) return Promise.resolve({ pos: { ...fx, level: "addr", approx: false, fixed: true } });
  const w = pinOfItems(v.items);
  if (w) return Promise.resolve({ pos: { ...w, level: "addr", approx: false } });
  const key = posKey(v, h);
  if (!key) return Promise.resolve({ why: "noaddr" });
  if (missMemo.has(key)) return Promise.resolve(missMemo.get(key));
  if (pending.has(key)) return pending.get(key);
  const url = h.mapsUrlOf(v), addr = h.addrText(v).trim(), q = h.addrQuery(v);
  const p = (async () => {
    let failed = false;
    const cands = []; // 調べた位置の候補（選ぶ決まりは pos-pick.js）
    const steps = []; // 調べた結果（位置が不明のとき、一覧に短く出す）
    const note = (k, c, err) => steps.push(`${k}：${err ? "通信の失敗" : !c ? "見つからない" : c.level === "addr" ? "番地まで" : c.level === "town" ? "町名まで" : "市町村まで"}`);
    // 1) リンク（店そのものの座標なら、それで決まり。店名・住所から推し量った位置は、あとで住所の位置と照らし合わせる）
    let linkAddr = "", linkExact = false;
    if (url) {
      try {
        const r = await linkQ(() => lookupLink(url)); linkAddr = r.addr; note("リンク", r.pos);
        if (r.pos) { linkExact = !!r.pos.exact; cands.push({ ...r.pos, src: r.pos.exact ? "link-exact" : "link-guess" }); }
      } catch { failed = true; note("リンク", null, true); }
    }
    // 2) 住所の欄 → リンクに書かれていた住所 の順に、国土地理院（端末から）・サーバーで番地まで探す（番地まで分かったら止める）
    const addrs = [...new Set([addr, linkAddr].filter(Boolean))];
    let addrDone = linkExact;
    for (const a of addrs) {
      if (addrDone) break;
      const k = a === addr ? "住所" : "リンクの住所";
      try { const c = await geoQ(() => lookupAddr(a, h.placeOf(v))); if (c) { cands.push({ ...c, src: "addr" }); if (c.level === "addr") addrDone = true; } note(k, c); }
      catch { failed = true; note(k, null, true); }
    }
    // 3) 住所が無いときは、店名＋地域で探す
    if (!addrs.length && !cands.some((c) => c.level === "addr") && q) {
      try { const c = await geoQ(() => lookupText(q, h.placeOf(v))); if (c) cands.push({ ...c, src: "link-guess" }); note("店名", c); }
      catch { failed = true; note("店名", null, true); }
    }
    if (url && !cands.some((c) => c.src !== "link-guess" || c.level === "addr")) { const c = coordsFromMapsUrl(url, true); if (c) cands.push({ ...c, level: "view", approx: true, src: "view" }); } // 通信できなくても、リンクの地図の中心なら分かる
    const pk = pickPos(cands);
    const best = pk.pos ? { ...pk.pos, approx: pk.pos.src === "link-exact" ? false : pk.pos.level !== "addr" || pk.pos.src === "link-guess" } : null;
    if (best) { if (pk.note) steps.push(pk.note); saveCache(key, best); return { pos: best }; } // 町名まででも、おおよその位置としてピンを立てる（市区町村までしか分からないときは立てない）
    const why = !addr && !url && !q ? "noaddr" : cands.length ? "rough" : failed ? "error" : "notfound";
    const res = { why, detail: steps.join("・") };
    if (why !== "error") missMemo.set(key, res);
    return res;
  })();
  pending.set(key, p);
  p.finally(() => setTimeout(() => pending.delete(key), 0));
  return p;
}

// ---------- 片指ズーム：ダブルタップして、2回目は指を離さずに上下へドラッグ（上＝拡大、下＝縮小） ----------
// ピンチ（2本指）・＋／−ボタンとは別の操作。2本目の指が触れたら片指ズームはやめる。ドラッグせずに離したときは1段拡大（ダブルタップ）
function bindOneFingerZoom(el) {
  if (!el) return;
  let last = null, g = null; // last：直前のタップ / g：片指ズーム中の状態
  const pt = (e) => e.touches[0] || e.changedTouches[0];
  el.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1) { last = null; g = null; return; } // 2本指はピンチにまかせる
    if (e.target.closest && e.target.closest(".leaflet-marker-icon, .vm-icon-btn")) { last = null; return; }
    const t = e.touches[0], now = Date.now();
    if (last && now - last.t < 320 && Math.hypot(t.clientX - last.x, t.clientY - last.y) < 36 && S.map) {
      const r = el.getBoundingClientRect();
      g = { y: t.clientY, z: S.map.getZoom(), moved: false, at: S.map.containerPointToLatLng([t.clientX - r.left, t.clientY - r.top]), x: t.clientX, sy: t.clientY };
      last = null;
      e.preventDefault(); e.stopPropagation(); // 地図が指についてくる（ドラッグ）動きにしない
    }
  }, { capture: true, passive: false });
  el.addEventListener("touchmove", (e) => {
    if (!g) return;
    if (e.touches.length !== 1) { g = null; return; }
    e.preventDefault(); e.stopPropagation();
    const t = e.touches[0];
    if (!g.moved && Math.hypot(t.clientX - g.x, t.clientY - g.sy) < 8) return; // 指の揺れは無視
    g.moved = true;
    S.map.setZoomAround(g.at, oneFingerZoom(g.z, g.y, t.clientY, S.map.getMinZoom(), S.map.getMaxZoom()), { animate: false });
  }, { capture: true, passive: false });
  const end = (e) => {
    if (g) {
      const was = g; g = null;
      e.preventDefault(); e.stopPropagation();
      if (!was.moved && S.map) S.map.setZoomAround(was.at, Math.min(S.map.getMaxZoom(), was.z + 1)); // ふつうのダブルタップ：1段拡大
      else if (S.map) S.map.setZoom(Math.round(S.map.getZoom() * 4) / 4); // 止めたところで、きれいな倍率にそろえる
      return;
    }
    if (e.type === "touchend" && e.touches.length === 0 && e.changedTouches.length === 1) {
      const t = e.changedTouches[0];
      last = { t: Date.now(), x: t.clientX, y: t.clientY };
    }
  };
  el.addEventListener("touchend", end, { capture: true, passive: false });
  el.addEventListener("touchcancel", () => { g = null; last = null; }, { capture: true });
}

// ---------- 画面 ----------
const S = {
  open: false, ctx: null, sets: [], setKey: "today", kind: "all", pickDate: "", sort: "route", sel: null, me: null, meWatch: null,
  rows: [], missing: new Set(), sheetOpen: false, map: null, layer: null, meMarker: null, root: null,
  fitted: false, notice: "", resolving: 0, histPushed: false, gen: 0,
};
const $ = (sel) => S.root && S.root.querySelector(sel);

// ---------- 最後の状態の保存（日付・絞り込み・並び順・地図の中心と拡大） ----------
const LAST_KEY = "dc-vm-last";
const LAST_TTL = 12 * 3600e3;
let LAST = null;
function readLast() {
  if (LAST) return LAST;
  try { const o = JSON.parse(localStorage.getItem(LAST_KEY) || "null"); if (o && Date.now() - (o.t || 0) < LAST_TTL) LAST = o; } catch { /* 読めなければ初期状態 */ }
  return LAST;
}
function saveLast() {
  if (!S.open || !S.map) return;
  try {
    const c = S.map.getCenter();
    LAST = { key: S.setKey, pickDate: S.pickDate, kind: S.kind, spec: S.spec, sort: S.sort, lat: c.lat, lng: c.lng, zoom: S.map.getZoom(), t: Date.now() };
    localStorage.setItem(LAST_KEY, JSON.stringify(LAST));
  } catch { /* 保存できなくても動く */ }
}

function buildDom() {
  const root = document.createElement("div");
  root.className = "vm-root";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", "予定の地図");
  root.innerHTML = `
    <div class="vm-map" id="vmMap"></div>
    <header class="vm-top">
      <div class="vm-top-row">
        <button type="button" class="vm-icon-btn" data-vm="close" aria-label="地図を閉じる">${ic("close")}</button>
        <div class="vm-title"><b id="vmTitle"></b><small id="vmSub"></small></div>
        <label class="vm-chip vm-pick hidden" id="vmPick" aria-label="日付を選ぶ">${ic("cal")}<span id="vmPickTx"></span><input type="date" class="vm-date-in" id="vmPickIn"></label>
        <button type="button" class="vm-icon-btn sm vm-fold" id="vmFold" data-vm="fold" aria-controls="vmTabs"></button>
      </div>
      <div class="vm-tabs" id="vmTabs"><div class="vm-tabs-in">
        <div class="seg vm-sets" id="vmSets"></div>
        <div class="seg vm-kinds" id="vmKinds"></div>
        <div class="seg vm-kinds vm-specs" id="vmSpecs"></div>
      </div></div>
    </header>
    <button type="button" class="vm-miss-chip hidden" id="vmMissChip" data-vm="miss"></button>
    <div class="vm-fabs" id="vmFabs">
      <button type="button" class="vm-icon-btn" data-vm="zin" aria-label="拡大">${ic("plus")}</button>
      <button type="button" class="vm-icon-btn" data-vm="zout" aria-label="縮小">${ic("minus")}</button>
      <button type="button" class="vm-icon-btn" data-vm="fit" aria-label="全部のお店が入るように表示">${ic("fit")}</button>
      <button type="button" class="vm-icon-btn" data-vm="me" aria-label="現在地を表示">${ic("locate")}</button>
    </div>
    <section class="vm-hidden hidden" id="vmHidden" aria-label="非表示ピン"></section>
    <section class="vm-sheet" id="vmSheet">
      <button type="button" class="vm-grab" data-vm="sheet" aria-label="一覧を開く・閉じる"><span></span></button>
      <div class="seg vm-sort" id="vmSort">${SORTS.map(([k, t]) => `<button type="button" class="seg-btn" data-vm-sort="${k}">${t}</button>`).join("")}</div>
      <p class="vm-note" id="vmNote"></p>
      <div class="vm-card" id="vmCard"></div>
      <div class="vm-body" id="vmBody">
        <ol class="vm-list" id="vmList"></ol>
        <div id="vmMiss"></div>
      </div>
      <div class="vm-actions" id="vmActions"></div>
    </section>`;
  root.addEventListener("click", onClick);
  root.addEventListener("change", (e) => {
    const d = e.target.closest("[data-vm-date]");
    if (d) { editDate(d.dataset.vmDate, d.value); return; }
    if (e.target.id === "vmPickIn" && e.target.value && e.target.value !== S.pickDate) { S.pickDate = e.target.value; S.sel = null; S.fitted = false; loadRows(); }
  });
  dragSheet(root.querySelector(".vm-grab"), root);
  return root;
}

// ---------- 上の項目（一覧・業種の切り替え）を折りたたむ ----------
const FOLD_KEY = "dc-vm-top-min";
function readFold() { try { return localStorage.getItem(FOLD_KEY) === "1"; } catch { return false; } }
function setFold(min) {
  S.topMin = min;
  S.root.classList.toggle("top-min", min);
  const b = $("#vmFold");
  if (b) {
    b.innerHTML = ic(min ? "down" : "up");
    b.setAttribute("aria-label", min ? "上の項目を開く" : "上の項目をたたんで地図を広く見る");
    b.setAttribute("aria-expanded", String(!min));
  }
  try { localStorage.setItem(FOLD_KEY, min ? "1" : "0"); } catch { /* 覚えられなくても動く */ }
}

// ---------- 下のシート：つまみを上下に動かすと、好きな高さで止まる ----------
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
function sheetMin() { return S.sheetMin || 190; }
function sheetMax() { return Math.max(sheetMin() + 80, window.innerHeight - topH() - 8); }

function setSheet(open, px) {
  const sh = $("#vmSheet");
  if (!sh) return;
  const cur = sh.getBoundingClientRect().height;
  S.sheetOpen = open;
  if (open) {
    const h = Math.round(clamp(px || S.sheetPx || window.innerHeight * 0.6, sheetMin() + 60, sheetMax()));
    S.sheetPx = h;
    if (!sh.style.height) { sh.style.height = `${Math.round(cur)}px`; void sh.offsetHeight; }
    sh.style.height = `${h}px`;
  } else if (sh.style.height) {
    // 閉じるときも滑らかに：いったん閉じた高さまで縮めてから、高さの指定を外す
    sh.style.height = `${Math.round(sheetMin())}px`;
    clearTimeout(S.sheetT);
    S.sheetT = setTimeout(() => { if (S.root && !S.sheetOpen && !S.drag) sh.style.height = ""; }, 300);
  }
  S.root.classList.toggle("sheet-open", open);
  const g = $(".vm-grab");
  if (g) g.setAttribute("aria-expanded", String(open));
  renderActions();
}

function dragSheet(grab, root) {
  const sheet = () => root.querySelector(".vm-sheet");
  grab.addEventListener("pointerdown", (e) => {
    if (e.button > 0) return;
    const h0 = sheet().getBoundingClientRect().height;
    S.drag = { id: e.pointerId, y0: e.clientY, h0, moved: false, y: e.clientY, t: e.timeStamp, v: 0 };
    try { grab.setPointerCapture(e.pointerId); } catch { /* なし */ }
  });
  grab.addEventListener("pointermove", (e) => {
    const d = S.drag;
    if (!d || d.id !== e.pointerId) return;
    const dy = d.y0 - e.clientY;
    if (!d.moved && Math.abs(dy) < 6) return;
    if (!d.moved) { d.moved = true; clearTimeout(S.sheetT); root.classList.add("sheet-drag"); }
    const dt = Math.max(1, e.timeStamp - d.t);
    d.v = (e.clientY - d.y) / dt; d.y = e.clientY; d.t = e.timeStamp;
    const h = clamp(d.h0 + dy, sheetMin() - 20, sheetMax());
    d.h = h;
    sheet().style.height = `${Math.round(h)}px`;
    root.classList.toggle("sheet-open", h > sheetMin() + 30);
  });
  const end = (e) => {
    const d = S.drag;
    if (!d || d.id !== e.pointerId) return;
    S.drag = null;
    root.classList.remove("sheet-drag");
    if (!d.moved) return;
    S.noClick = true; setTimeout(() => { S.noClick = false; }, 350);
    const h = d.h || sheet().getBoundingClientRect().height;
    // 下に素早く払う・閉じた高さの近くで離す → 閉じる。上に素早く払う → 一番上まで。それ以外 → 離したところで止める
    if (d.v > 0.9 || h < sheetMin() + 50) setSheet(false);
    else if (d.v < -0.9) setSheet(true, sheetMax());
    else setSheet(true, h);
  };
  grab.addEventListener("pointerup", end);
  grab.addEventListener("pointercancel", end);
}

// 店の並び（地図に出せる店だけ。番号はこの順で1から）
function ordered() {
  const h = S.ctx.h;
  if (S.sort === "spec") { // 時間指定のある店だけ、開始の早い順（同じ開始なら終了の早い順）
    const sp = (r) => (h.specOf ? h.specOf(r.v) : null);
    return S.rows.filter((r) => r.pos && sp(r)).sort((a, b) => sp(a).key.localeCompare(sp(b).key) || (sp(a).to || "99:99").localeCompare(sp(b).to || "99:99"));
  }
  const located = S.rows.filter((r) => r.pos);
  const pts = located.map((r) => r.pos);
  let idx = located.map((_, i) => i);
  if (S.sort === "route" && located.length > 1) idx = routeOrder(pts, S.me);
  return idx.map((i) => located[i]);
}

function noteText(list) {
  const h = S.ctx.h;
  const parts = [];
  if (S.sort === "spec") parts.push(list.length ? "時間指定のあるお店だけを、開始の早い順に並べています。" : "時間指定のあるお店はありません。編集で「時間指定」を入れると、ここに出ます。");
  if (S.sort === "plan") parts.push(curSet()?.showDate ? "日付と時間の順に番号を付けています。" : "予定の時間の順に番号を付けています。");
  if (S.sort === "route") {
    const total = pathLen(list.map((r) => r.pos), list.map((_, i) => i), S.me);
    parts.push(S.me
      ? `現在地から、移動が短くなる順です。合計 約${fmtDist(total)}（直線の目安）。`
      : `移動が短くなる順です（1番から出発）。合計 約${fmtDist(total)}（直線の目安）。`);
  }
  if (S.resolving) parts.push(`お店の場所を調べています（残り${S.resolving}件）…`);
  if (S.notice) parts.push(S.notice);
  return h.esc(parts.join(" "));
}

const WHY = {
  noaddr: "住所もGoogleマップのリンクも入っていません。住所を入れると地図に出ます",
  rough: "住所から市町村までしか分かりませんでした。町名・番地まで入れると地図に出ます",
  notfound: "この住所が地図で見つかりませんでした。住所の書き方を確かめてください",
  error: "通信がうまくいかず、場所を調べられませんでした。地図を開き直すと、もう一度調べます",
};

// 時間指定のある店は、ピンの色を変えて、上に時間を短く出す（例：10:00-12:00）
const specShort = (r) => { const s = S.ctx.h.specOf ? S.ctx.h.specOf(r.v) : null; return s ? (s.from && s.to ? `${s.from}-${s.to}` : s.from ? `${s.from}-` : `-${s.to}`) : ""; };
const pinHtml = (n, r) => { const sp = specShort(r); return `<span class="vm-pin${String(n).length > 1 ? " two" : ""}${S.sel === r.v.id ? " on" : ""}${r.done ? " done" : ""}${r.pos?.approx ? " approx" : ""}${sp ? " spec" : ""}">${n}${sp ? `<i class="vm-pin-t">${sp}</i>` : ""}</span>`; };

function legText(list, i) {
  const r = list[i];
  if (S.sort === "route") {
    const prev = i === 0 ? S.me : list[i - 1].pos;
    return prev ? `${i === 0 ? "現在地から" : "前から"} ${fmtDist(distM(prev, r.pos))}` : "出発";
  }
  return "";
}

const curSet = () => S.sets.find((s) => s.key === S.setKey) || S.sets[0];

function render() {
  if (!S.open || !S.ctx) return;
  const h = S.ctx.h;
  const set = S.sets.find((s) => s.key === S.setKey) || S.sets[0];
  $("#vmTitle").textContent = set ? set.title : "";
  const sl = S.spec !== "all" ? `${(SPECS.find(([k]) => k === S.spec) || [])[1] || ""}・` : "";
  const kl = S.kind !== "all" ? `${(KINDS.find(([k]) => k === S.kind) || [])[1] || ""}・` : "";
  $("#vmSub").textContent = set ? `${set.sub ? set.sub + "・" : ""}${kl}${sl}${S.rows.length}件` : "";
  const all = set ? set.list.filter((v) => shown(v, h)) : [];
  $("#vmKinds").innerHTML = KINDS.map(([k, t]) => `<button type="button" class="seg-btn${k === S.kind ? " active" : ""}" data-vm-kind="${k}">${t} <span class="vm-cnt">${all.filter((v) => kindOk(k, v, h)).length}</span></button>`).join("");
  const allK = all.filter((v) => kindOk(S.kind, v, h));
  const hid = hiddenList(h).length;
  $("#vmSpecs").innerHTML = `<button type="button" class="seg-btn" aria-pressed="${S.hidOpen ? "true" : "false"}" data-vm="hidden">${ic("eyeoff")}非表示ピン <span class="vm-cnt">${hid}</span></button>` + SPECS.map(([k, t]) => `<button type="button" class="seg-btn${k === S.spec ? " active" : ""}" data-vm-spec="${k}">${t} <span class="vm-cnt">${allK.filter((v) => specOk(k, v, h)).length}</span></button>`).join("");
  $("#vmSets").innerHTML = S.sets.map((s) => `<button type="button" class="seg-btn${s.key === S.setKey ? " active" : ""}" data-vm-set="${s.key}">${h.esc(s.label)}${s.pick && s.key !== S.setKey ? "" : ` <span class="vm-cnt">${s.list.filter((v) => shown(v, h)).length}</span>`}</button>`).join("");
  renderHidden();
  // 「日付」のときだけ、題名の右に日付を選ぶボタン（中身は作り直さず、開いている日付の画面を閉じない）
  const pk = $("#vmPick"), pin = $("#vmPickIn");
  if (pk && pin) {
    pk.classList.toggle("hidden", !(set && set.pick));
    if (set && set.pick) {
      $("#vmPickTx").textContent = set.dateLabel || "日付を選ぶ";
      if (pin.value !== (set.date || "")) pin.value = set.date || "";
    }
  }
  S.root.querySelectorAll("[data-vm-sort]").forEach((b) => b.classList.toggle("active", b.dataset.vmSort === S.sort));

  const list = ordered();
  const no = new Map(list.map((r, i) => [r.v.id, i + 1]));
  $("#vmNote").innerHTML = S.rows.length ? noteText(list) : "";

  // 一覧
  $("#vmList").innerHTML = list.map((r, i) => {
    const v = r.v, t = [curSet()?.showDate && S.ctx.dateText ? S.ctx.dateText(v) : "", h.timeText(v)].filter(Boolean).join(" "), leg = legText(list, i);
    return `<li class="${S.sel === v.id ? "on" : ""}${r.done ? " done" : ""}" data-vm-pick="${h.esc(v.id)}">
      <span class="vm-no${String(i + 1).length > 1 ? " two" : ""}">${i + 1}</span>
      <div class="vm-li-main"><b>${h.esc(h.shopOf(v) || "（店舗名なし）")}</b>
        <small>${[h.specText ? (h.specText(v) ? `時間指定 ${h.specText(v)}` : "") : "", t, h.placeOf(v), leg].filter(Boolean).map(h.esc).join(" · ")}</small></div>
      ${r.done ? `<span class="badge st-done">報告済み</span>` : ""}
    </li>`;
  }).join("");
  const miss = S.rows.filter((r) => !r.pos && !r.busy);
  const chip = $("#vmMissChip");
  if (chip) {
    chip.classList.toggle("hidden", !miss.length);
    chip.innerHTML = `${ic("pinq")}<span>位置が不明 ${miss.length}件</span>`;
  }
  $("#vmMiss").innerHTML = miss.length
    ? `<p class="vm-miss-head">位置が不明なお店（${miss.length}件）</p><ul class="vm-miss">${miss.map((r) => {
      const v = r.v, t = [curSet()?.showDate && S.ctx.dateText ? S.ctx.dateText(v) : "", h.timeText(v)].filter(Boolean).join(" ");
      const can = S.ctx.onEdit && S.ctx.canEdit && S.ctx.canEdit(v);
      return `<li data-vm-pick="${h.esc(v.id)}"><span class="vm-no q">?</span><div class="vm-li-main"><b>${h.esc(h.shopOf(v) || "（店舗名なし）")}</b>
        <small>${[t, h.addrText(v) || h.placeOf(v)].filter(Boolean).map(h.esc).join(" · ")}</small>
        <small class="vm-why">${h.esc(WHY[r.why] || WHY.notfound)}</small>
        ${r.detail ? `<small class="vm-why-detail">調べた結果：${h.esc(r.detail)}</small>` : ""}</div>
        ${can && r.why !== "error" ? `<button type="button" class="btn small ghost" data-vm-edit="${h.esc(v.id)}">住所を直す</button>` : ""}</li>`;
    }).join("")}</ul>`
    : "";
  if (!S.rows.length) $("#vmList").innerHTML = `<li class="vm-empty">この一覧に訪問はありません。上の切り替えで、ほかの一覧も見られます。</li>`;

  renderCard(list, no);
  renderActions(list);
  renderPins(list);
}

function renderCard(list, no) {
  const h = S.ctx.h;
  const r = S.rows.find((x) => x.v.id === S.sel);
  const box = $("#vmCard");
  if (!r) {
    box.innerHTML = S.rows.length ? `<p class="vm-hint">ピンを押すと、お店の情報が出ます</p>` : "";
    return;
  }
  const v = r.v;
  const n = no.get(v.id);
  const addr = h.addrText(v);
  const dist = S.me && r.pos ? `現在地から ${fmtDist(distM(S.me, r.pos))}` : "";
  const url = h.mapsUrlOf(v);
  const demo = h.demoUrlOf ? h.demoUrlOf(v) : "";
  box.innerHTML = `<div class="vm-card-in">
      ${n ? `<span class="vm-no big${String(n).length > 1 ? " two" : ""}">${n}</span>` : ""}
      <div class="vm-card-main">
        <div class="vm-card-top">${curSet()?.showDate && S.ctx.dateText ? `<b>${h.esc(S.ctx.dateText(v))}</b>` : ""}${h.timeText(v) ? `<b>${h.esc(h.timeText(v))}</b>` : ""}${h.specText && h.specText(v) ? `<b class="vm-spec-tag">時間指定 ${h.esc(h.specText(v))}</b>` : ""}${v.caseNo ? `<span class="case-no">${h.esc(v.caseNo)}</span>` : ""}${h.statusHtml(v)}</div>
        <div class="vm-card-name">${h.esc(h.shopOf(v) || "（店舗名なし）")}</div>
        <div class="vm-card-sub">${[h.placeOf(v), h.industryOf(v), h.personOf(v)].filter(Boolean).map(h.esc).join(" · ")}</div>
        ${addr || dist ? `<div class="vm-card-sub">${[addr, dist].filter(Boolean).map(h.esc).join(" · ")}</div>` : ""}
        ${r.pos?.approx ? `<div class="vm-card-sub vm-approx">おおよその位置です（番地までは分かっていません）。住所を番地まで入れると正確な位置になります</div>` : ""}
        ${!r.pos && !r.busy ? `<div class="vm-card-sub vm-approx">位置が不明：${h.esc(WHY[r.why] || WHY.notfound)}</div>` : ""}
        ${h.memoHtml ? h.memoHtml(v) : ""}
      </div>
      <button type="button" class="vm-icon-btn sm" data-vm="unsel" aria-label="お店の情報を閉じる">${ic("close")}</button>
    </div>
    <div class="btn-row vm-card-btns">
      ${r.done ? "" : `<button type="button" class="btn small primary" data-vm-report="${h.esc(v.id)}">報告する</button>`}
      ${url ? `<a class="btn small pill-plate" href="${h.esc(url)}" target="_blank" rel="noopener">${ic("map")}Googleマップ</a>` : ""}
      ${demo ? `<a class="btn small pill-plate" href="${h.esc(demo)}" target="_blank" rel="noopener">${ic("globe")}デモサイト</a>` : ""}
      ${S.ctx.savePin && S.ctx.canEdit && S.ctx.canEdit(v) ? `<button type="button" class="btn small pill-plate${r.pos?.fixed ? " is-fixed" : ""}" data-vm-fixpin="${h.esc(v.id)}"${r.pos?.fixed ? ' aria-label="ピン位置修正（修正済み）"' : ""}>${ic("pin")}ピン位置修正</button>` : ""}
      ${!r.done && S.ctx.moveLater && S.ctx.canEdit && S.ctx.canEdit(v) ? `<button type="button" class="btn small pill-plate" data-vm-later="${h.esc(v.id)}">${ic("clock")}後日訪問</button>` : ""}
      ${S.ctx.setHidden && S.ctx.canEdit && S.ctx.canEdit(v) ? `<button type="button" class="btn small pill-plate" data-vm-hide="${h.esc(v.id)}">このピンを非表示</button>` : ""}
    </div>
    ${editRow(v)}`;
}

// 簡易編集：時間（10分刻みのダイヤル）・訪問日・詳しく編集。自分が登録した訪問（管理者はすべて）だけ
function editRow(v) {
  const c = S.ctx, h = c.h;
  if (!c.canEdit || !c.canEdit(v)) return "";
  const t = h.timeText(v);
  const id = h.esc(v.id);
  const day = c.dateText ? c.dateText(v) : (v.visitDate || "日付未定");
  return `<div class="vm-edit">
      <button type="button" class="vm-chip${t ? "" : " empty"}" data-vm-time="${id}" aria-label="訪問予定時刻を変える">${ic("clock")}<span>${h.esc(t || "時間未定")}</span></button>
      <label class="vm-chip" aria-label="訪問日を変える">${ic("cal")}<span>${h.esc(day)}</span><input type="date" class="vm-date-in" data-vm-date="${id}" value="${h.esc(v.visitDate || "")}"></label>
      ${c.onEdit ? `<button type="button" class="vm-chip ghost" data-vm-edit="${id}">${ic("edit")}<span>詳しく編集</span></button>` : ""}
    </div>`;
}

// 時間を変えたら、時間の順（予定の順）に並べ直して、番号と線を引き直す
async function editTime(id) {
  const r = S.rows.find((x) => x.v.id === id);
  if (!r || !S.ctx.editTime) return;
  const changed = await S.ctx.editTime(r.v);
  if (!changed || !S.open) return;
  S.sel = id;
  if (S.sort !== "plan") { S.sort = "plan"; S.notice = "時間を変えたので、時間の順に並べ直しました。"; }
  loadRows();
}
async function editDate(id, value) {
  const r = S.rows.find((x) => x.v.id === id);
  if (!r || !S.ctx.saveDate || value === (r.v.visitDate || "")) return;
  const ok = await S.ctx.saveDate(r.v, value);
  if (ok && S.open) loadRows();
}

function renderActions(list = ordered()) {
  const box = $("#vmActions");
  if (!box) return;
  const toggle = `<button type="button" class="btn small ghost" data-vm="sheet">${ic(S.sheetOpen ? "down" : "up")}${S.sheetOpen ? "一覧を閉じる" : `一覧を見る（${S.rows.length}件）`}</button>`;
  const nav = list.length ? navUrl(list.map((r) => r.pos)) : "";
  box.innerHTML = `${toggle}${nav ? `<a class="btn small" href="${S.ctx.h.esc(nav)}" target="_blank" rel="noopener">${ic("nav")}この順でナビ${list.length > 10 ? "（10番まで）" : ""}</a>` : ""}`;
}

function renderPins(list) {
  const L = window.L;
  if (!S.map || !L) return;
  S.layer.clearLayers();
  if (list.length > 1 && (S.sort === "route" || !curSet()?.showDate)) {
    const pts = (S.sort === "route" && S.me ? [S.me] : []).concat(list.map((r) => r.pos)).map((p) => [p.lat, p.lng]);
    L.polyline(pts, { color: "#00e5ff", weight: 4, opacity: .85, dashArray: "2 8", lineCap: "round", interactive: false }).addTo(S.layer);
  }
  // 同じ場所（同じ建物・同じ街区）のお店は、ピンが重なって番号が隠れないように、少しずつ横にずらして並べる
  const spot = (p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
  const groups = new Map();
  list.forEach((r) => { const k = spot(r.pos); groups.set(k, (groups.get(k) || []).concat(r)); });
  const shift = (r) => {
    const g = groups.get(spot(r.pos));
    if (!g || g.length < 2) return [0, 0];
    const k = g.indexOf(r), n = g.length, rad = n === 2 ? 19 : 16 + n * 2;
    const a = -Math.PI / 2 + (2 * Math.PI * k) / n + (n === 2 ? Math.PI / 2 : 0);
    return [Math.round(Math.cos(a) * rad), Math.round(Math.sin(a) * rad)];
  };
  list.forEach((r, i) => {
    const [dx, dy] = shift(r);
    const m = L.marker([r.pos.lat, r.pos.lng], {
      icon: L.divIcon({ className: "vm-pin-wrap", html: pinHtml(i + 1, r), iconSize: [34, 34], iconAnchor: [17 - dx, 17 - dy] }),
      keyboard: false, title: S.ctx.h.shopOf(r.v) || "", riseOnHover: true,
      zIndexOffset: S.sel === r.v.id ? 1000 : 0,
    }).addTo(S.layer);
    m.on("click", () => { if (!S.fix) select(r.v.id, "pin"); });
  });
}

// ---------- ピン位置修正：地図を動かして、中心の十字をお店の正しい位置に合わせて「ここで確定」 ----------
function startFix(id) {
  const r = S.rows.find((x) => x.v.id === id);
  if (!r || !S.map) return;
  S.fix = id;
  S.root.classList.add("vm-fixing");
  const L = window.L;
  if (r.pos) S.map.setView([r.pos.lat, r.pos.lng], Math.max(S.map.getZoom(), 18), { animate: false });
  let bar = $("#vmFix");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "vmFix"; bar.className = "vm-fix";
    S.root.appendChild(bar);
  }
  bar.innerHTML = `<div class="vm-cross" aria-hidden="true"></div>
    <div class="vm-fixbar"><b>${S.ctx.h.esc(S.ctx.h.shopOf(r.v) || "お店")}</b><small>地図を動かして、十字をお店の正しい位置に合わせてください</small>
      <div class="btn-row"><button type="button" class="btn small primary" data-vm="fixok">ここで確定</button><button type="button" class="btn small ghost" data-vm="fixcancel">やめる</button></div></div>`;
  bar.classList.remove("hidden");
  void L;
}
function endFix() {
  S.fix = null;
  S.root && S.root.classList.remove("vm-fixing");
  const bar = $("#vmFix");
  if (bar) bar.classList.add("hidden");
}
async function confirmFix() {
  const r = S.rows.find((x) => x.v.id === S.fix);
  const c = S.map && S.map.getCenter();
  if (!r || !c) { endFix(); return; }
  const btn = $('[data-vm="fixok"]'); if (btn) btn.disabled = true;
  try {
    await S.ctx.savePin(r.v, { lat: c.lat, lng: c.lng });
    S.ctx.toast("ピンの位置を直しました");
  } catch (e) {
    S.ctx.toast("位置を保存できませんでした。もう一度お試しください");
    if (btn) btn.disabled = false;
    return;
  }
  const id = r.v.id;
  endFix();
  S.sel = id;
  // 保存した位置をすぐピンに反映する（データの更新が届くまで待たない）。そのあと一覧を作り直す
  r.pos = { lat: c.lat, lng: c.lng, level: "addr", approx: false, fixed: true };
  r.why = ""; r.detail = "";
  render();
  loadRows();
}

function sheetH() { const s = $("#vmSheet"); return s ? s.getBoundingClientRect().height : 0; }
function topH() { const t = S.root && S.root.querySelector(".vm-top"); return t ? t.getBoundingClientRect().bottom : 0; }

function fitAll(animate = true) {
  if (!S.map) return;
  const pts = S.rows.filter((r) => r.pos).map((r) => [r.pos.lat, r.pos.lng]);
  if (S.me && (S.sort !== "plan" || !pts.length)) pts.push([S.me.lat, S.me.lng]);
  const opt = { paddingTopLeft: [36, topH() + 24], paddingBottomRight: [64, sheetH() + 24], maxZoom: 16, animate };
  if (pts.length > 1) S.map.fitBounds(pts, opt);
  else if (pts.length === 1) S.map.setView(pts[0], 16, { animate });
}

// 選んだ店がシートに隠れないように、少し上にずらして見せる
function panToPos(pos, keepZoom = false) {
  if (!S.map || !pos) return;
  const now = S.map.getZoom();
  // ピンを押したときは、拡大はそのままで、そのピンを見える範囲の真ん中に動かす
  const z = keepZoom ? now : Math.max(now, 15);
  const p = S.map.project([pos.lat, pos.lng], z).add([0, (sheetH() - topH()) / 2]);
  S.map.setView(S.map.unproject(p, z), z, { animate: true });
}

function select(id, pan) {
  S.sel = id;
  render();
  const r = S.rows.find((x) => x.v.id === id);
  if (pan === "pin") { if (r && r.pos) requestAnimationFrame(() => panToPos(r.pos, true)); return; }
  if (pan && r && r.pos) panToPos(r.pos);
  if (pan) setSheet(false);
}

function onClick(e) {
  if (e.target.matches && e.target.matches(".vm-date-in")) { try { e.target.showPicker && e.target.showPicker(); } catch { /* 端末の標準のまま */ } return; }
  const t = e.target.closest("[data-vm],[data-vm-set],[data-vm-kind],[data-vm-spec],[data-vm-sort],[data-vm-pick],[data-vm-report],[data-vm-time],[data-vm-edit],[data-vm-fixpin],[data-vm-later],[data-vm-hide],[data-vm-show]");
  if (!t) return;
  if (S.fix) { // ピン位置修正の最中は、確定・やめる以外は受けない
    if (t.dataset.vm === "fixok") confirmFix(); else if (t.dataset.vm === "fixcancel") endFix();
    return;
  }
  if (t.dataset.vmFixpin) { startFix(t.dataset.vmFixpin); return; }
  if (t.dataset.vmHide) {
    const r = S.rows.find((x) => x.v.id === t.dataset.vmHide);
    if (r) setHiddenPin(r.v, true);
    return;
  }
  if (t.dataset.vmShow) {
    const v = (S.sets || []).flatMap((st) => st.list || []).find((x) => x.id === t.dataset.vmShow);
    if (v) setHiddenPin(v, false);
    return;
  }
  if (t.dataset.vmLater) {
    const r = S.rows.find((x) => x.v.id === t.dataset.vmLater);
    if (r && S.ctx.moveLater) { t.disabled = true; S.sel = null; Promise.resolve(S.ctx.moveLater(r.v)).then((ok) => { if (!ok) { t.disabled = false; return; } (S.gone = S.gone || new Set()).add(r.v.id); loadRows(); render(); }); }
    return;
  }
  if (t.dataset.vmTime) { editTime(t.dataset.vmTime); return; }
  if (t.dataset.vmEdit) {
    const r = S.rows.find((x) => x.v.id === t.dataset.vmEdit);
    closeVisitMap();
    if (r) S.ctx.onEdit(r.v);
    return;
  }
  if (t.dataset.vmSet) {
    const k = t.dataset.vmSet;
    if (k !== S.setKey) { S.setKey = k; S.sel = null; S.fitted = false; loadRows(); render(); }
    // 「日付」を押したら、そのまま日付を選ぶ画面を開く
    if (curSet()?.pick) { const pin = $("#vmPickIn"); try { pin && pin.showPicker && pin.showPicker(); } catch { /* 右上の日付ボタンから選べる */ } }
    return;
  }
  if (t.dataset.vmSpec) {
    const k = t.dataset.vmSpec;
    if (k !== S.spec) { S.spec = k; S.sel = null; S.fitted = false; loadRows(); render(); }
    return;
  }
  if (t.dataset.vmKind) {
    const k = t.dataset.vmKind;
    if (k !== S.kind) { S.kind = k; S.sel = null; S.fitted = false; loadRows(); render(); }
    return;
  }
  if (t.dataset.vmSort) { setSort(t.dataset.vmSort); return; }
  if (t.dataset.vmPick) { select(t.dataset.vmPick, true); return; }
  if (t.dataset.vmReport) {
    const r = S.rows.find((x) => x.v.id === t.dataset.vmReport);
    closeVisitMap();
    if (r) S.ctx.onReport(r.v);
    return;
  }
  switch (t.dataset.vm) {
    case "close": closeVisitMap(); break;
    case "zin": S.map && S.map.zoomIn(1); break;
    case "zout": S.map && S.map.zoomOut(1); break;
    case "fit": fitAll(); break;
    case "me": locate(true); break;
    case "sheet": if (!S.noClick) setSheet(!S.sheetOpen); break;
    case "fold": setFold(!S.topMin); break;
    case "unsel": S.sel = null; render(); break;
    case "hidden": S.hidOpen = !S.hidOpen; renderHidden(); render(); break;
    case "miss": {
      setSheet(true);
      const m = $("#vmMiss");
      setTimeout(() => m && m.scrollIntoView && m.scrollIntoView({ block: "start", behavior: "smooth" }), 80);
      break;
    }
  }
}

// 非表示にする／表示に戻す（訪問データは消さない。ml_hide の印だけ付け外しする）
async function setHiddenPin(v, on) {
  (S.hidOv = S.hidOv || new Map()).set(v.id, on);
  if (on) { S.sel = null; S.ctx.toast("ピンを非表示にしました。上の「非表示ピン」から戻せます"); }
  else S.ctx.toast("ピンを表示に戻しました");
  loadRows(); renderHidden();
  try { await S.ctx.setHidden(v, on); }
  catch { S.hidOv.set(v.id, !on); S.ctx.toast("保存できませんでした。もう一度お試しください"); loadRows(); renderHidden(); }
}
// 非表示ピンの一覧（店名と「表示に戻す」だけの簡易な一覧）
function renderHidden() {
  const el = $("#vmHidden");
  if (!el || !S.ctx) return;
  el.classList.toggle("hidden", !S.hidOpen);
  if (!S.hidOpen) return;
  const h = S.ctx.h, list = hiddenList(h);
  el.innerHTML = `<div class="vm-hidden-head"><b>非表示ピン</b><button type="button" class="vm-icon-btn sm" data-vm="hidden" aria-label="閉じる">${ic("close")}</button></div>
    <p class="vm-hidden-hint">間違えて非表示にしたときは、「表示に戻す」で地図に戻せます。訪問データは消えていません。</p>
    ${list.length ? `<ul class="vm-hidden-list">${list.map((v) => `<li><span>${h.esc(h.shopOf(v) || "お店")}</span><button type="button" class="btn small pill-plate" data-vm-show="${h.esc(v.id)}">表示に戻す</button></li>`).join("")}</ul>` : `<p class="vm-hidden-empty">非表示のピンはありません</p>`}`;
}

async function setSort(k) {
  S.sort = k;
  S.notice = "";
  if (k === "route" && !S.me) {
    render();
    const ok = await locate(false);
    if (!ok) S.notice = "現在地を使えませんでした（位置情報の許可を確認してください）。";
  }
  render();
  if (k !== "plan") setSheet(true);
}

// ---------- 現在地 ----------
function drawMe() {
  const L = window.L;
  if (!S.map || !L || !S.me) return;
  if (!S.meMarker) {
    S.meMarker = L.marker([S.me.lat, S.me.lng], {
      icon: L.divIcon({ className: "vm-pin-wrap", html: '<span class="vm-me"></span>', iconSize: [22, 22], iconAnchor: [11, 11] }),
      interactive: false, keyboard: false, zIndexOffset: -100,
    }).addTo(S.map);
  } else S.meMarker.setLatLng([S.me.lat, S.me.lng]);
}
function locate(pan) {
  return new Promise((res) => {
    if (!navigator.geolocation) { S.ctx.toast("この端末では現在地を使えません"); res(false); return; }
    const btn = $('[data-vm="me"]');
    btn && btn.classList.add("busy");
    navigator.geolocation.getCurrentPosition((p) => {
      btn && btn.classList.remove("busy");
      S.me = { lat: p.coords.latitude, lng: p.coords.longitude };
      drawMe();
      if (pan && S.map) S.map.setView([S.me.lat, S.me.lng], Math.max(S.map.getZoom(), 15), { animate: true });
      watchMe();
      render();
      res(true);
    }, () => {
      btn && btn.classList.remove("busy");
      if (pan) S.ctx.toast("現在地を取得できませんでした");
      res(false);
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });
}
// 開いている間は、青い点だけ動かす（並び順は、並び替えを押したときに決め直す）
function watchMe() {
  if (S.meWatch != null || !navigator.geolocation) return;
  S.meWatch = navigator.geolocation.watchPosition((p) => {
    S.me = { lat: p.coords.latitude, lng: p.coords.longitude };
    drawMe();
  }, () => {}, { enableHighAccuracy: true, maximumAge: 15000 });
}
async function locateIfAllowed() {
  try {
    const st = await navigator.permissions?.query({ name: "geolocation" });
    if (st && st.state === "granted") locate(false);
  } catch { /* 許可の状態が分からなければ、押したときに聞く */ }
}

// ---------- 一覧を読み込んで、位置を調べる ----------
const pinSig = (v) => JSON.stringify([pinFixedOfItems(v.items), pinOfItems(v.items)]);
function loadRows() {
  const h = S.ctx.h;
  S.sets = S.ctx.sets({ pickDate: S.pickDate });
  const set = S.sets.find((s) => s.key === S.setKey) || S.sets[0];
  if (set) S.setKey = set.key;
  if (set && set.pick && set.date) S.pickDate = set.date;
  const list = (set ? set.list : []).filter((v) => !(S.gone && S.gone.has(v.id)) && shown(v, h) && kindOk(S.kind, v, h) && specOk(S.spec, v, h));
  const old = new Map(S.rows.map((r) => [r.v.id, r]));
  S.rows = list.map((v) => {
    const prev = old.get(v.id);
    const same = prev && h.mapsUrlOf(prev.v) === h.mapsUrlOf(v) && h.addrQuery(prev.v) === h.addrQuery(v) && pinSig(prev.v) === pinSig(v); // 手で直した位置が変わったら、前の位置を使い回さない
    const pos = same ? prev.pos : knownPos(v, h);
    const miss = pos ? null : same ? { why: prev.why, detail: prev.detail } : knownMiss(v, h);
    return { v, done: h.isDone(v), pos, why: miss?.why || "", detail: miss?.detail || "", busy: false };
  });
  if (S.sel && !S.rows.some((r) => r.v.id === S.sel)) S.sel = null;
  const todo = S.rows.filter((r) => !r.pos && !r.why);
  const gen = ++S.gen;
  S.resolving = todo.length;
  todo.forEach((r) => {
    r.busy = true;
    findPos(r.v, h).then((res) => {
      r.busy = false;
      r.pos = res.pos || null;
      r.why = res.why || "";
      r.detail = res.detail || "";
      if (!S.open || gen !== S.gen) return;
      S.resolving = Math.max(0, S.resolving - 1);
      if (!S.resolving && !S.fitted) { S.fitted = true; scheduleRender(); setTimeout(() => fitAll(), 60); }
      else scheduleRender();
    });
  });
  render();
  if (!S.fitted && S.map) {
    if (!S.resolving) S.fitted = true;
    setTimeout(() => fitAll(false), 0);
  }
}
let raf = 0;
function scheduleRender() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); }); }

function onKey(e) { if (e.key === "Escape" && S.open && !document.querySelector("#timeSheet:not(.hidden)")) closeVisitMap(); }
function onPop() { if (S.open) { S.histPushed = false; closeVisitMap(); } }

/**
 * 地図を開く。
 * ctx.sets({ pickDate })：[{ key, label, title, sub, list, pick?, date?, dateLabel?, showDate? }]（表示する一覧。毎回作り直す）
 *   pick：日付を選ぶ一覧（date が選んだ日）。showDate：何日分も入る一覧（日付も出す）
 * ctx.initial()：開いたときの一覧 { key, pickDate }（任意）
 * ctx.h：表示用の関数（店名・住所など）、ctx.onReport(v)：「報告する」、ctx.toast(msg)
 * 簡易編集（任意）：ctx.canEdit(v)、ctx.editTime(v)→変えたら true、ctx.saveDate(v, 'YYYY-MM-DD')→true、ctx.dateText(v)、ctx.onEdit(v)：「詳しく編集」
 */
export async function openVisitMap(ctx) {
  if (S.open) return;
  S.ctx = ctx; S.open = true; S.sel = null; S.fitted = false; S.notice = ""; S.sort = "route"; S.kind = "all"; S.spec = "all"; S.sheetOpen = false;
  S.sheetPx = 0; S.sheetMin = 0; S.drag = null; S.noClick = false;
  const init = (ctx.initial && ctx.initial()) || {};
  const last = readLast(); // 前に開いていた状態（あれば続きから）
  S.pickDate = (last && last.pickDate) || init.pickDate || "";
  const sets = ctx.sets({ pickDate: S.pickDate });
  const lastSet = last && sets.find((s) => s.key === last.key);
  S.setKey = (lastSet || sets.find((s) => s.key === init.key) || sets.find((s) => s.list.length) || sets[0] || {}).key || "today";
  S.restored = null;
  if (lastSet) {
    if (KINDS.some(([k]) => k === last.kind)) S.kind = last.kind;
    if (SPECS.some(([k]) => k === last.spec)) S.spec = last.spec;
    if (SORTS.some(([k]) => k === last.sort)) S.sort = last.sort;
    if (Number.isFinite(last.lat) && Number.isFinite(last.lng) && Number.isFinite(last.zoom)) { S.restored = last; S.fitted = true; } // 地図の位置も続きから（全体表示に直さない）
  }
  S.root = buildDom();
  document.body.appendChild(S.root);
  document.body.classList.add("vm-open");
  setFold(readFold());
  // 画面ごとの拡大（iPhone のピンチ・ダブルタップ）をしない。地図の拡大は地図だけが受ける
  const noZoom = (e) => e.preventDefault();
  S.root.addEventListener("gesturestart", noZoom);
  S.root.addEventListener("gesturechange", noZoom);
  S.root.addEventListener("dblclick", (e) => { if (!e.target.closest(".leaflet-container")) e.preventDefault(); });
  requestAnimationFrame(() => S.root && S.root.classList.add("show"));
  document.addEventListener("keydown", onKey);
  window.addEventListener("popstate", onPop);
  try { history.pushState({ dcVisitMap: 1 }, ""); S.histPushed = true; } catch { S.histPushed = false; }
  // 右のボタンは、下のシートの高さに合わせて上下する
  const sheet = S.root.querySelector(".vm-sheet");
  const top = S.root.querySelector(".vm-top");
  const setH = () => {
    if (!S.root) return;
    const h = Math.round(sheet.getBoundingClientRect().height), th = Math.round(top.getBoundingClientRect().height);
    if (!S.sheetOpen && !S.drag && !sheet.style.height) S.sheetMin = h;
    S.root.style.setProperty("--vm-sheet-h", `${h}px`);
    S.root.style.setProperty("--vm-top-h", `${th}px`);
    // シートを高く上げたときは、右の丸いボタンを隠す（上のバーと重ならないように）
    S.root.classList.toggle("sheet-tall", h > window.innerHeight - th - 240);
  };
  if (window.ResizeObserver) { S.ro = new ResizeObserver(setH); S.ro.observe(sheet); S.ro.observe(top); }
  // 地図より先に一覧を出しておく（地図の読み込みを待たない）
  loadRows();
  setH();
  let L;
  try { L = await loadLeaflet(); } catch (e) {
    if (S.open) $("#vmMap").innerHTML = `<p class="vm-map-err">${ctx.h.esc(e.message)}</p>`;
    return;
  }
  if (!S.open) return;
  S.map = L.map($("#vmMap"), {
    zoomControl: false, attributionControl: false, minZoom: 5, maxZoom: 19,
    zoomSnap: 0.25, zoomDelta: 1, wheelPxPerZoomLevel: 90, tapTolerance: 18, bounceAtZoomLimits: false,
    doubleClickZoom: false, // ダブルタップは下の片指ズームが受け持つ（離したら1段拡大）
  });
  L.control.attribution({ prefix: false, position: "topright" }).addTo(S.map);
  L.tileLayer(TILE, { maxZoom: 19, attribution: ATTR, updateWhenZooming: false, keepBuffer: 2 }).addTo(S.map);
  S.layer = L.layerGroup().addTo(S.map);
  S.map.setView(S.restored ? [S.restored.lat, S.restored.lng] : [35.68, 139.76], S.restored ? S.restored.zoom : 11);
  S.map.on("moveend", saveLast);
  bindOneFingerZoom($("#vmMap"));
  S.map.on("click", () => { if (S.sel) { S.sel = null; render(); } else if (S.sheetOpen) setSheet(false); });
  render();
  if (!S.resolving) S.fitted = true;
  setTimeout(() => { if (S.map) { S.map.invalidateSize(); if (!S.restored) fitAll(false); } }, 30);
  locateIfAllowed();
}

/** 開いている地図の一覧を作り直す（訪問のデータが変わったとき） */
export function refreshVisitMap() { if (S.open) loadRows(); }

export function closeVisitMap() {
  if (!S.open) return;
  S.open = false;
  document.removeEventListener("keydown", onKey);
  window.removeEventListener("popstate", onPop);
  if (S.histPushed) { S.histPushed = false; try { if (history.state && history.state.dcVisitMap) history.back(); } catch { /* なし */ } }
  saveLast(); // 閉じる前の状態を覚える
  if (S.meWatch != null) { navigator.geolocation.clearWatch(S.meWatch); S.meWatch = null; }
  if (S.ro) { S.ro.disconnect(); S.ro = null; }
  if (S.map) { S.map.remove(); S.map = null; }
  S.meMarker = null; S.layer = null;
  document.body.classList.remove("vm-open");
  setTimeout(() => window.dispatchEvent(new Event("dc-vm-closed")), 0); // 閉じるのを待っていた新版への切り替え用
  const root = S.root; S.root = null;
  if (root) root.remove();
}
