// 座標から「◯丁目◯番◯号」まで、無料のデータで補う（/api/maps-info が使う）。
//  - 番地・号：OpenStreetMap の、座標のすぐ近く（30m以内）の建物・住所の点（addr:block_number＝番、addr:housenumber＝号）
//  - 町・丁目：その点の addr:quarter・addr:neighbourhood → 無ければ Nominatim の町名 → 無ければ国土地理院の逆ジオ（町丁目）
// 近くの建物の番地なので、隣の建物の番地のこともある。画面では「推定」として出す。
export const ADDR_RADIUS = 30;
const GSI_REV = "https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress";

// Overpass の問い合わせに足す行（住所の付いた点・建物）
export function addrQueryLines(lat, lng, r = ADDR_RADIUS) {
  return `  nwr["addr:housenumber"](around:${r},${lat},${lng});\n  nwr["addr:block_number"](around:${r},${lat},${lng});\n`;
}
// 店の問い合わせ（overpassQuery の結果）に、住所の行を足す
export function withAddrLines(query, lat, lng, r = ADDR_RADIUS) {
  return query.replace(/\);\s*out center tags;\s*$/, `${addrQueryLines(lat, lng, r)});\nout center tags;`);
}

// 番・号：「2」と「3」→「2-3」。号だけ・番だけならそのまま
export function numberOfTags(t = {}) {
  const b = String(t["addr:block_number"] || "").trim();
  const h = String(t["addr:housenumber"] || "").trim();
  if (b && h && !h.startsWith(b + "-") && h !== b) return `${b}-${h}`;
  return h || b;
}
// 町・丁目（OSM の印から）
export function townOfTags(t = {}) {
  const q = String(t["addr:quarter"] || t["addr:suburb"] || "").trim();
  const nb = String(t["addr:neighbourhood"] || "").trim();
  if (!nb) return q;
  return q && !nb.includes(q) ? q + nb : nb;
}

const distM = (a, b) => {
  const R = 6371000, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
// 一番近い、番地の付いた点・建物（maxM より遠ければ null）
export function nearestAddress(elements, lat, lng, maxM = ADDR_RADIUS) {
  let best = null;
  for (const el of elements || []) {
    const t = el.tags || {};
    if (!numberOfTags(t)) continue;
    const p = el.center ? { lat: el.center.lat, lng: el.center.lon } : (el.lat != null ? { lat: el.lat, lng: el.lon } : null);
    if (!p) continue;
    const d = distM({ lat, lng }, p);
    if (d <= maxM && (!best || d < best.dist)) best = { tags: t, dist: Math.round(d) };
  }
  return best;
}

// 国土地理院の逆ジオ：座標 → 町丁目（例「中央一丁目」）。取れなければ ""
export async function gsiReverseTown(lat, lng, fetchImpl = fetch) {
  const r = await fetchImpl(`${GSI_REV}?lat=${lat}&lon=${lng}`);
  if (!r.ok) throw new Error(`GSI ${r.status}`);
  const j = await r.json();
  return String(j?.results?.lv01Nm || "").replace(/^[-－\s]+$/, "").trim();
}

// 住所に番地（数字）が入っているか
export const hasNumber = (s) => /[0-9０-９]/.test(String(s || "").replace(/^〒?\s*\d{3}-?\d{4}/, "").replace(/[0-9０-９一二三四五六七八九十〇]+丁目/, ""));

// 県・市・区（rev）＋町・丁目＋番・号 をつなげる。番地が取れなければ null
export function detailAddress({ rev, near, gsiTown = "" }) {
  if (!near) return null;
  const r = rev || {};
  const no = numberOfTags(near.tags);
  if (!no || !(r.prefecture || r.city)) return null;
  const town = townOfTags(near.tags) || r.town || gsiTown || "";
  if (!town) return null; // 町名が分からない番地は、どこの番地か分からないので使わない
  return { address: [r.prefecture, r.city, r.ward, town, no].filter(Boolean).join(""), dist: near.dist };
}
