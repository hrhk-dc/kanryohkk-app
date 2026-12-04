// Google マップ側の「ウェブサイト欄（地球儀マークのリンク先）」を、Google の API を使わずに読む。
// 地図の検索結果の下書き（tbm=map のデータ）に、店ごとの名前・座標・ウェブサイト欄が入っている。
// 判定：独自ドメインの専用サイトなら「あり（除外）」。Instagram・X・Facebook などのSNS、食べログ等のポータルは「なし（残る）」。
// 今の OSM の判定（lib/osm.js の websiteOf）と同じ規則を使う（SNS・ポータルだけなら「なし」、独自ドメインが1つでもあれば「あり」）。
import { websiteOf } from "./osm.js";
import { distanceM, sameShopName } from "./maps-lookup.js";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

export function siteQueryUrl(shop) {
  const q = [shop.name, shop.address || ""].filter(Boolean).join(" ");
  return "https://www.google.com/search?tbm=map&authuser=0&hl=ja&gl=jp&tch=1&ech=1&q=" + encodeURIComponent(q);
}

// 応答（{"c":0,"d":")]}'\n[...]"}/*""*/）から、場所の一覧を取り出す：[{ name, lat, lng, website, address }]
export function parsePlaces(text) {
  let j;
  try {
    const o = JSON.parse(String(text).replace(/\/\*""\*\/\s*$/, ""));
    const raw = String(o.d || "");
    j = JSON.parse(raw.slice(raw.indexOf("\n") + 1));
  } catch { return null; }          // 読めない（ブロック・形式の変更）＝ null
  const out = [], seen = new Set();
  const walk = (a, depth) => {
    if (!Array.isArray(a) || depth > 9) return;
    // 場所の配列：[11]＝店名（文字列）、[9]＝[null,null,緯度,経度]
    if (typeof a[11] === "string" && Array.isArray(a[9]) && Number.isFinite(a[9][2]) && Number.isFinite(a[9][3])) {
      const key = a[11] + "|" + a[9][2] + "|" + a[9][3];
      if (!seen.has(key)) {
        seen.add(key);
        out.push({
          name: a[11], lat: a[9][2], lng: a[9][3],
          website: (Array.isArray(a[7]) && typeof a[7][0] === "string" ? a[7][0] : ""),
          address: (Array.isArray(a[2]) && typeof a[2][0] === "string" ? a[2][0] : ""),
          id: typeof a[10] === "string" ? a[10] : "",                                   // 店のID（リンクの ftid と同じ）
          categories: Array.isArray(a[13]) ? a[13].filter((x) => typeof x === "string") : [],
          hoursList: Array.isArray(a[203]) && Array.isArray(a[203][0]) ? a[203][0] : null,   // 曜日ごとの営業時間
          phone: (Array.isArray(a[178]) && Array.isArray(a[178][0]) && typeof a[178][0][0] === "string") ? a[178][0][0] : "",
        });
      }
      return;
    }
    for (const x of a) walk(x, depth + 1);
  };
  walk(j, 0);
  return out;
}

// 候補の店に合う場所を選ぶ：60m以内で一番近い／200m以内で店名が合う。なければ null
export function pickPlace(places, shop) {
  let best = null, bd = Infinity;
  for (const p of places || []) {
    const d = distanceM({ lat: shop.lat, lng: shop.lng }, p);
    const ok = d <= 60 || (d <= 200 && (sameShopName(p.name, shop.name) || (shop.altNames || []).some((n) => sameShopName(p.name, n))));
    if (ok && d < bd) { best = p; bd = d; }
  }
  return best;
}

// ウェブサイト欄のURL → "own"（独自ドメインの専用サイト）か "none"（空・SNS・ポータル）
export function siteKind(url) {
  const u = String(url || "").trim();
  if (!u) return "none";
  return websiteOf({ website: u }) ? "own" : "none";
}

// 1店を調べる → { status: "own"|"none"|"unknown", url?, why? }
export async function checkShopSite(shop, fetchImpl = fetch) {
  let text;
  try {
    const r = await fetchImpl(siteQueryUrl(shop), { headers: { "User-Agent": UA, "Accept-Language": "ja" } });
    if (!r.ok) return { status: "unknown", why: `http ${r.status}` };
    text = await r.text();
  } catch (e) { return { status: "unknown", why: "通信できず" }; }
  const places = parsePlaces(text);
  if (!places) return { status: "unknown", why: "読めない応答" };
  const p = pickPlace(places, shop);
  if (!p) return { status: "unknown", why: "同じ店が見つからない" };
  return { status: siteKind(p.website), url: p.website || "", via: "google", place: p };
}

// 結果の保存キー：店名（空白と大小を揃える）＋座標（小数4桁＝約10m）。同じ店は同じキーになる
export function siteKey(shop) {
  const n = String(shop.name || "").normalize("NFKC").toLowerCase().replace(/\s+/g, "");
  return `site:${n}|${Number(shop.lat).toFixed(4)},${Number(shop.lng).toFixed(4)}`;
}
