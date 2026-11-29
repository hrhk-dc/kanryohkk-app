// 住所 ⇄ 座標（OpenStreetMap の Nominatim）。Google は呼ばない
// 利用の決まり：識別できる User-Agent を付ける、1秒に1回まで（呼び出し側の回数制限と当日キャッシュで抑える）
const NOMINATIM = "https://nominatim.openstreetmap.org";
const UA = "dc-maplist/1.0 (kanryohkk-app)";

const clean = (s) => String(s || "").replace(/^日本[、,]\s*/, "").replace(/^〒?\s*\d{3}-?\d{4}\s*/, "").trim();

async function getJson(url, fetchImpl = fetch) {
  const r = await fetchImpl(url, { headers: { "User-Agent": UA, "Accept-Language": "ja" } });
  if (!r.ok) throw Object.assign(new Error(`Nominatim ${r.status}`), { status: r.status });
  return r.json();
}

// 住所・町名 → 座標と範囲（見つからなければ null）
export async function geocodeOsm(q, fetchImpl = fetch) {
  const j = await getJson(`${NOMINATIM}/search?format=jsonv2&limit=1&countrycodes=jp&accept-language=ja&q=${encodeURIComponent(q)}`, fetchImpl);
  const hit = Array.isArray(j) ? j[0] : null;
  if (!hit) return null;
  const bb = Array.isArray(hit.boundingbox) ? hit.boundingbox.map(Number) : null; // [南, 北, 西, 東]
  return {
    lat: Number(hit.lat),
    lng: Number(hit.lon),
    label: clean(hit.display_name) || q,
    viewport: bb && bb.length === 4 && bb.every(Number.isFinite)
      ? { south: bb[0], north: bb[1], west: bb[2], east: bb[3] }
      : null,
  };
}

// 座標 → 付近の地名（現在地の表示）
export async function reverseLabelOsm(lat, lng, fetchImpl = fetch) {
  const j = await getJson(`${NOMINATIM}/reverse?format=jsonv2&zoom=16&accept-language=ja&lat=${lat}&lon=${lng}`, fetchImpl);
  return clean(j?.display_name);
}

// 都道府県コード（ISO3166-2 の JP-01〜47）→ 名前。東京都などは Nominatim が state を返さず、コードだけのことがある
const PREFS = "北海道,青森県,岩手県,宮城県,秋田県,山形県,福島県,茨城県,栃木県,群馬県,埼玉県,千葉県,東京都,神奈川県,新潟県,富山県,石川県,福井県,山梨県,長野県,岐阜県,静岡県,愛知県,三重県,滋賀県,京都府,大阪府,兵庫県,奈良県,和歌山県,鳥取県,島根県,岡山県,広島県,山口県,徳島県,香川県,愛媛県,高知県,福岡県,佐賀県,長崎県,熊本県,大分県,宮崎県,鹿児島県,沖縄県".split(",");
export const prefOfIso = (code) => { const m = String(code || "").match(/^JP-(\d{2})$/); return m ? PREFS[Number(m[1]) - 1] || "" : ""; };

// 座標 → 都道府県・市・区・町（店の住所の項目に使う）
export async function reverseAddressOsm(lat, lng, fetchImpl = fetch) {
  const j = await getJson(`${NOMINATIM}/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=ja&lat=${lat}&lon=${lng}`, fetchImpl);
  const a = j?.address || {};
  const prefecture = a.state || a.province || prefOfIso(a["ISO3166-2-lvl4"]);
  const city = a.city || a.town || a.village || a.municipality || a.county || "";
  const ward = a.city_district || a.borough || (a.city && a.suburb) || "";
  // 町名：区として使った suburb は、町名に重ねない（「大阪市北区北区」にしない）
  const town = [a.quarter, a.neighbourhood, a.suburb !== ward ? a.suburb : "", a.administrative, a.hamlet].find((x) => x && x !== ward && x !== city) || "";
  return { prefecture, city: ward ? (a.city || "") : city, ward, town, display: clean(j?.display_name) };
}
