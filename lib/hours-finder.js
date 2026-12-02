// 営業時間を、無料の地図データ（OpenStreetMap）から広く探す
//  - 周りの問い合わせ（Overpass）に「名前と営業時間（またはサイト）がある場所」を種類を問わず足す（店の一覧に無い種類の店も拾う）
//  - それでも無ければ、Nominatim で店名を座標の近く（約400m四方）に限って探す（extratags に営業時間・サイトが入る）
//  - 店名が合う場所だけを使う（別の店の営業時間は入れない）
import { parseOpeningHours, hoursText, altNamesOf, websiteOf, contactOf } from "./osm.js";
import { sameShopName, distanceM } from "./maps-lookup.js";

const NOMINATIM = "https://nominatim.openstreetmap.org";
const UA = "dc-maplist/1.0 (kanryohkk-app)";

// 周りの問い合わせに足す行（名前があって、営業時間かサイトがあるもの）
export function infoQueryLines(lat, lng, r) {
  const at = `(around:${Math.round(r)},${lat},${lng})`;
  return `  nwr["name"]["opening_hours"]${at};\n  nwr["name"]["website"]${at};\n  nwr["name"]["contact:website"]${at};\n`;
}
export function withInfoLines(query, lat, lng, r) {
  return query.replace(/\);\s*out center tags;\s*$/, `${infoQueryLines(lat, lng, r)});\nout center tags;`);
}

// OSM の opening_hours → 画面の文字。曜日の形に読めないときは、書かれているそのままを入れる（空にしない）
export function hoursOfTags(tags = {}) {
  const raw = String(tags.opening_hours || "").trim();
  if (!raw) return "";
  const h = parseOpeningHours(raw);
  if (!h || Object.values(h).every((v) => v === "時間不明")) return raw;
  return hoursText(h);
}

const latOf = (el) => el.lat ?? el.center?.lat;
const lngOf = (el) => el.lon ?? el.center?.lon;

// 名前が合う場所を選ぶ（営業時間がある方 → 近い方）。合うものが無ければ null
export function findNamedPlace(elements, name, lat, lng, maxM = 400) {
  if (!name) return null;
  const hits = [];
  for (const el of elements || []) {
    const tags = el.tags || {};
    const nm = String(tags.name || "").trim();
    if (!nm) continue;
    if (![nm, ...altNamesOf(tags, nm)].some((n) => sameShopName(name, n))) continue;
    const la = latOf(el), ln = lngOf(el);
    const d = typeof la === "number" && typeof ln === "number" && lat != null ? distanceM({ lat, lng }, { lat: la, lng: ln }) : 0;
    if (d > maxM) continue;
    hits.push({ el, tags, d, has: tags.opening_hours ? 0 : 1 });
  }
  hits.sort((a, b) => a.has - b.has || a.d - b.d);
  return hits[0] || null;
}

// 場所の印から、営業時間・サイト・電話を取り出す
export function infoOfPlace(p) {
  if (!p) return { hours: "", website: "", phone: "" };
  return { hours: hoursOfTags(p.tags), website: websiteOf(p.tags), phone: contactOf(p.tags).phone };
}

// Nominatim で店名を座標の近くに限って探す（無料。1秒に1回まで：呼ぶ側で間を空ける）
export async function nominatimNamedPlace(name, lat, lng, fetchImpl = fetch, half = 0.004) {
  const vb = [lng - half, lat + half, lng + half, lat - half].map((x) => x.toFixed(6)).join(",");
  const url = `${NOMINATIM}/search?format=jsonv2&limit=5&countrycodes=jp&accept-language=ja&extratags=1&namedetails=1&bounded=1&viewbox=${vb}&q=${encodeURIComponent(name)}`;
  const r = await fetchImpl(url, { headers: { "User-Agent": UA, "Accept-Language": "ja" } });
  if (!r.ok) throw Object.assign(new Error(`Nominatim ${r.status}`), { status: r.status });
  const j = await r.json();
  const els = (Array.isArray(j) ? j : []).map((x) => ({
    lat: Number(x.lat), lon: Number(x.lon),
    tags: { ...(x.extratags || {}), ...(x.namedetails || {}), name: (x.namedetails && x.namedetails.name) || x.name || "" },
  }));
  const p = findNamedPlace(els, name, lat, lng, 600);
  return infoOfPlace(p);
}
