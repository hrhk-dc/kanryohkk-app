// Overpass（地図データの公開サーバー）が全部落ちているときだけ使う予備の経路。
// Nominatim（OpenStreetMap の検索）で、業種ごとに範囲の中の店を取り、Overpass と同じ形（タグつきの要素）にそろえる。
// 利用は1秒に1回まで（公開サーバーの決まり）なので、順に間をあけて呼ぶ。件数は Overpass より少なくなる。
import { distanceM } from "./osm.js";

export const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const UA = "dc-report-app/1.0 (maplist fallback)";
// 検索の言葉（Nominatim の「施設の種類」）
export const NOMINATIM_TERMS = ["restaurant", "cafe", "bar", "pub", "fast food", "bakery", "hairdresser", "beauty salon", "dentist", "clinic", "doctors", "laundry", "supermarket", "convenience store", "florist", "gym"];

export function bboxOfArea({ center, radius, bbox }) {
  if (bbox) return { south: bbox.south, west: bbox.west, north: bbox.north, east: bbox.east };
  const dLat = (radius || 1000) / 111320;
  const dLng = (radius || 1000) / (111320 * Math.cos((center.lat * Math.PI) / 180));
  return { south: center.lat - dLat, north: center.lat + dLat, west: center.lng - dLng, east: center.lng + dLng };
}

// Nominatim の1件 → Overpass の要素の形
export function elementOfPlace(p) {
  const lat = Number(p.lat), lon = Number(p.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !p.osm_id) return null;
  const type = p.osm_type === "node" || p.osm_type === "way" || p.osm_type === "relation" ? p.osm_type : null;
  if (!type) return null;
  const tags = { ...(p.extratags || {}), name: p.name || (p.namedetails && p.namedetails.name) || "" };
  if (p.category) tags[p.category] = p.type;
  return { type, id: p.osm_id, lat, lon, tags };
}

export async function nominatimElements(area, fetchImpl = fetch, { gapMs = 1100, terms = NOMINATIM_TERMS } = {}) {
  const b = bboxOfArea(area);
  const out = [];
  let ok = 0;
  for (let i = 0; i < terms.length; i++) {
    if (i) await new Promise((r) => setTimeout(r, gapMs));
    const url = `${NOMINATIM_URL}?format=jsonv2&q=${encodeURIComponent(terms[i])}&viewbox=${b.west},${b.north},${b.east},${b.south}&bounded=1&limit=40&extratags=1&namedetails=1&accept-language=ja`;
    try {
      const r = await fetchImpl(url, { headers: { "User-Agent": UA }, signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined });
      if (!r.ok) continue;
      const j = await r.json();
      if (!Array.isArray(j)) continue;
      ok++;
      for (const p of j) {
        const el = elementOfPlace(p);
        if (!el) continue;
        if (area.radius && area.center && distanceM(area.center, { lat: el.lat, lng: el.lon }) > area.radius * 1.02) continue;
        out.push(el);
      }
    } catch { /* この言葉は飛ばして続ける */ }
  }
  if (!ok) throw Object.assign(new Error("Nominatim 取得できず"), { reason: "NOMINATIM", detail: "nominatim:取得できず" });
  return out;
}
