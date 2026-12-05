// OpenStreetMap（Overpass API）から店舗を取る。Google は呼ばない（完全無料・OSM のデータ）
//  - 店舗系のタグ（amenity・shop・healthcare・office・craft）を、中心＋半径（または町名の範囲）で取る
//  - タグから、今の33業種のラベルに寄せる。食べ物（food）か、それ以外（other）かも決める
//  - 営業時間（opening_hours）は曜日ごとの形にする。変換できないものは「時間不明」として残す（落とさない）
//  - 評価・口コミ数・価格帯は返さない
//  - 利用：Overpass の公開サーバー（利用の目安を守るため、同じ条件は当日キャッシュする）

export const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const UA = "dc-maplist/1.0 (kanryohkk-app)";

// 業種の分け方（画面の GROUPS と同じ。変えるときは両方）
export const FOOD_ITEMS = [
  "寿司・割烹", "焼き鳥・やきとん", "ラーメン・中華そば", "居酒屋・大衆酒場", "カフェ・喫茶", "焼肉・ホルモン",
  "そば・うどん", "パン・洋菓子・和菓子", "イタリアン・フレンチ・ビストロ", "中華・餃子", "定食・食堂・とんかつ・洋食", "バー・スナック",
];
export const INDUSTRY_ITEMS = [
  ...FOOD_ITEMS,
  "美容室（ヘア）", "理容室・バーバー", "ネイル・まつげ", "エステ・脱毛",
  "セレクト・婦人服", "古着", "呉服・着物", "靴・バッグ・小物",
  "整骨院・接骨院", "整体・カイロ", "鍼灸", "リラクゼーション",
  "賃貸仲介", "売買・買取",
  "工務店・注文住宅・リフォーム", "外壁・屋根塗装", "水道・電気・設備", "外構・造園", "土木・解体",
  "学習塾（個別指導・小中高）", "スクール（語学・教習・専門）",
  "雑貨・文具・書店", "酒屋・食料品・青果", "花屋・園芸・ペット", "家電・日用品・ホームセンター",
  "汎用（例：クリーニング）",
];

// Overpass に頼む店舗系のタグ。指定ジャンルぴったりだけでなく、類似・隣接のタグも広く拾う（分類は industryOfTags）。
//  8分類との対応：飲食店＝amenity の飲食系＋パン・菓子・茶・惣菜の店／美容・理容＝hairdresser・barber・beauty・nail・eyelash・tattoo・spa など／
//  整体・整骨院＝healthcare の整体系・massage／アパレル＝服・靴・バッグ・宝飾・時計・仕立て・古着・着物／住まい・建築＝office と craft の建築系全般・不動産・インテリア／
//  教室・スクール＝語学・音楽・ダンス・教習・塾（prep_school）・専門学校・ヨガ／小売・販売店＝雑貨・文具・書店・酒屋・食料品・花屋・ペット・家電・日用品／その他＝上のどれにも入らない店名つきの shop・craft・小さな事務所
const AMENITY = "restaurant|cafe|fast_food|bar|pub|biergarten|ice_cream|food_court|nightclub|izakaya|language_school|driving_school|music_school|dancing_school|college|prep_school|training|spa|public_bath|car_wash";
const SHOP = "hairdresser|barber|beauty|nail|eyelash|massage|tattoo|clothes|boutique|fashion|second_hand|kimono|shoes|bag|accessories|jewelry|watches|fashion_accessories|leather|tailor|fabric|sewing|bakery|pastry|confectionery|cake|coffee|tea|chocolate|deli|laundry|dry_cleaning";
const HEALTH = "physiotherapist|chiropractor|osteopath|acupuncture|alternative|massage|traditional_chinese_medicine";
const OFFICE = "estate_agent|architect|construction_company|property_management|surveyor|educational_institution|tutoring|lawyer|accountant|tax_advisor|insurance";
const LEISURE = "dance|fitness_centre|yoga|sauna|swimming_pool";

// 問い合わせ文（around＝中心と半径、bbox＝南・西・北・東）。2本に分ける（Overpass の負荷・時間切れ対策）：
//  [0] 本線＝ジャンルのタグ（重い shop・craft の全部拾いを含まない）／[1] 追加＝名前のある shop・craft の全部（「その他」で残す分）
export function overpassQueries(area) {
  const where = area.bbox
    ? `(${area.bbox.south},${area.bbox.west},${area.bbox.north},${area.bbox.east})`
    : `(around:${Math.min(Math.round(area.radius), 10000)},${area.center.lat},${area.center.lng})`;
  return [
`[out:json][timeout:40];
(
  nwr["amenity"~"^(${AMENITY})$"]${where};
  nwr["shop"~"^(${SHOP})$"]${where};
  nwr["healthcare"~"^(${HEALTH})$"]${where};
  nwr["office"~"^(${OFFICE})$"]${where};
  nwr["craft"]${where};
  nwr["leisure"~"^(${LEISURE})$"]${where};
  nwr["beauty"]${where};
);
out center tags;`,
`[out:json][timeout:40];
(
  nwr["shop"]["name"]${where};
);
out center tags;`,
  ];
}
// 旧名（本線だけ）。テスト・ほかの呼び出し用
export const overpassQuery = (area) => overpassQueries(area)[0];

// Overpass を呼ぶ。公開サーバーは IP ごとの利用枠（429）や混みあい（502・503・504）で落ちることがあるため、
// 別のサーバー（ミラー）へ順に切り替える。どれも駄目なら、理由（HTTP の状態）つきで失敗にする。
export const OVERPASS_MIRRORS = [
  OVERPASS_URL,
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://lz4.overpass-api.de/api/interpreter",
];
// 1つ目のサーバーが遅いとき（混みあいで何十秒も返らない）に待ちぼうけにならないよう、HEDGE_MS 待って返らなければ
// 次のサーバーにも同時に聞く。最初に成功したものを使う。1つの問い合わせは CAP_MS で打ち切る。全部駄目なら理由つきで失敗にする
const HEDGE_MS = 4000, CAP_MS = 25000;
export async function overpassFetch(query, fetchImpl = fetch, mirrors = OVERPASS_MIRRORS, hedgeMs = HEDGE_MS, capMs = CAP_MS) {
  const body = "data=" + encodeURIComponent(query);
  const seen = [];
  const one = async (url) => {
    const host = new URL(url).hostname;
    const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), capMs) : null;
    try {
      const r = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA },
        body,
        ...(ctl ? { signal: ctl.signal } : {}),
      });
      if (!r.ok) { seen.push(`${host}:${r.status}`); return null; }
      const j = await r.json();
      return Array.isArray(j.elements) ? j.elements : [];
    } catch (e) {
      seen.push(`${host}:${ctl && ctl.signal.aborted ? "時間切れ" : "通信できず"}`);
      return null;
    } finally { if (timer) clearTimeout(timer); }
  };
  return new Promise((resolve, reject) => {
    let finished = 0, started = 0, settled = false, nextTimer = null;
    const fail = () => reject(Object.assign(new Error(`Overpass ${seen.join(" / ")}`), { reason: "OVERPASS", detail: seen.join(" / ") }));
    const launch = () => {
      clearTimeout(nextTimer);
      if (settled || started >= mirrors.length) return;
      const url = mirrors[started++];
      one(url).then((res) => {
        finished++;
        if (settled) return;
        if (res) { settled = true; clearTimeout(nextTimer); resolve(res); return; }
        if (started < mirrors.length) launch();          // 失敗したら、待たずに次へ
        else if (finished >= started) { settled = true; fail(); }
      });
      if (started < mirrors.length) nextTimer = setTimeout(launch, hedgeMs);
    };
    launch();
  });
}

import { isKnownChainName } from "./vla-core.js";

// ---------- 業種 ----------
// タグ（と店名）から、33業種のラベルを決める。決まらなければ ""（店として扱わない）
export function industryOfTags(tags = {}, name = "") {
  const cuisine = String(tags.cuisine || "").toLowerCase().split(/[;,]/).map((s) => s.trim());
  const C = (...xs) => xs.some((x) => cuisine.includes(x));
  const am = tags.amenity || "";
  const shop = tags.shop || "";
  const hc = tags.healthcare || "";
  const office = tags.office || "";
  const craft = tags.craft || "";

  if (["restaurant", "cafe", "fast_food", "bar", "pub", "biergarten", "ice_cream", "food_court", "nightclub", "izakaya"].includes(am) || ["bakery", "pastry", "confectionery", "cake", "coffee", "tea", "chocolate", "deli", "ice_cream"].includes(shop)) {
    if (am === "izakaya") return "居酒屋・大衆酒場";
    if (C("sushi")) return "寿司・割烹";
    if (C("ramen")) return "ラーメン・中華そば";
    if (C("yakitori")) return "焼き鳥・やきとん";
    if (C("izakaya")) return "居酒屋・大衆酒場";
    if (am === "cafe" || shop === "coffee" || shop === "tea" || C("coffee_shop", "cafe", "tea")) return "カフェ・喫茶";
    if (C("barbecue", "yakiniku")) return "焼肉・ホルモン";
    if (C("soba", "udon")) return "そば・うどん";
    if (am === "ice_cream" || shop === "bakery" || shop === "pastry" || shop === "confectionery" || shop === "cake" || C("bakery", "pastry", "cake", "dessert", "ice_cream")) return "パン・洋菓子・和菓子";
    if (C("italian", "french", "pizza", "pasta", "bistro", "spanish")) return "イタリアン・フレンチ・ビストロ";
    if (C("chinese", "dumpling", "taiwanese")) return "中華・餃子";
    if (am === "bar" || am === "pub" || am === "nightclub" || am === "biergarten") return "バー・スナック";
    return "定食・食堂・とんかつ・洋食"; // restaurant・fast_food・food_court（和食・洋食・定食など）
  }
  if (shop === "hairdresser") return "美容室（ヘア）";
  if (tags.beauty && !shop) return /^(nails|nail)$/i.test(tags.beauty) ? "ネイル・まつげ" : /hair/i.test(tags.beauty) ? "美容室（ヘア）" : "エステ・脱毛";
  if (shop === "tattoo" || am === "spa") return "エステ・脱毛";
  if (shop === "barber") return "理容室・バーバー";
  if (shop === "beauty") return "エステ・脱毛";
  if (shop === "nail" || shop === "eyelash") return "ネイル・まつげ";
  if (shop === "second_hand") return "古着";
  if (shop === "kimono") return "呉服・着物";
  if (["shoes", "bag", "accessories", "jewelry", "watches", "fashion_accessories", "leather"].includes(shop)) return "靴・バッグ・小物";
  if (["clothes", "boutique", "fashion", "tailor", "fabric", "sewing"].includes(shop)) return "セレクト・婦人服";
  if (hc === "physiotherapist" || hc === "chiropractor" || hc === "osteopath") return /整骨|接骨/.test(name) ? "整骨院・接骨院" : "整体・カイロ";
  if (hc === "acupuncture" || hc === "traditional_chinese_medicine") return "鍼灸";
  if (hc === "alternative") return /整骨|接骨/.test(name) ? "整骨院・接骨院" : /鍼|はり|灸/.test(name) ? "鍼灸" : /整体|カイロ/.test(name) ? "整体・カイロ" : "リラクゼーション";
  if (hc === "massage") return "リラクゼーション";
  if (shop === "massage") return /整体/.test(name) ? "整体・カイロ" : "リラクゼーション";
  if (office === "estate_agent" || office === "property_management") return /買取|売買/.test(name) ? "売買・買取" : "賃貸仲介";
  if (["painter", "roofer", "plasterer", "insulation"].includes(craft)) return "外壁・屋根塗装";
  if (["plumber", "electrician", "hvac", "glaziery", "window_construction"].includes(craft)) return "水道・電気・設備";
  if (["demolition", "scaffolder"].includes(craft)) return "土木・解体";
  if (["landscaping", "gardener", "stonemason"].includes(craft)) return "外構・造園";
  if (["carpenter", "builder", "joiner", "floorer", "tiler", "metal_construction", "welder", "bricklayer", "handyman"].includes(craft) || office === "architect" || office === "construction_company" || shop === "interior_decoration") return "工務店・注文住宅・リフォーム";
  // 教室（音楽・ダンスの教室）と、スクール（語学・教習所・専門学校）を分ける
  if (["music_school", "dancing_school", "prep_school"].includes(am) || ["dance", "yoga"].includes(tags.leisure) || ["educational_institution", "tutoring"].includes(office)) return "学習塾（個別指導・小中高）";
  if (["language_school", "driving_school", "college", "training"].includes(am)) return "スクール（語学・教習・専門）";
  // 物を売る店（小売・販売店）
  if (["gift", "stationery", "books", "variety_store", "general", "toys", "music", "art", "antiques", "collector", "games", "video_games", "party", "frame"].includes(shop)) return "雑貨・文具・書店";
  if (["alcohol", "wine", "convenience", "supermarket", "greengrocer", "butcher", "seafood", "farm", "health_food", "spices", "frozen_food", "grocery", "kiosk", "mall"].includes(shop)) return "酒屋・食料品・青果";
  if (["florist", "garden_centre", "pet", "pet_supply", "aquarium"].includes(shop)) return "花屋・園芸・ペット";
  if (["electronics", "mobile_phone", "computer", "appliance", "hardware", "doityourself", "houseware", "department_store", "bicycle", "optician", "chemist", "variety", "photo", "camera", "hifi"].includes(shop)) return "家電・日用品・ホームセンター";
  if (shop === "laundry" || shop === "dry_cleaning") return "汎用（例：クリーニング）";
  // どれにも入らない店（名前のある shop・craft・小さな事務所・フィットネスなど）は、捨てずに「その他」に残す
  if ((shop && !["vacant", "no", "yes"].includes(shop)) || craft || ["fitness_centre", "sauna", "swimming_pool"].includes(tags.leisure) || ["lawyer", "accountant", "tax_advisor", "insurance", "surveyor"].includes(office) || ["public_bath", "car_wash"].includes(am)) return "汎用（例：クリーニング）";
  return "";
}

export const groupOf = (industry) => (FOOD_ITEMS.includes(industry) ? "food" : "other");

// ---------- 営業時間 ----------
const DAY_KEYS = { Mo: "mon", Tu: "tue", We: "wed", Th: "thu", Fr: "fri", Sa: "sat", Su: "sun" };
const DAY_ORDER = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const DAY_NAME = ["月", "火", "水", "木", "金", "土", "日"];
const UNKNOWN = "時間不明";

// OSM の opening_hours（例：「Mo-Fr 11:00-14:00,17:00-22:00; Sa,Su 10:00-20:00」「Mo-Fr 10:00-19:00, Sa 10:00-18:00」「Su,PH off」）を、曜日ごとの形にする。
//  - 書かれていない曜日は、OSM の決まりどおり定休（null）
//  - 読めない決まりは、その決まりの曜日だけ「時間不明」にする（他の曜日は読めたとおりに残す）
//  - 祝日（PH・SH）は曜日の表に入れない。括弧の中の注釈（(last entry 18:30) など）は外す
//  - 何も読めなければ、全曜日「時間不明」
export function parseOpeningHours(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  if (/^24\/7$/i.test(raw)) return Object.fromEntries(DAY_ORDER.map((d) => [d, "24時間"]));
  const hours = Object.fromEntries(DAY_ORDER.map((d) => [d, null]));
  const set = new Set();   // 決まりで決まった曜日
  let unreadable = false;
  const cleaned = raw.replace(/\([^)]*\)/g, " ").replace(/"[^"]*"/g, " ");
  // 区切りは「;」と、時間（か off）の後ろの「,」で、次が曜日（祝日を含む）で始まるところ（「Sa,Su」の曜日の並びは切らない）
  const rules = cleaned.split(/;|(?<=\d|off|closed)\s*,\s*(?=(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)\b)/i).map((s) => s.trim()).filter(Boolean);
  for (const rule of rules) {
    const m = rule.match(/^((?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?(?:\s*,\s*(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?)*)\s+(.+)$/);
    let days;
    let body;
    if (m) {
      days = expandDays(m[1].replace(/\s+/g, ""));
      body = m[2];
      if (!days) { unreadable = true; continue; }   // 曜日が読めない
      if (!days.length) continue;                    // 祝日だけの決まり
    } else if (/^(\d{1,2}:\d{2}|off|closed)/i.test(rule)) {
      days = DAY_ORDER.slice();                      // 曜日が無い決まりは、毎日
      body = rule;
    } else {
      unreadable = true;
      continue;
    }
    const b = body.replace(/\s+/g, "");
    if (/^(off|closed)$/i.test(b)) { for (const d of days) { hours[d] = null; set.add(d); } continue; }
    const spans = b.split(",");
    const ok = spans.every((s) => /^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/.test(s));
    const val = ok ? spans.map((s) => s.replace("-", "〜")).join(" / ") : UNKNOWN;
    for (const d of days) { hours[d] = val; set.add(d); }
  }
  if (!set.size) return Object.fromEntries(DAY_ORDER.map((d) => [d, UNKNOWN]));
  // 読めない決まりがあったときは、決まりで触れなかった曜日も「定休」とは言い切れない
  if (unreadable) for (const d of DAY_ORDER) if (!set.has(d)) hours[d] = UNKNOWN;
  return hours;
}

// 「Mo-Fr」「Sa,Su」「Su,PH」などを、曜日の並びにする（祝日は外す）。読めなければ null。祝日だけなら空の配列
function expandDays(part) {
  const days = new Set();
  for (const seg of part.split(",").map((s) => s.trim()).filter(Boolean)) {
    if (seg === "PH" || seg === "SH") continue;
    const [a, b] = seg.split("-");
    if (!DAY_KEYS[a]) return null;
    if (!b) { days.add(DAY_KEYS[a]); continue; }
    if (!DAY_KEYS[b]) return null;
    const ia = DAY_ORDER.indexOf(DAY_KEYS[a]);
    const ib = DAY_ORDER.indexOf(DAY_KEYS[b]);
    for (let i = ia; ; i = (i + 1) % 7) { days.add(DAY_ORDER[i]); if (i === ib) break; }
  }
  return [...days];
}

// 曜日ごとの形 → 画面の「営業時間」の文字（月から日の順）
export function hoursText(hours) {
  if (!hours) return "";
  return DAY_ORDER.map((d, i) => `${DAY_NAME[i]}：${hours[d] || "定休日"}`).join("\n");
}

const isUnreadableHours = (raw) => { const h = parseOpeningHours(raw); return !h || Object.values(h).every((x) => x === UNKNOWN); };

// ---------- 住所・連絡先 ----------
// 住所：その店の OSM の addr:* タグだけから組み立てる（無い部分は埋めない）
//  日本の書き方：都道府県(province)・市区町村(city／ward)・町名(suburb／quarter)・丁目(neighbourhood)・番(block_number)・号(housenumber)
//  数字だけの丁目は「2丁目」にし、番・号は「28-15」のようにつなぐ。番地でない号（ビル名など）は、数字につなげず後ろにそのまま付ける。
const NUM = /^[0-9０-９]+([-‐−ー－―一][0-9０-９]+)*$/;
const half = (v) => String(v).replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[‐−ー－―一]/g, "-");
export function addressOf(tags = {}) {
  const t = tags;
  const v = (k) => String(t[k] || "").trim();
  const pref = v("addr:province") || v("addr:state") || v("addr:prefecture");
  const parts = [];
  const push = (x) => { if (x && !parts.includes(x)) parts.push(x); };
  push(pref); push(v("addr:city")); push(v("addr:ward"));
  let text = "";
  const named = [v("addr:suburb"), v("addr:quarter"), v("addr:neighbourhood") || v("addr:district")].filter(Boolean);
  // 町名など（数字だけの部分は、最初の1つを「丁目」、あとは番号としてつなぐ）
  let chome = false;
  const nums = [];
  for (const n of named) {
    if (NUM.test(n)) { if (!chome && !nums.length && parts.length > 1) { chome = true; push(half(n) + "丁目"); } else nums.push(half(n)); }
    else push(n);
  }
  const block = v("addr:block_number");
  const house = v("addr:housenumber");
  if (block && NUM.test(block)) nums.push(half(block));
  let tail = "";
  if (house) { if (NUM.test(house)) nums.push(half(house)); else tail = house; }
  text = parts.join("") + nums.join("-");
  const full = v("addr:full");
  if (!text && full) text = full;
  if (!text && !tail) return "";
  const floor = v("addr:floor");
  const bldg = [v("addr:housename"), tail, floor ? (NUM.test(floor) ? half(floor) + "階" : floor) : ""].filter(Boolean);
  return [text, ...bldg].join(" ").trim();
}

// ウェブサイトの印の書き方（website・contact:website・url・homepage・website:ja・reservation:website など、言語の付いた形も含む）
const WEBSITE_KEY = /^(contact:|reservation:|booking:)?(website|url|homepage|home_page|web|web_site)([:_][a-z0-9_-]+)*$/i;

// SNS のドメイン（ここだけの URL は「ホームページあり」にしない＝営業対象に残す）
export const SNS_DOMAINS = [
  "instagram.com", "facebook.com", "fb.com", "fb.me", "messenger.com", "x.com", "twitter.com", "t.co",
  "tiktok.com", "youtube.com", "youtu.be", "line.me", "lin.ee", "threads.net", "threads.com", "pinterest.com",
  "linktr.ee", "lit.link", "linkin.bio", "bio.link",
];
// グルメ・予約・地図などのポータル（店自身のホームページではない＝「ホームページあり」にしない）
export const PORTAL_DOMAINS = [
  "tabelog.com", "hotpepper.jp", "gnavi.co.jp", "retty.me", "tripadvisor.com", "tripadvisor.jp", "yelp.com", "yelp.co.jp",
  "ekiten.jp", "epark.jp", "ozmall.co.jp", "ikyu.com", "hitosara.com", "minimo.jp", "tablecheck.com", "tableall.jp",
  "toreta.in", "omakase.in", "google.com", "goo.gl", "g.page", "maps.apple.com", "ra.co", "rakuten.co.jp", "jalan.net",
];
const hostIn = (host, list) => list.some((d) => host === d || host.endsWith("." + d));

// 値（セミコロン・読点・空白区切りの複数も可）を、ホスト名の一覧にする。見えない向き指定の文字は除く
function hostsOf(value) {
  const out = [];
  const text = String(value || "").replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, "");
  for (const raw of text.split(/[;,、\s]+/)) {
    const v = raw.trim();
    if (!v) continue;
    let host = "";
    try { host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : "http://" + v).hostname.toLowerCase().replace(/^www\./, ""); } catch { continue; }
    if (host.includes(".")) out.push({ url: /^https?:\/\//i.test(v) ? v : "http://" + v, host });   // 「no」「yes」などドメインでない値は無視
  }
  return out;
}

// 「ホームページ」と数える URL の一覧（SNS・ポータルだけのものは入れない）
export function homepageUrlsOf(tags = {}) {
  const urls = [];
  for (const k of Object.keys(tags)) {
    if (!WEBSITE_KEY.test(k)) continue;
    for (const h of hostsOf(tags[k])) if (!hostIn(h.host, SNS_DOMAINS) && !hostIn(h.host, PORTAL_DOMAINS)) urls.push(h.url);
  }
  return urls;
}
// ウェブサイト欄にある Instagram のアカウント名（contact:instagram が空のときの補い）
function instaFromWebsite(tags = {}) {
  for (const k of Object.keys(tags)) {
    if (!WEBSITE_KEY.test(k)) continue;
    for (const h of hostsOf(tags[k])) {
      if (h.host !== "instagram.com" && !h.host.endsWith(".instagram.com")) continue;
      const m = new URL(h.url).pathname.split("/").filter(Boolean)[0];
      if (m && !/^(p|reel|explore|stories)$/i.test(m)) return m;
    }
  }
  return "";
}

// チェーン店の印（brand・brand:wikidata・brand:ja・name:brand など。operator:wikidata は運営会社の印）
const BRAND_KEY = /^(brand|name:brand)(:|$)/;

export function websiteOf(tags = {}) {
  return homepageUrlsOf(tags)[0] || "";
}

export function brandOf(tags = {}) {
  const k = Object.keys(tags).find((x) => BRAND_KEY.test(x) && String(tags[x] || "").trim());
  if (k) return String(tags[k]).trim();
  return String(tags["operator:wikidata"] || "").trim();
}

export function contactOf(tags = {}) {
  return {
    phone: tags.phone || tags["contact:phone"] || "",
    // サイトは、表記のゆれも含めて「ある」（外すのに使う）
    website: websiteOf(tags),
    insta: tags["contact:instagram"] || tags.instagram || instaFromWebsite(tags),
  };
}

// 店の別の名前（name:ja・name:en・alt_name・official_name・short_name・ブランド名＋支店名）。重複と本名は除く
const ALT_NAME_KEYS = ["name:ja", "name:en", "name:ja-Latn", "name:ja_kana", "alt_name", "alt_name:ja", "official_name", "short_name", "old_name"];
export function altNamesOf(tags = {}, name = "") {
  const out = [];
  for (const k of ALT_NAME_KEYS) for (const v of String(tags[k] || "").split(";")) if (v.trim()) out.push(v.trim());
  const brand = String(tags["brand:ja"] || tags.brand || "").trim();
  const branch = String(tags["branch:ja"] || tags.branch || "").trim();
  if (brand && branch) out.push(`${brand} ${branch}`);
  return [...new Set(out)].filter((v) => v !== name);
}

// ---------- 要素 → 店 ----------
// Overpass の要素（node・way・relation）を、画面用の店の形にする。店名・業種が無いものは外す。
export function shopOfElement(el) {
  const tags = el.tags || {};
  // 閉店・休業（disused・abandoned など）は外す
  if (Object.keys(tags).some((k) => /^(disused|abandoned|was):/.test(k))) return null;
  const name = String(tags.name || "").trim();
  if (!name) return null;
  const industry = industryOfTags(tags, name);
  if (!industry) return null;
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  const c = contactOf(tags);
  return {
    id: `osm:${el.type}/${el.id}`,
    name,
    industry,
    group: groupOf(industry),
    address: addressOf(tags),
    // 別の書き方の名前（日本語名・英語名・別名・ブランド名＋支店名）。リンクの店名と照らし合わせるのに使う
    altNames: altNamesOf(tags, name),
    lat,
    lng,
    hours: parseOpeningHours(tags.opening_hours) || Object.fromEntries(DAY_ORDER.map((d) => [d, UNKNOWN])),
    hasHours: !!tags.opening_hours,
    // 読み取れない書き方のときだけ、書かれている原文を持つ（誤った時間を作らず、そのまま見せる）
    hoursRaw: tags.opening_hours && isUnreadableHours(tags.opening_hours) ? String(tags.opening_hours).trim() : "",
    phone: c.phone,
    website: c.website,
    // チェーン店の印（OSM の brand。チェーンの各店に付いている）。あれば候補から外す
    brand: brandOf(tags) || (isKnownChainName(tags.operator || "") || isKnownChainName(tags["brand:en"] || "") ? String(tags.operator || tags["brand:en"]).trim() : ""),
    insta: c.insta,
    opened: null,
    staff: null,
    visited: false,
    types: [tags.amenity, tags.shop, tags.healthcare, tags.office, tags.craft, tags.cuisine].filter(Boolean),
  };
}

// 店の一覧：要素を店にし、同じ店の重複を除く
export function shopsOfElements(elements) {
  const seen = new Set();
  const out = [];
  for (const el of elements) {
    const s = shopOfElement(el);
    if (!s || seen.has(s.id)) continue;
    seen.add(s.id);
    out.push(s);
  }
  return out;
}

// 中心からの距離（メートル。近似）
export function distanceM(center, shop) {
  if (shop.lat == null || shop.lng == null) return Infinity;
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(shop.lat - center.lat);
  const dLng = toRad(shop.lng - center.lng);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(center.lat)) * Math.cos(toRad(shop.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
