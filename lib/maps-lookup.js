// Googleマップのリンクから店の情報を読み取るときの、通信しない部分（URLの読み取り・店の照合・業種の決め方）。
// /api/maps-info（functions/api/maps-info.js）が使う。
import { INDUSTRIES, classifyIndustry } from "../public/industry.js";
import { CHAIN_LIST, normChainName } from "./chain-list.js";
import { numberOfTags } from "./house-number.js";

// ---------- 文字の正規化 ----------
// Google の住所は、ハイフンが ASCII の「-」でなく ‐（U+2010）・‑（U+2011）・−（U+2212）・–（U+2013）などのことがある。
// また「〒 335-0005」（〒の後ろに空白）・「〒335-0005埼玉県…」（住所と続けて書く）もある。どれも同じ形にそろえる
export function normText(text) {
  return String(text || "")
    .normalize("NFKC")
    .replace(/[\u2010-\u2015\u2212\uFF0D]/g, "-")        // ハイフンに見えるもの → ASCII の「-」
    .replace(/(\d)ー(?=\d)/g, "$1-")                      // 数字のあいだの長音「ー」も
    .replace(/郵便番号\s*[:：]?\s*/g, "〒")                 // 「郵便番号335-0005」→「〒335-0005」
    .replace(/〒\s+(?=\d)/g, "〒")                         // 〒と数字のあいだの空白
    .replace(/(〒\d{3}-?\d{4})(?=[^\s\d,、，])/g, "$1 ")  // 郵便番号と住所が続けて書かれているとき、あいだに空白
    .replace(/(^|[\s,、，])(\d{3}-\d{4})(?=[^\s\d,、，])/g, "$1$2 ");
}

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
  // 古い形のリンク（maps.google.com/maps?q=店名&ll=緯度,経度）の ll・sll・center も座標として読む
  const pll = ["ll", "sll", "center"].map((k) => (url.searchParams.get(k) || "").match(/^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/)).find(Boolean);
  const ll = pin || qll || at || pll;
  if (ll) { out.lat = parseFloat(ll[1]); out.lng = parseFloat(ll[2]); }
  // @ や ll・sll・center は「地図の表示の中心」で、店の場所ではない（町の真ん中・学校などの上になる）。店そのものの座標は !3d!4d と q=緯度,経度 だけ
  out.exactLl = !!(pin || qll);
  if (!out.name && q && !qll && !/^\s*place_id:/i.test(q)) { out.name = q.trim(); out.nameFrom = "query"; }
  // 店名に住所（郵便番号つき）が混ざることがある（検索の形も、店のページの名前欄も）。住所の部分は店名から外し、addressHint に分ける
  if (out.name) {
    const sp = splitNameAndAddress(out.name);
    out.name = sp.name;
    if (sp.address) out.addressHint = sp.address;
  }
  // 名前欄が住所だけ（郵便番号など）で店名が取れなかったら、URLのほかの場所（パスの各部分・各パラメータ）から店名を探す。
  // それでも無ければ、リンクの中にチェーン店の名前があれば、それを店名にする（推定）
  if (!out.name) {
    for (const c of nameCandidates(url)) {
      const sp = splitNameAndAddress(c);
      if (sp.name && isNameLike(sp.name)) { out.name = sp.name; out.nameFrom = "scan"; if (sp.address && !out.addressHint) out.addressHint = sp.address; break; }
    }
  }
  if (!out.name) {
    const ch = chainNameInText(dec);
    if (ch) { out.name = ch; out.nameFrom = "scan"; }
  }
  return out;
}

// ---------- URLの中から店名の候補を集める ----------
const CJK = /[\u3040-\u30ff\u3400-\u9fff]/;
const SKIP_PARAM = /^(ll|sll|center|ftid|g_ep|entry|utm_.*|hl|gl|coh|lucs|shorturl|authuser|ved|sa|ei|zoom|z|t|output|source)$/i;
function nameCandidates(url) {
  const list = [];
  const add = (s) => {
    let n = String(s).replace(/\+/g, " ");
    for (let k = 0; k < 2 && /%[0-9A-F]{2}/i.test(n); k++) { try { n = decodeURIComponent(n); } catch { break; } }
    n = normText(n).trim();
    if (n && CJK.test(n) && n.length <= 80) list.push(n);
  };
  for (const seg of url.pathname.split("/")) if (seg && !seg.startsWith("@") && !/^data=/.test(seg)) add(seg);
  for (const [k, v] of url.searchParams) if (!SKIP_PARAM.test(k)) add(v);
  return list;
}
// 店名らしいか：文字（かな・漢字・英字）を含み、住所・郵便番号・座標ではない
function isNameLike(n) {
  const t = normText(n);
  if (!t || !/[A-Za-z\u3040-\u30ff\u3400-\u9fff]/.test(t)) return false;
  if (/〒|^\d{3}-\d{4}$/.test(t)) return false;
  return !isStrongAddress(t);
}

// ---------- 文章の中のチェーン店の名前 ----------
// 日本語の名前は3文字以上、英字は6文字以上のものだけ（短い名前は、ほかの語の一部に当たりやすい）。長い名前を先に当てる
const CHAIN_SURFACES = CHAIN_LIST
  .flatMap(([, names]) => names.map((nm) => [nm, normChainName(nm)]))
  .filter(([, k]) => (/[^\x00-\x7f]/.test(k) ? k.length >= 3 : k.length >= 6))
  .sort((a, b) => b[1].length - a[1].length);
export function chainNameInText(text) {
  const k = normChainName(text);
  const hit = CHAIN_SURFACES.find(([, nm]) => k.includes(nm));
  return hit ? hit[0] : "";
}

// ---------- 店名と住所を分ける ----------
// 検索の形のリンクは「店名 住所」（空白区切り）、店のページは「店名, 住所」（カンマ区切り）のことがある。店名と住所に分ける
const PREF = "北海道|東京都|京都府|大阪府|[^\\s]{2,3}県";
const POSTAL = /^〒?\d{3}-?\d{4}$/;
const NAME_LIKE_END = /(店|所|館|院|堂|園|場|前)$/; // 「渋谷区役所」「渋谷駅前」のような店名は、住所にしない
function looksLikeAddress(tok) {
  if (POSTAL.test(tok)) return true;
  if (new RegExp(`^(${PREF})`).test(tok)) return true;
  if (/[0-9０-９]/.test(tok) && /(丁目|番地|番|号|[-‐－ー][0-9０-９])/.test(tok)) return true;
  if (/^[^\s]{1,8}[市区郡町村]/.test(tok) && !NAME_LIKE_END.test(tok)) return true;
  return false;
}
// 先頭にあっても住所と言い切れるもの：郵便番号、「県＋市区町村」で始まる（東京都庁・埼玉県立図書館のような店名は除く）、番地つきの住所
export function isStrongAddress(tok) {
  const t = normText(tok);
  if (POSTAL.test(t)) return true;
  if (new RegExp(`^(${PREF})[^\\s]{1,8}[市区郡町村]`).test(t) && !NAME_LIKE_END.test(t)) return true;
  if (/^[^\s]{1,8}[市区郡町村][^\s]*[0-9０-９]+(丁目|番地|番|号|[-‐－ー][0-9０-９])/.test(t)) return true;
  return false;
}
// 住所のあとに続く、階・部屋・番地のかけら（「3階」「101号室」「1-2-3」）
const ADDR_TAIL = /^([0-9０-９]+(階|F|f|号室|号)|[0-9０-９]+([-‐－ー][0-9０-９]+)+|B[0-9]F?)$/;
// 建物名（「ルーチェビル 3階」など）。住所のあとで、店名の前に付くことがある（店名の語は最低1つ残す）
const BUILDING = /(ビル|ハイツ|マンション|コーポ|タワー|プラザ|ヒルズ|レジデンス|棟|館)$/;

const cleanAddr = (a) => String(a || "").replace(/^〒?\s*\d{3}-?\d{4}\s*/, "").trim(); // 先頭の郵便番号は外す
// 「店名 住所」「店名, 〒… 住所」「〒… 住所 店名」「日本、〒… 住所 店名」のどれでも、店名と住所に分ける。
// 郵便番号や住所は、店名には絶対に入れない（住所だけのリンクは、店名なし・住所だけ）。
export function splitNameAndAddress(text) {
  const r = splitNameAndAddressRaw(text);
  return { name: r.name.replace(/〒/g, "").replace(/\s+/g, " ").trim(), address: r.address }; // 〒の記号だけが残っても、店名にしない
}
const ROOM_OR_BLDG = /(\d+号室?|\d+階|\d+F|コーポ|ハイツ|荘$|マンション|ビル|タワー|ヒルズ|アパート|レジデンス|ハウス|メゾン|パレス|プラザ|センター)/;
function splitNameAndAddressRaw(text) {
  // 「日本、」（国名）は、店名にも住所にも使わない。区切り（空白・カンマ）はそろえて、1語ずつ見る
  const t = normText(text).replace(/(^|[\s,、，])日本[、,，]\s*/g, " ").trim();
  const toks = t.split(/[\s,、，]+/).filter(Boolean);
  if (!toks.length) return { name: "", address: "" };
  if (isStrongAddress(toks[0])) {
    // 住所が先：住所の語が続くあいだが住所。そのあとに残った語が店名
    let j = 1;
    while (j < toks.length && (looksLikeAddress(toks[j]) || ADDR_TAIL.test(toks[j]) || (j < toks.length - 1 && BUILDING.test(toks[j])))) j++;
    // 建物名・部屋番号（「第2コーポ荒井 106号」など）は住所の一部。最後に出てくる建物・部屋の語まで住所に入れ、そのあとを店名にする
    let last = -1;
    for (let k = j; k < toks.length - 1; k++) if (ROOM_OR_BLDG.test(toks[k])) last = k;
    if (last >= 0) j = last + 1;
    const nm = toks.slice(j).join(" ");
    return { name: nm.includes("/") && nm.split("/")[0] ? nm.split("/")[0] : nm, address: cleanAddr(toks.slice(0, j).join("")) };
  }
  // 店名が先：最初の住所の語から後ろが住所
  for (let i = 1; i < toks.length; i++) {
    if (looksLikeAddress(toks[i])) return { name: toks.slice(0, i).join(" "), address: cleanAddr(toks.slice(i).join("")) };
  }
  return { name: toks.join(" "), address: "" };
}
export const splitNameAddress = splitNameAndAddress; // 別名（先に入っていた名前）

// 住所を合わせる：OSM の店の住所が番地だけ（市区町村が無い）なら、座標の住所（県・市・区・町）の後ろに付ける
export function mergeAddress(areaAddr, shopAddr) {
  const a = String(areaAddr || "").trim(), b = String(shopAddr || "").trim();
  if (!b) return a;
  if (!a) return b;
  if (/[都道府県市区町村郡]/.test(b) && b.length >= 4) return b;   // 市区町村まで入っている
  return a.endsWith(b) ? a : a + b;
}

// 住所「東京都渋谷区道玄坂…」→ 都道府県・市・区（住所の文字だけから。フォームの地域の項目用）
export function splitAddress(address) {
  const a = String(address || "").trim();
  const m = a.match(new RegExp(`^(${PREF.replace("[^\\s]", "[^\\s市区町村郡]")})(.*)$`));
  if (!m) return { prefecture: "", city: "", ward: "" };
  const rest = m[2];
  const c = rest.match(/^(.+?[市区町村郡])/);
  const city = c ? c[1] : "";
  const w = city.endsWith("市") ? rest.slice(city.length).match(/^(.+?区)/) : null;
  return { prefecture: m[1], city, ward: w ? w[1] : "" };
}

// ---------- 住所をつなげる ----------
// 取れる範囲で「都道府県＋市・区＋町・丁目＋番地」にする。優先順：
//  1) 見つけた店（OSM。店名が合う店）の住所の印（番地まで入っていれば、これで決まり）。足りない上の部分は座標の住所で補う
//  2) リンクに書かれていた住所（検索の形「店名 住所」）。県が無ければ座標の住所の県を前に付ける
//  3) 座標から引いた住所（rev。表示名や近くの店の名前は使わない）
// guess:true は、座標などから補った（画面で「推定」と出す）
const STARTS_PREF = new RegExp(`^(${PREF})`);
export function composeAddress({ rev, tags, text }) {
  const r = rev || {};
  const fromRev = [r.prefecture, r.city, r.ward, r.town, r.houseNumber].filter(Boolean).join("");
  let own = null;
  if (tags) {
    const t = tags;
    if (t["addr:full"]) {
      const full = String(t["addr:full"]).replace(/^日本[、,\s]*/, "").replace(/^〒?\s*\d{3}-?\d{4}\s*/, "").trim();
      if (full) own = { address: STARTS_PREF.test(full) ? full : (r.prefecture || "") + full, hasNo: /[0-9０-９]/.test(full) };
    } else {
      const pref = t["addr:province"] || t["addr:state"] || t["addr:prefecture"] || r.prefecture || "";
      const city = t["addr:city"] || [r.city, r.ward].filter(Boolean).join("");
      const area = t["addr:suburb"] || t["addr:quarter"] || t["addr:neighbourhood"] || t["addr:district"] || r.town || "";
      const no = numberOfTags(t); // 番（block_number）と号（housenumber）の両方があれば「番-号」
      const hasOwn = !!(t["addr:city"] || t["addr:suburb"] || t["addr:quarter"] || t["addr:neighbourhood"] || t["addr:district"] || no);
      const joined = [pref, city, area, no].filter(Boolean).join("");
      if (hasOwn && joined) own = { address: joined, hasNo: !!no };
    }
  }
  if (own && own.hasNo) return { address: own.address, source: "OpenStreetMap の店のデータ", guess: false };
  const txt = String(text || "").replace(/^〒?\s*\d{3}-?\d{4}\s*/, "").trim();
  if (txt) {
    const address = STARTS_PREF.test(txt) ? txt : `${r.prefecture || ""}${txt}`;
    return { address, source: "リンクに書かれていた住所", guess: false };
  }
  if (own) return { address: own.address, source: "OpenStreetMap の店のデータ（番地は座標から補った）", guess: true };
  if (fromRev) return { address: fromRev, source: "座標から引いた住所", guess: true };
  return { address: "", source: "", guess: false };
}

// ---------- 店名を決める ----------
// 店名：リンクの店名（住所が混ざっていたら除く）。検索の形のリンクは、見つけた店（OSM。店名が合う店）の名前にする。
// リンクに店名が無いときだけ、座標のすぐ近く（25m以内）の店の名前を、推定で入れる。名前が違う近くの店は使わない。
// guess:true は、整えた・補った（画面で「推定」と出す）
const stripPostal = (n) => normText(n).replace(/〒\s*\d{3}-?\d{4}/g, "").replace(/(^|\s)\d{3}-\d{4}(?=\s|$)/g, "$1").replace(/〒/g, "").replace(/\s+/g, " ").trim(); // 郵便番号は、どの経路でも店名に入れない
export function resolveName({ urlName, nameFrom, shop }) {
  const parts = splitNameAndAddress(urlName);
  parts.name = stripPostal(parts.name);
  if (parts.name && nameFrom === "scan") return { name: parts.name, source: "リンクの中の店名から", guess: true, addressText: parts.address };
  if (parts.name) {
    if (nameFrom === "query") {
      if (shop && shop.name) return { name: shop.name, source: "OpenStreetMap の店のデータの名前", guess: false, addressText: parts.address };
      return { name: parts.name, source: parts.address ? "検索の言葉から（住所を除きました）" : "検索の言葉から", guess: true, addressText: parts.address };
    }
    if (parts.address) return { name: parts.name, source: "リンクの店名（住所を除きました）", guess: true, addressText: parts.address };
    return { name: parts.name, source: "リンクの店名", guess: false, addressText: "" };
  }
  if (shop && shop.name) return { name: shop.name, source: "座標のすぐ近く（25m以内）の店のデータから", guess: true, addressText: "" };
  return { name: "", source: "", guess: false, addressText: "" };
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
  // OSM側の名前の最初の語とも同じであること（名前の一部が重なるだけ「ミュウ」と「ミュウツー」では、同じ店としない）
  const first = firstToken(googleName);
  const tok = norm(first);
  return tok.length >= 2 && !classifyIndustry("", first) && tok === norm(firstToken(osmName));
}

// 周りの店（OSM）から、リンクの店を選ぶ。
// 店名が合う店だけを選ぶ（合う店が複数なら、座標に近い方）。店名が合わないときに「近い別の店」を選ぶと、別の店の業種・電話・営業時間が入ってしまうので、しない。
// 店名がリンクに無いときだけ、ごく近い（25m以内）1店を選ぶ。
export function pickShop(shops, name, lat, lng) {
  if (!shops || !shops.length) return null;
  const withDist = (s) => ({ s, d: lat == null ? 0 : distanceM({ lat, lng }, s) });
  if (norm(name)) {
    const hit = shops.filter((s) => [s.name, ...(s.altNames || [])].some((n) => sameShopName(name, n))).map(withDist).sort((x, y) => x.d - y.d)[0];
    return hit ? hit.s : null;
  }
  if (lat == null) return null;
  const near = shops.map(withDist).sort((x, y) => x.d - y.d)[0];
  return near && near.d <= 25 ? near.s : null;
}

// ---------- 業種 ----------
// チェーン店の名前の一覧（lib/chain-list.js。業種ごと）から、フォームの業種の値を引く
const CHAIN_GROUP_TO_INDUSTRY = {
  "飲食店": "飲食店", "美容室・ネイル・エステ": "美容・理容", "理容室": "美容・理容", "整体・リラク": "整体・整骨院", "アパレル": "アパレル",
  "不動産": "住まい・建築", "住宅・建築": "住まい・建築", "教室・スクール": "教室・スクール", "清掃・クリーニング": "その他", "日用品・その他（念のため）": "小売・販売店", // この組は小売が中心。カラオケ・フィットネス・車関係は、下の CHAIN_NOT_RETAIL で「その他」に戻す
};
// 短い名前（2文字）は、他の店の名前の一部と間違えやすいので、店名の最初の語と同じときだけ使う。長いものから順に比べる
const CHAIN_NOT_RETAIL = /カラオケ|ビッグエコー|bigecho|ティップネス|tipness|ゴールドジム|gold'?sgym|カーブス|curves|コナミスポーツ|konamisports|ライザップ|rizap|セントラルスポーツ|エニタイム|anytimefitness|chocozap|チョコザップ|オートバックス|autobacs|イエローハット|yellowhat/i;
// コンビニは、一覧では飲食店の組に入っているが、物を売る店なので「小売・販売店」にする
const CHAIN_CONVENIENCE = /セブン|7-?eleven|ファミリーマート|ファミマ|familymart|ローソン|lawson|ミニストップ|ministop|デイリーヤマザキ|dailyyamazaki|ニューデイズ|newdays|ポプラ|セイコーマート|スリーエフ/i;
function chainIndustry(group, nm) {
  const ind = CHAIN_GROUP_TO_INDUSTRY[group] || "";
  if (CHAIN_CONVENIENCE.test(nm)) return "小売・販売店";
  if (ind === "小売・販売店" && CHAIN_NOT_RETAIL.test(nm)) return "その他";
  return ind;
}
const CHAIN_NAMES = CHAIN_LIST
  .flatMap(([group, names]) => names.map((nm) => [normChainName(nm), chainIndustry(group, nm)]))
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

// ---- 店名の言葉からの推定（幅広く）----
// 業種を示す語句。長い語ほど確かなので、当たった語の長さを合計して、いちばん高い業種を選ぶ。
// 一般名詞を広く拾うので、結果は必ず「推定」として画面に出す（人が直せる）。
const NAME_WORDS = {
  "飲食店": ["食堂", "酒場", "酒房", "酒処", "酒蔵", "居酒", "割烹", "料亭", "料理", "厨房", "台所", "キッチン", "kitchen", "ダイニング", "dining", "定食", "丼", "どんぶり", "弁当", "惣菜",
    "焼肉", "焼き肉", "焼鳥", "焼き鳥", "やきとり", "串", "鶏", "鳥", "唐揚", "から揚", "からあげ", "とんかつ", "豚カツ", "カツ", "天ぷら", "天丼", "寿司", "鮨", "すし", "回転", "海鮮", "刺身", "うなぎ", "鰻", "穴子",
    "蕎麦", "そば", "うどん", "麺", "めん", "ラーメン", "らーめん", "拉麺", "つけ麺", "担々", "餃子", "ギョーザ", "中華", "飯店", "菜館", "酒家", "点心", "火鍋", "韓国", "サムギョプサル", "チキン",
    "カレー", "curry", "インド", "ネパール", "タイ料理", "ベトナム", "アジアン", "エスニック", "洋食", "ビストロ", "bistro", "トラットリア", "オステリア", "リストランテ", "ristorante", "trattoria", "イタリアン", "フレンチ", "スペイン",
    "バル", "バー", "パブ", "pub", "ワイン", "wine", "ビール", "beer", "ステーキ", "steak", "ハンバーグ", "ハンバーガー", "burger", "バーガー", "サンド", "sandwich", "ピザ", "pizza", "ピッツ", "パスタ", "pasta", "スパゲ", "オムライス",
    "お好み", "もんじゃ", "たこ焼", "焼きそば", "鍋", "しゃぶ", "すき焼", "ふぐ", "河豚", "蟹", "かに", "牡蠣", "おでん", "ホルモン", "もつ", "ベーカリー", "bakery", "ブーランジェ", "パン", "洋菓子", "和菓子", "菓子",
    "パティスリー", "patisserie", "スイーツ", "sweets", "ケーキ", "cake", "アイス", "ジェラート", "gelato", "クレープ", "たい焼", "団子", "饅頭", "珈琲", "コーヒー", "coffee", "喫茶", "カフェ", "cafe", "café", "茶房", "茶寮",
    "紅茶", "ティー", "tea", "ジュース", "スムージー", "スナック", "ラウンジ", "呑み", "飲み", "ごはん", "ご飯", "めし", "食事", "グリル", "grill", "ビアホール", "立ち飲み", "大衆"],
  "美容・理容": ["美容", "美髪", "ヘア", "hair", "サロン", "salon", "ネイル", "nail", "まつげ", "まつ毛", "マツエク", "アイラッシュ", "eyelash", "ビューティ", "beauty", "エステ", "este", "脱毛",
    "理容", "理髪", "床屋", "バーバー", "barber", "カット", "ヘッドスパ", "ヘアー", "ヘアメイク", "ウィッグ", "縮毛", "スパ", "spa", "美肌", "美爪", "眉"],
  "アパレル": ["衣料", "衣類", "服", "ファッション", "fashion", "アパレル", "apparel", "ブティック", "boutique", "洋品", "洋服", "紳士服", "婦人服", "子供服", "呉服", "着物", "きもの", "和装", "古着", "ヴィンテージ", "vintage",
    "セレクト", "シューズ", "shoes", "靴", "くつ", "バッグ", "bag", "鞄", "かばん", "ジュエリー", "jewelry", "jewellery", "宝飾", "アクセサリー", "accessory", "帽子", "ハット", "下着", "ランジェリー", "lingerie",
    "デニム", "denim", "メンズ", "レディース", "レディス", "キッズ", "ウェア", "wear", "クローゼット", "closet", "テーラー", "tailor", "仕立", "洋裁"],
  "整体・整骨院": ["整体", "整骨", "接骨", "鍼", "灸", "カイロ", "chiro", "マッサージ", "massage", "指圧", "リラク", "relax", "ほぐし", "もみ", "揉み", "治療院", "治療", "療術", "施術", "矯正", "骨盤", "足つぼ", "足裏", "リフレ",
    "整復", "ボディケア", "bodycare", "ストレッチ", "癒し"],
  "住まい・建築": ["不動産", "賃貸", "売買", "住宅", "ハウジング", "housing", "土地", "宅建", "アパート", "マンション", "仲介", "レジデンス", "residence", "住まい", "すまい", "エステート", "estate", "地所", "住建", "物件", "分譲", "空室",
    "建築", "建設", "工務", "土木", "工事", "設計", "施工", "リフォーム", "reform", "塗装", "解体", "電設", "設備", "内装", "外構", "エクステリア", "造園", "植木", "左官", "大工", "板金", "防水", "屋根",
    "基礎", "鉄筋", "配管", "水道", "空調", "管工", "建工", "工業", "重機", "舗装", "測量", "足場", "鳶", "瓦", "電気", "ハウスメーカー", "ビルド", "build", "家具", "インテリア", "ハウス", "house", "home"],
  "小売・販売店": ["雑貨", "文具", "文房具", "書店", "本屋", "古書", "ブックス", "books", "bookstore", "酒屋", "酒店", "酒販", "リカー", "liquor", "花屋", "花店", "生花", "フラワー", "flower", "florist", "園芸", "ペットショップ", "ペット用品", "家電", "電器", "日用品", "小売", "販売店", "百貨店", "スーパー", "コンビニ", "商店", "青果", "八百屋", "精肉", "鮮魚", "米穀", "食料品", "食品", "玩具", "おもちゃ", "自転車", "サイクル", "メガネ", "眼鏡", "ホームセンター", "ドラッグ", "薬局", "ストア", "マーケット", "ギフト", "リサイクル", "質屋"],
  "教室・スクール": ["教室", "スクール", "school", "塾", "学院", "予備校", "アカデミー", "academy", "英会話", "語学", "ピアノ", "音楽", "バレエ", "ダンス", "dance", "書道", "習字", "そろばん", "プログラミング", "幼児", "保育", "学童", "ヨガ", "yoga", "ピラティス", "pilates",
    "スイミング", "フィットネス", "fitness", "ジム", "gym", "スポーツ", "空手", "柔道", "剣道", "合気", "カルチャー", "ゴルフ", "学習", "カレッジ", "college", "ゼミ", "自動車学校", "ドライビング"],
};
// 同じ点のとき、先に書いた方を選ぶ（まぎらわしい語が少ない業種を先に）
const NAME_WORD_ORDER = ["整体・整骨院", "美容・理容", "教室・スクール", "住まい・建築", "アパレル", "小売・販売店", "飲食店"];
export function guessIndustryByWords(name) {
  const n = String(name || "").normalize("NFKC").toLowerCase();
  if (!n.trim()) return "";
  let best = "", bestScore = 0;
  for (const ind of NAME_WORD_ORDER) {
    let score = 0;
    for (const w of NAME_WORDS[ind]) if (n.includes(w.toLowerCase())) score += w.length;
    if (score > bestScore) { best = ind; bestScore = score; }
  }
  return best;
}
// 店名の終わり方（語尾）からの、さらに弱い手がかり
export function guessIndustryByShape(name) {
  const n = String(name || "").normalize("NFKC").trim().replace(/[\s　]+\S{0,8}店$/, ""); // 「店名 渋谷店」の支店名は外す（空白があるときだけ）
  // 「屋」「家」は、花屋・酒屋のような店にも多いので使わない
  if (/(亭|軒|庵|楼|苑|房|膳)$/.test(n)) return "飲食店";
  if (/(組|工業|工務|建工|興業)$/.test(n)) return "住まい・建築";
  if (/(塾|学院|教室|スクール|アカデミー)$/.test(n)) return "教室・スクール";
  if (/(書店|商店|酒店|花店|ストア|マート)$/.test(n)) return "小売・販売店";
  if (/(院|クリニック)$/.test(n)) return "整体・整骨院";
  return "";
}

// フォームの「業種」欄の選択肢（INDUSTRIES）に合う値にする。必ず1つ返す（空にしない）。
// 1) OSM の店が見つかった → その店の細かいジャンル（寿司・割烹 など）から大きなくくりに（detail に細かいジャンルを残す）
// 2) チェーン店の名前（スターバックス・一蘭…）から
// 3) 店名の言葉から（今までの規則 → 幅広く拾う規則 → 語尾）。ここからは「推定」（guess:true。画面で「推定」と表示して、人が直せる）
// 4) 手がかりがゼロなら「その他」（推定）
// 近くの別の店の業種は使わない（店名が合う店だけを 1) で使う）
export function industryOfLookup(shop, name) {
  if (shop && shop.industry) {
    const c = classifyIndustry(shop.industry, shop.name || name);
    if (INDUSTRIES.includes(c)) return { category: c, detail: shop.industry, source: "OpenStreetMap のタグ", guess: false };
  }
  const chain = industryOfChainName(name);
  if (chain && INDUSTRIES.includes(chain)) return { category: chain, detail: "", source: "チェーン店の名前から", guess: false };
  const byName = classifyIndustry("", name);
  if (byName && INDUSTRIES.includes(byName)) return { category: byName, detail: "", source: "推定：店名の言葉から", guess: true };
  const wide = guessIndustryByWords(name);
  if (wide) return { category: wide, detail: "", source: "推定：店名の言葉から", guess: true };
  const shape = guessIndustryByShape(name);
  if (shape) return { category: shape, detail: "", source: "推定：店名の終わり方から", guess: true };
  return { category: "その他", detail: "", source: "推定：手がかりがなかったので「その他」", guess: true };
}

// ---------- すぐ返す版（/api/maps-info?quick=1） ----------
// リンクに書かれていることだけで分かる情報（通信しない）。info は parseMapsUrl の結果
export function quickInfo(info) {
  const parts = splitNameAndAddress(info.name);
  if (info.addressHint && !parts.address) parts.address = info.addressHint;
  const nm = resolveName({ urlName: info.name, nameFrom: info.nameFrom, shop: null });
  const ad = composeAddress({ rev: null, tags: null, text: parts.address || nm.addressText });
  const where = ad.address ? splitAddress(ad.address) : { prefecture: "", city: "", ward: "" };
  // 業種は、すぐ返す版でも出す：チェーン店の名前で確かに分かればそのまま、店名の言葉からなら「推定」付きで（店のデータが見つかった通常版が、より確かなら差し替える）。
  // 手がかりが無い（その他になる）ときは、ここでは空にして通常版にまかせる
  const c = industryOfLookup(null, nm.name);
  const hasCat = !c.guess || c.category !== "その他";
  const sureCat = hasCat;
  return {
    name: nm.name, nameSource: nm.source, nameGuess: nm.guess,
    address: ad.address, addressSource: ad.source, addressGuess: ad.guess,
    ...where, area: [where.prefecture, where.city, where.ward].filter(Boolean).join(""),
    category: sureCat ? c.category : "", categorySource: sureCat ? c.source : "", categoryGuess: sureCat && c.guess,
    lat: info.lat ?? null, lng: info.lng ?? null,
  };
}
