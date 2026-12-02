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
    kind: hit.addresstype || hit.type || "", // どこまで細かいか（city・quarter・building など）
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

// 都道府県コード（OpenStreetMap の ISO3166-2。日本では state が返らず、これだけが返ることが多い）→ 名前
const JP_PREF = ["北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県", "茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県", "新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県", "岐阜県", "静岡県", "愛知県", "三重県", "滋賀県", "京都府", "大阪府", "兵庫県", "奈良県", "和歌山県", "鳥取県", "島根県", "岡山県", "広島県", "山口県", "徳島県", "香川県", "愛媛県", "高知県", "福岡県", "佐賀県", "長崎県", "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県"];
export const prefectureOfIso = (code) => { const m = /^JP-(\d{2})$/.exec(String(code || "")); return m ? (JP_PREF[Number(m[1]) - 1] || "") : ""; };
export const prefOfIso = prefectureOfIso; // 別名（lib/nominatim.test.mjs が使う）

// 座標 → 都道府県・市・区・町・番地（店の住所の項目に使う）。
// 注意：表示名（display_name）や POI の名前（tourism・shop など）は、近くの別の店の名前が入るので使わない
export async function reverseAddressOsm(lat, lng, fetchImpl = fetch) {
  const j = await getJson(`${NOMINATIM}/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=ja&lat=${lat}&lon=${lng}`, fetchImpl);
  const a = j?.address || {};
  const prefecture = a.state || a.province || prefectureOfIso(a["ISO3166-2-lvl4"]) || "";
  const city = a.city || a.town || a.village || a.municipality || a.county || "";
  const wardFromSuburb = !(a.city_district || a.borough) && !!(a.city && a.suburb); // 区の印が無く、suburb が区のとき
  const ward = a.city_district || a.borough || (a.city && a.suburb) || "";
  // 町・丁目：丁目（neighbourhood）が町（quarter）を含むときは丁目だけ、含まないときは町＋丁目
  const q = a.quarter || a.administrative || "";
  const nb = a.neighbourhood || "";
  let town = nb ? (q && !nb.includes(q) ? q + nb : nb) : (q || (!wardFromSuburb ? a.suburb : "") || a.hamlet || "");
  if (town === ward || town === (a.city || city)) town = ""; // 区・市の名前を、町名に重ねない（「大阪市北区北区」にしない）
  return {
    prefecture,
    city: ward ? (a.city || "") : city,
    ward,
    town,
    houseNumber: a.house_number || "",
    postcode: a.postcode || "",
    display: clean(j?.display_name),
  };
}
