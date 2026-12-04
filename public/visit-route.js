// 予定の地図：並び順の計算（通信しない・純粋な関数だけ）
// 距離は直線距離（緯度経度から計算）。道路の距離ではないので「目安」として使う。

/** 2点の直線距離（m） */
export function distM(a, b) {
  const R = 6371000, rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 出発点（任意）から、順番どおりに回ったときの合計距離（m） */
export function pathLen(pts, order, start = null) {
  let sum = 0;
  let prev = start;
  for (const i of order) {
    if (prev) sum += distM(prev, pts[i]);
    prev = pts[i];
  }
  return sum;
}

/** 近い順：出発点からの距離が短い順（出発点がなければ元の順のまま） */
export function nearOrder(pts, start) {
  const idx = pts.map((_, i) => i);
  if (!start) return idx;
  return idx.sort((a, b) => distM(start, pts[a]) - distM(start, pts[b]) || a - b);
}

// いちばん近い店へ順に進む（最近傍法）
function greedy(pts, first, start) {
  const left = new Set(pts.map((_, i) => i));
  const order = [];
  let cur = start;
  if (first != null) { order.push(first); left.delete(first); cur = pts[first]; }
  while (left.size) {
    let best = -1, bd = Infinity;
    for (const i of left) {
      const d = distM(cur, pts[i]);
      if (d < bd || (d === bd && i < best)) { bd = d; best = i; }
    }
    order.push(best); left.delete(best); cur = pts[best];
  }
  return order;
}

// 2-opt：途中の区間を逆向きにして短くなるなら入れ替える（線の交差をほどく）
function twoOpt(pts, order, start) {
  let best = order.slice();
  let bestLen = pathLen(pts, best, start);
  let improved = true, guard = 0;
  while (improved && guard++ < 50) {
    improved = false;
    for (let i = 0; i < best.length - 1; i++) {
      for (let k = i + 1; k < best.length; k++) {
        const cand = best.slice(0, i).concat(best.slice(i, k + 1).reverse(), best.slice(k + 1));
        const len = pathLen(pts, cand, start);
        if (len + 0.5 < bestLen) { best = cand; bestLen = len; improved = true; }
      }
    }
  }
  return best;
}

/**
 * ルート順：回る順番を、合計の移動が短くなるように決める（戻ってこない片道）。
 * 出発点（現在地）があれば、そこから始める。無ければ、どの店から始めると一番短いかも選ぶ。
 * @param {{lat:number,lng:number}[]} pts 店の位置
 * @param {{lat:number,lng:number}|null} start 出発点
 * @returns {number[]} pts の番号を回る順に並べたもの
 */
export function routeOrder(pts, start = null) {
  const n = pts.length;
  if (n <= 1) return pts.map((_, i) => i);
  let order;
  if (start) {
    order = greedy(pts, null, start);
  } else {
    let bestLen = Infinity;
    for (let f = 0; f < n; f++) {
      const o = greedy(pts, f, null);
      const len = pathLen(pts, o, null);
      if (len < bestLen) { bestLen = len; order = o; }
    }
  }
  return twoOpt(pts, order, start);
}

/** 距離の表示（850m・1.2km・12km） */
export function fmtDist(m) {
  if (!Number.isFinite(m)) return "";
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)}m`;
  if (m < 10000) return `${(m / 1000).toFixed(1)}km`;
  return `${Math.round(m / 1000)}km`;
}

/** Googleマップの長いURLから座標を読む（通信しない）。読めなければ null */
export function coordsFromMapsUrl(u, loose = false) {
  let url;
  try { url = new URL(u); } catch { return null; }
  if (!/(^|\.)google\.[a-z.]+$/i.test(url.hostname)) return null; // 短縮リンクは座標を含まない
  const dec = (() => { try { return decodeURIComponent(u); } catch { return u; } })();
  const num = /(-?\d+\.\d+)/.source;
  const pin = dec.match(new RegExp(`!3d${num}!4d${num}`));
  const at = dec.match(new RegExp(`@${num},${num}`));
  const q = url.searchParams.get("q") || url.searchParams.get("query") || url.searchParams.get("destination") || "";
  const qll = q.match(new RegExp(`^\\s*${num}\\s*,\\s*${num}`));
  const pll = ["ll", "sll", "center"].map((k) => (url.searchParams.get(k) || "").match(new RegExp(`^\\s*${num}\\s*,\\s*${num}`))).find(Boolean);
  // @ や ll・sll・center は地図の表示の中心で、店の場所ではない（町の真ん中・学校の上に立ってしまう）。店そのものの座標だけ使う
  const m = pin || qll || (loose ? at || pll : null); // loose：表示の中心も使う（おおよその位置）
  if (!m) return null;
  const lat = parseFloat(m[1]), lng = parseFloat(m[2]);
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return null;
  return { lat, lng };
}

/** 回る順のGoogleマップ（ナビ）のURL。出発は現在地（Googleマップ側が決める）。経由地は9か所まで */
export function navUrl(pts) {
  if (!pts.length) return "";
  const ll = (p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
  const stops = pts.slice(0, 10);
  const u = new URL("https://www.google.com/maps/dir/");
  u.searchParams.set("api", "1");
  u.searchParams.set("destination", ll(stops[stops.length - 1]));
  if (stops.length > 1) u.searchParams.set("waypoints", stops.slice(0, -1).map(ll).join("|"));
  return u.toString();
}

/** 片指ズーム（ダブルタップして、2回目で指を離さずドラッグ）。上へ動かすと拡大、下へ動かすと縮小。
 *  startY：2回目のタップを置いた高さ、y：今の指の高さ。画面の PERPX ピクセルでズーム1段 */
export const ONE_FINGER_PX_PER_ZOOM = 110;
export function oneFingerZoom(startZoom, startY, y, min = 5, max = 19) {
  const z = startZoom + (startY - y) / ONE_FINGER_PX_PER_ZOOM;
  return Math.min(max, Math.max(min, Math.round(z * 100) / 100));
}
