// Googleマップのリンクからの取り込み（店名・座標・業種）のテスト（実行：node lib/maps-lookup.test.mjs）
// 実際のGoogleマップのURLの形（長いURL・短縮URL・検索の形・?q=・place_id）を使う。通信（Google・Overpass・Nominatim）は偽物
import assert from "node:assert/strict";
import { parseMapsUrl, pickShop, sameShopName, industryOfLookup } from "./maps-lookup.js";
import { onRequestGet } from "../functions/api/maps-info.js";

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log("PASS  " + name); };

// ---- 実際の形のURL ----
// 店のページ（長いURL）：店名は日本語が%エンコード、座標は @（地図の中心）と !3d!4d（ピン）の両方
const RAMEN_LONG = "https://www.google.com/maps/place/%E4%B8%80%E8%98%AD+%E6%B8%8B%E8%B0%B7%E5%BA%97/@35.6617,139.6987,17z/data=!3m1!4b1!4m6!3m5!1s0x60188b1:0xabc!8m2!3d35.6620!4d139.6990!16s%2Fg%2F11abc?entry=ttu&g_ep=EgoyMDI2MTEyNC4w";
const SUSHI_LONG = "https://www.google.com/maps/place/%E5%AF%BF%E5%8F%B8+%E5%A4%AA%E9%83%8E/@35.6595,139.7005,17z/data=!4m6!3m5!1s0x0:0x1!8m2!3d35.6595!4d139.7005!16s%2Fg%2F11xyz";
const SEARCH_NO_COORDS = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent("一蘭 渋谷店 東京都渋谷区道玄坂");
const Q_FORM = "https://www.google.com/maps?q=" + encodeURIComponent("一蘭 渋谷店") + "&hl=ja";
const SEARCH_PATH = "https://www.google.com/maps/search/" + encodeURIComponent("一蘭 渋谷店").replace(/%20/g, "+") + "/@35.6617,139.6987,15z";
const PLACE_ID = "https://www.google.com/maps/place/?q=place_id:ChIJxxxxxxxxxxxx";
const SHORT = "https://maps.app.goo.gl/AbCd1234efGh";

await t("URLの読み取り：長いURL（店名・ピンの座標を優先）", () => {
  const r = parseMapsUrl(RAMEN_LONG);
  assert.equal(r.name, "一蘭 渋谷店");
  assert.equal(r.nameFrom, "place");
  assert.equal(r.lat, 35.662); // @（地図の中心 35.6617）ではなく、!3d!4d（ピン 35.6620）
  assert.equal(r.lng, 139.699);
});
await t("URLの読み取り：検索の形（座標なし）は店名だけ・nameFrom=query", () => {
  const r = parseMapsUrl(SEARCH_NO_COORDS);
  assert.equal(r.name, "一蘭 渋谷店 東京都渋谷区道玄坂");
  assert.equal(r.nameFrom, "query");
  assert.equal(r.lat, undefined);
});
await t("URLの読み取り：?q=店名 と /maps/search/店名/@座標", () => {
  assert.equal(parseMapsUrl(Q_FORM).name, "一蘭 渋谷店");
  const s = parseMapsUrl(SEARCH_PATH);
  assert.equal(s.name, "一蘭 渋谷店");
  assert.equal(s.lat, 35.6617);
});
await t("URLの読み取り：place_id だけのURLは、店名も座標も無い", () => {
  const r = parseMapsUrl(PLACE_ID);
  assert.equal(r.name, undefined);
  assert.equal(r.lat, undefined);
});

await t("店名の照合：表記ゆれ・チェーン名", () => {
  assert.equal(sameShopName("一蘭 渋谷店", "一蘭 渋谷店"), true);
  assert.equal(sameShopName("一蘭 渋谷店", "一蘭　渋谷店（ラーメン）"), true);
  assert.equal(sameShopName("スターバックス コーヒー 渋谷駅前店", "スターバックスコーヒー"), true);
  assert.equal(sameShopName("一蘭 渋谷店", "ミュウツー"), false);
  assert.equal(sameShopName("", "ミュウツー"), false);
});
await t("店の選び方：店名が合わないとき、近い別の店は選ばない（今回の不具合）", () => {
  const shops = [{ name: "ミュウツー", industry: "セレクト・婦人服", lat: 35.66201, lng: 139.69901 }];
  assert.equal(pickShop(shops, "一蘭 渋谷店", 35.662, 139.699), null);
});
await t("店の選び方：店名が合う店が複数なら、近い方。店名なしは25m以内だけ", () => {
  const shops = [
    { name: "一蘭 渋谷店", lat: 35.7, lng: 139.7 },
    { name: "一蘭 渋谷店", lat: 35.662, lng: 139.699 },
    { name: "別の店", lat: 35.66205, lng: 139.699 },
  ];
  assert.equal(pickShop(shops, "一蘭 渋谷店", 35.662, 139.699).lat, 35.662);
  assert.equal(pickShop(shops, "", 35.66205, 139.699).name, "別の店");
  assert.equal(pickShop(shops, "", 35.67, 139.699), null);
});

await t("業種：OSMの細かいジャンルは、フォームの業種（7つ）の値になる", () => {
  const cases = { "ラーメン・中華そば": "飲食店", "寿司・割烹": "飲食店", "パン・洋菓子・和菓子": "飲食店", "美容室（ヘア）": "美容院", "理容室・バーバー": "美容院", "セレクト・婦人服": "アパレル", "整体・カイロ": "整体・整骨院", "鍼灸": "整体・整骨院", "賃貸仲介": "不動産", "売買・買取": "不動産", "外壁・屋根塗装": "建築・土木", "土木・解体": "建築・土木", "学習塾（個別指導・小中高）": "その他", "汎用（例：クリーニング）": "その他" };
  for (const [sub, want] of Object.entries(cases)) {
    const r = industryOfLookup({ name: "テスト店", industry: sub }, "テスト店");
    assert.equal(r.category, want, sub);
    assert.equal(r.detail, sub);
  }
});
await t("業種：店が見つからないときは、店名の言葉から。決まらなければ空", () => {
  assert.equal(industryOfLookup(null, "寿司 太郎").category, "飲食店");
  assert.equal(industryOfLookup(null, "ヘアサロン ルーチェ").category, "美容院");
  assert.equal(industryOfLookup(null, "一蘭 渋谷店").category, "");
  assert.equal(industryOfLookup(null, "").category, "");
});

// ---- /api/maps-info を、偽の通信（Google・Overpass・Nominatim）で ----
const realFetch = globalThis.fetch;
const json = (body, status = 200) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });
const redirect = (loc) => ({ ok: false, status: 302, headers: { get: (k) => (k.toLowerCase() === "location" ? loc : null) }, text: async () => "" });
const node = (id, lat, lon, tags) => ({ type: "node", id, lat, lon, tags });
let world; // { overpass: [...elements], search: {lat,lon}|null, reverse: {...} }
const calls = [];
globalThis.fetch = async (u) => {
  const url = String(u);
  calls.push(url);
  const host = new URL(url).hostname;
  if (host === "maps.app.goo.gl") return redirect(world.shortTo);
  if (/overpass/.test(host)) return json({ elements: world.overpass });
  if (/nominatim/.test(host) && url.includes("/search?")) return json(world.search ? [{ lat: String(world.search.lat), lon: String(world.search.lon), display_name: "日本, 渋谷区" }] : []);
  if (/nominatim/.test(host)) return json({ display_name: "ミュウツー, 1, 宇田川町, 渋谷区, 東京, 150-8377, 日本", address: { state: "東京都", city: "渋谷区", suburb: "宇田川町", country: "日本" } });
  throw new Error("想定外の通信 " + url);
};
const call = async (link) => {
  const r = await onRequestGet({ request: new Request("https://app.example/api/maps-info?url=" + encodeURIComponent(link)) });
  return r.json();
};
const RAMEN = node(1, 35.6620, 139.6990, { name: "一蘭 渋谷店", amenity: "restaurant", cuisine: "ramen", phone: "+81 3-0000-0000", opening_hours: "Mo-Su 10:00-22:00" });
const CLOTHES = node(2, 35.66201, 139.69901, { name: "ミュウツー", shop: "clothes" });

await t("取り込み（長いURL）：OSMに店がある → 業種=飲食店（ラーメン）・電話・営業時間。近い別の店（衣料品店）の情報は入らない", async () => {
  world = { overpass: [CLOTHES, RAMEN] };
  const d = await call(RAMEN_LONG);
  assert.equal(d.ok, true, JSON.stringify(d));
  assert.equal(d.name, "一蘭 渋谷店");
  assert.equal(d.category, "飲食店");
  assert.equal(d.categoryDetail, "ラーメン・中華そば");
  assert.match(d.categorySource, /OpenStreetMap/);
  assert.equal(d.phone, "+81 3-0000-0000");
  assert.ok(d.hours.includes("10:00"));
  assert.ok(!/ミュウツー/.test(d.address), "住所に近くの別の店の名前が混ざらない: " + d.address);
});

await t("取り込み（長いURL）：OSMに店がなく、近くに別の店だけ → 別の店の業種（アパレル）にしない。業種は空で、手で選ぶ案内（今回の不具合）", async () => {
  world = { overpass: [CLOTHES] };
  const d = await call(RAMEN_LONG);
  assert.equal(d.ok, true);
  assert.equal(d.category, "");
  assert.equal(d.phone, "");
  assert.ok(d.notes.some((x) => /業種は決まりませんでした/.test(x)), d.notes.join("|"));
});

await t("取り込み（長いURL）：OSMに店がなくても、店名の言葉（寿司）から業種=飲食店", async () => {
  world = { overpass: [CLOTHES] };
  const d = await call(SUSHI_LONG);
  assert.equal(d.category, "飲食店");
  assert.match(d.categorySource, /店名/);
});

await t("取り込み（短縮URL）：展開してから、長いURLと同じ結果（業種=飲食店）", async () => {
  world = { overpass: [CLOTHES, RAMEN], shortTo: RAMEN_LONG };
  const d = await call(SHORT);
  assert.equal(d.ok, true, JSON.stringify(d));
  assert.equal(d.name, "一蘭 渋谷店");
  assert.equal(d.category, "飲食店");
  assert.equal(d.categoryDetail, "ラーメン・中華そば");
  assert.ok(calls.some((u) => u.startsWith("https://maps.app.goo.gl/")));
});

await t("取り込み（検索の形・座標なし）：店名から場所を探し、OSMの店で業種が入る。店名に住所が混ざらない", async () => {
  world = { overpass: [CLOTHES, RAMEN], search: { lat: 35.662, lon: 139.699 } };
  const d = await call(SEARCH_NO_COORDS);
  assert.equal(d.ok, true, JSON.stringify(d));
  assert.equal(d.name, "一蘭 渋谷店");
  assert.equal(d.category, "飲食店");
  assert.ok(d.notes.some((x) => /店名から場所を探しました/.test(x)), d.notes.join("|"));
  assert.equal(d.lat, 35.662);
});

await t("取り込み（?q=店名）：座標なしでも、店名から場所を探して業種が入る", async () => {
  world = { overpass: [RAMEN], search: { lat: 35.662, lon: 139.699 } };
  const d = await call(Q_FORM);
  assert.equal(d.category, "飲食店");
});

await t("取り込み（検索の形）：場所も見つからない → 店名の言葉から業種。何も決まらなければ空（エラーにはしない）", async () => {
  world = { overpass: [], search: null };
  const a = await call("https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent("寿司 太郎"));
  assert.equal(a.ok, true);
  assert.equal(a.category, "飲食店");
  const b = await call(SEARCH_NO_COORDS);
  assert.equal(b.ok, true);
  assert.equal(b.category, "");
  assert.ok(b.notes.some((x) => /業種は決まりませんでした/.test(x)));
});

await t("取り込み（place_id だけのURL）：読み取れない旨を返す（今までどおり）", async () => {
  world = { overpass: [] };
  const d = await call(PLACE_ID);
  assert.equal(d.ok, false);
  assert.match(d.error, /読み取れませんでした/);
});

globalThis.fetch = realFetch;
console.log(`\n${n}/${n} 通過`);
