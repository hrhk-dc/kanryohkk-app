// Googleマップのリンクから店の情報を読み取るときの、通信しない部分（URLの読み取り・店の照合・業種の決め方）。
// /api/maps-info（functions/api/maps-info.js）が使う。
import { INDUSTRIES, classifyIndustry } from "../public/industry.js";
import { CHAIN_LIST, normChainName } from "./chain-list.js";

// ---------- URL → 店名・座標 ----------
// Googleマップの長いURLから、店名・座標を取り出す（通信はしない）。
// 取れるもの：/maps/place/店名/…・/maps/search/店名/…・?q=店名・?query=店名、座標は !3d…!4d…（ピンの位置）→ @緯度,経度（地図の中心）→ q=緯度,経度 の順
export function parseMapsUrl(u) {
  const out = {};
  const url = new URL(u);
  const decode = (s) => {
    let n = String(s).replace(/\+/g, " ");
    for (let k = 0; k < 2 && /%[0-9A-F]{2}/i.test(n); k++) { try { n = decodeURIComponent(n); } catch { break; } }
    return n.trim();
  };
  // nameFrom："place"（店のページ。店名だけ）／"query"（検索の形。「店名 住所」のように住所が混ざることがある）
  const place = url.pathname.match(/\/maps\/(place|search)\/([^/@]+)/);
  if (place) {
    const n = decode(place[2]);
    if (n && !/^-?\d+\.\d+\s*,\s*-?\d+\.\d+$/.test(n)) { out.name = n; out.nameFrom = place[1] === "place" ? "place" : "query"; }
  }
  const dec = (() => { try { return decodeURIComponent(u); } catch { return u; } })();
  const pin = dec.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  const at = dec.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  const q = url.searchParams.get("q") || url.searchParams.get("query") || "";
  const qll = q.match(/^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
  const ll = pin || at || qll;
  if (ll) { out.lat = parseFloat(ll[1]); out.lng = parseFloat(ll[2]); }
  if (!out.name && q && !qll && !/^\s*place_id:/i.test(q)) { out.name = q.trim(); out.nameFrom = "query"; }
  return out;
}

// ---------- 店の照合 ----------
const norm = (s) => String(s || "").normalize("NFKC").toLowerCase().replace(/[\s・･\-‐ー_()（）\[\]【】「」『』.,、。]/g, "");
const firstToken = (s) => String(s || "").normalize("NFKC").trim().split(/\s+/)[0] || "";

export function distanceM(a, b) {
  const R = 6371000, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// 同じ店か：店名が（空白・記号・全角半角を除いて）同じ・どちらかを含む・チェーン名（最初の語）が同じ
export function sameShopName(googleName, osmName) {
  const a = norm(googleName), b = norm(osmName);
  if (!a || !b) return false;
  if (a === b) return true;
  if (b.length >= 2 && a.includes(b)) return true;
  if (a.length >= 2 && b.includes(a)) return true;
  // チェーン名（最初の語）が同じ。ただし「寿司」「カフェ」のような一般的な言葉（業種の言葉）は、別の店でも同じになるので使わない
  const first = firstToken(googleName);
  const tok = norm(first);
  return tok.length >= 2 && !classifyIndustry("", first) && b.includes(tok);
}

// 周りの店（OSM）から、リンクの店を選ぶ。
// 店名が合う店だけを選ぶ（合う店が複数なら、座標に近い方）。店名が合わないときに「近い別の店」を選ぶと、別の店の業種・電話・営業時間が入ってしまうので、しない。
// 店名がリンクに無いときだけ、ごく近い（25m以内）1店を選ぶ。
export function pickShop(shops, name, lat, lng) {
  if (!shops || !shops.length) return null;
  const withDist = (s) => ({ s, d: lat == null ? 0 : distanceM({ lat, lng }, s) });
  if (norm(name)) {
    const hit = shops.filter((s) => sameShopName(name, s.name)).map(withDist).sort((x, y) => x.d - y.d)[0];
    return hit ? hit.s : null;
  }
  if (lat == null) return null;
  const near = shops.map(withDist).sort((x, y) => x.d - y.d)[0];
  return near && near.d <= 25 ? near.s : null;
}

// ---------- 業種 ----------
// チェーン店の名前の一覧（lib/chain-list.js。業種ごと）から、フォームの業種の値を引く
const CHAIN_GROUP_TO_INDUSTRY = {
  "飲食店": "飲食店", "美容室・ネイル・エステ": "美容院", "理容室": "美容院", "整体・リラク": "整体・整骨院", "アパレル": "アパレル",
  "不動産": "不動産", "住宅・建築": "建築・土木", "教室・スクール": "その他", "清掃・クリーニング": "その他", "日用品・その他（念のため）": "その他",
};
// 短い名前（2文字）は、他の店の名前の一部と間違えやすいので、店名の最初の語と同じときだけ使う。長いものから順に比べる
const CHAIN_NAMES = CHAIN_LIST
  .flatMap(([group, names]) => names.map((nm) => [normChainName(nm), CHAIN_GROUP_TO_INDUSTRY[group] || ""]))
  .filter(([nm, ind]) => ind && nm.length >= 2 && (nm.length > 3 || /[^\x00-\x7f]/.test(nm)))
  .sort((a, b) => b[0].length - a[0].length);
export function industryOfChainName(name) {
  const full = normChainName(name);
  const first = normChainName(firstToken(name));
  for (const [nm, ind] of CHAIN_NAMES) {
    if (nm.length >= 3 ? full.includes(nm) : first === nm) return ind;
  }
  return "";
}

// フォームの「業種」欄の選択肢（INDUSTRIES）に合う値にする。
// 1) OSM の店が見つかった → その店の細かいジャンル（寿司・割烹 など）から大きなくくりに（detail に細かいジャンルを残す）
// 2) 見つからない → チェーン店の名前（スターバックス・一蘭…）から
// 3) それも違う → 店名の言葉（寿司・ラーメン・美容室…）から。決まらなければ ""（手で選んでもらう）
export function industryOfLookup(shop, name) {
  if (shop && shop.industry) {
    const c = classifyIndustry(shop.industry, shop.name || name);
    if (INDUSTRIES.includes(c)) return { category: c, detail: shop.industry, source: "OpenStreetMap のタグ" };
  }
  const chain = industryOfChainName(name);
  if (chain && INDUSTRIES.includes(chain)) return { category: chain, detail: "", source: "チェーン店の名前から" };
  const byName = classifyIndustry("", name);
  if (byName && INDUSTRIES.includes(byName)) return { category: byName, detail: "", source: "店名の言葉から" };
  return { category: "", detail: "", source: "" };
}
