// Googleマップのリンクからの取り込み（店名・座標・業種）のテスト（実行：node lib/maps-lookup.test.mjs）
// 実際のGoogleマップのURLの形（長いURL・短縮URL・検索の形・?q=・place_id）を使う。通信（Google・Overpass・Nominatim）は偽物
import assert from "node:assert/strict";
import { parseMapsUrl, splitNameAddress, mergeAddress, pickShop, sameShopName, industryOfLookup, industryOfChainName, splitNameAndAddress, splitAddress, composeAddress, resolveName, normText, chainNameInText } from "./maps-lookup.js";
import { longUrlFromHtml } from "./maps-url.js";
import { quickInfo } from "./maps-lookup.js";
import { prefectureOfIso } from "./nominatim.js";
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
  assert.equal(r.name, "一蘭 渋谷店");               // 住所は店名から外す
  assert.equal(r.addressHint, "東京都渋谷区道玄坂");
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
  // 一般的な言葉（寿司・カフェ・ラーメン）が同じだけでは、同じ店としない（本番で、近くの別の寿司店を同じ店にしていた）
  assert.equal(sameShopName("寿司 太郎", "寿司 花子"), false);
  assert.equal(sameShopName("カフェ ルーチェ", "カフェ ソーレ"), false);
  assert.equal(sameShopName("一蘭 渋谷店", "一蘭 新宿店"), true); // チェーン名は同じ店として扱う
  assert.equal(sameShopName("ミュウ 新店", "ミュウツー"), false); // 名前の一部が重なるだけでは、同じ店としない（近くの別の店の業種を流用しない）
});
await t("取り込み：近くに別の寿司店があっても、店名が違えばその店のデータは使わない（業種は店名の言葉から）", async () => {
  // この下の取り込みの試験で使う世界を、ここで先に作る（偽の通信は下で差し替わる）
  const realF = globalThis.fetch;
  globalThis.fetch = async (u) => {
    const url = String(u);
    const j = (b) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => b, text: async () => "" });
    if (/overpass/.test(url)) return j({ elements: [{ type: "node", id: 7, lat: 35.6595, lon: 139.7005, tags: { name: "寿司 花子", amenity: "restaurant", cuisine: "sushi", phone: "+81 3-9999-9999" } }] });
    return j({ display_name: "日本, 渋谷区", address: { state: "東京都", city: "渋谷区", suburb: "道玄坂" } });
  };
  try {
    const r = await onRequestGet({ request: new Request("https://app.example/api/maps-info?url=" + encodeURIComponent(SUSHI_LONG)) });
    const d = await r.json();
    assert.equal(d.phone, "", "別の店の電話番号が入っていない");
    assert.equal(d.category, "飲食店");
    assert.match(d.categorySource, /店名/);
  } finally { globalThis.fetch = realF; }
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
  const cases = { "ラーメン・中華そば": "飲食店", "寿司・割烹": "飲食店", "パン・洋菓子・和菓子": "飲食店", "美容室（ヘア）": "美容・理容", "理容室・バーバー": "美容・理容", "セレクト・婦人服": "アパレル", "整体・カイロ": "整体・整骨院", "鍼灸": "整体・整骨院", "賃貸仲介": "住まい・建築", "売買・買取": "住まい・建築", "外壁・屋根塗装": "住まい・建築", "土木・解体": "住まい・建築", "学習塾（個別指導・小中高）": "教室・スクール", "英会話スクール": "教室・スクール", "ピアノ教室": "教室・スクール", "ヨガスタジオ": "教室・スクール", "ハウスメーカー": "住まい・建築", "不動産仲介": "住まい・建築", "ヘアサロン": "美容・理容", "汎用（例：クリーニング）": "その他" };
  for (const [sub, want] of Object.entries(cases)) {
    const r = industryOfLookup({ name: "テスト店", industry: sub }, "テスト店");
    assert.equal(r.category, want, sub);
    assert.equal(r.detail, sub);
  }
});
await t("業種：店が見つからないときも、必ず1つ入る（空にしない）。OSM・チェーン名は推定でなく、それ以外は推定", () => {
  const a = industryOfLookup(null, "寿司 太郎");
  assert.deepEqual([a.category, a.guess], ["飲食店", true]);
  const b = industryOfLookup(null, "一蘭 渋谷店"); // チェーン店の名前（一蘭）から
  assert.deepEqual([b.category, b.guess], ["飲食店", false]);
  const c = industryOfLookup({ name: "テスト", industry: "鍼灸" }, "テスト"); // OSMの店
  assert.deepEqual([c.category, c.guess], ["整体・整骨院", false]);
  const d = industryOfLookup(null, "そのへんの店"); // 手がかりがゼロ → その他（推定）
  assert.deepEqual([d.category, d.guess], ["その他", true]);
  assert.match(d.source, /推定/);
  assert.equal(industryOfLookup(null, "").category, "その他");
  assert.equal(industryOfLookup(null, undefined).category, "その他");
});

await t("業種の推定：店名の言葉を幅広く拾う（飲食・美容・アパレル・整体・不動産・建築）", () => {
  const cases = {
    "大衆酒場 まる": "飲食店", "Bar Luna": "飲食店", "ベーカリー ひなた": "飲食店", "珈琲 豆蔵": "飲食店", "パティスリー モナ": "飲食店", "韓国料理 ソウル": "飲食店", "焼き鳥 とり吉": "飲食店", "ピッツェリア da Mario pizza": "飲食店",
    "山田ヘアサロン": "美容・理容", "ネイルサロン リリィ": "美容・理容", "まつげエクステ Aya": "美容・理容", "バーバー タカ": "美容・理容", "エステ ミューズ": "美容・理容",
    "ブティック ミナ": "アパレル", "古着 ヴィンテージ堂": "アパレル", "シューズ ハラダ": "アパレル", "着物 さくら": "アパレル", "ジュエリー ハナ": "アパレル",
    "佐藤整骨院": "整体・整骨院", "ほぐし処 ゆったり": "整体・整骨院", "鍼灸 まつい": "整体・整骨院", "足つぼ リフレ": "整体・整骨院", "カイロプラクティック 春": "整体・整骨院",
    "田中不動産": "住まい・建築", "賃貸 すまいる": "住まい・建築", "レジデンス ヒルズ": "住まい・建築",
    "鈴木工務店": "住まい・建築", "山田塗装": "住まい・建築", "解体 まるき": "住まい・建築", "外構工事 グリーン": "住まい・建築", "リフォーム 松": "住まい・建築",
  };
  for (const [name, want] of Object.entries(cases)) {
    const r = industryOfLookup(null, name);
    assert.equal(r.category, want, `${name} → ${r.category}`);
    assert.equal(r.guess, true, name);
  }
});

await t("業種の推定：店名の終わり方（語尾）からも。どれにも当たらなければ「その他」", () => {
  assert.equal(industryOfLookup(null, "太郎亭").category, "飲食店");
  assert.equal(industryOfLookup(null, "松本興業").category, "住まい・建築");
  assert.equal(industryOfLookup(null, "太郎亭 渋谷店").category, "飲食店"); // 支店名は外して見る
  assert.equal(industryOfLookup(null, "佐藤商店").category, "小売・販売店");
  assert.equal(industryOfLookup(null, "佐藤").category, "その他");
  assert.equal(industryOfLookup(null, "花屋 さくら").category, "小売・販売店"); // 花屋・酒屋のような店は、飲食店ではなく小売・販売店
  assert.match(industryOfLookup(null, "太郎亭").source, /推定/);
});

await t("業種の推定：どの業種も必ず、フォームの業種欄の値（7つのどれか）になる", () => {
  for (const nm of ["", "x", "ABC", "あいうえお", "寿司", "ヘア", "不動産", "123", "株式会社テスト", "Ichiban Shop", "（有）山田"]) {
    const r = industryOfLookup(null, nm);
    assert.ok(["飲食店", "美容・理容", "アパレル", "整体・整骨院", "住まい・建築", "教室・スクール", "その他"].includes(r.category), `${nm} → ${r.category}`);
  }
});

// ---- /api/maps-info を、偽の通信（Google・Overpass・Nominatim）で ----
const realFetch = globalThis.fetch;
const json = (body, status = 200) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });
const redirect = (loc) => ({ ok: false, status: 302, headers: { get: (k) => (k.toLowerCase() === "location" ? loc : null) }, text: async () => "" });
const node = (id, lat, lon, tags) => ({ type: "node", id, lat, lon, tags });
let world; // { overpass: [...elements], search: {lat,lon}|null, reverse: {...} }
const calls = [];
const overpassBodies = [];
globalThis.fetch = async (u, init) => {
  const url = String(u);
  calls.push(url);
  if (/overpass/.test(url)) overpassBodies.push(String(init && init.body || ""));
  const host = new URL(url).hostname;
  if (host === "maps.app.goo.gl") return redirect(world.shortTo);
  if (/overpass/.test(host)) return json({ elements: world.overpass });
  if (host === "msearch.gsi.go.jp" && world.gsi) return json(world.gsi(decodeURIComponent(new URL(url).searchParams.get("q"))));
  if (/nominatim/.test(host) && url.includes("/search?") && world.searchFor) { const r = world.searchFor(decodeURIComponent(new URL(url).searchParams.get("q"))); return json(r ? [{ lat: String(r.lat), lon: String(r.lon), display_name: "日本, " + decodeURIComponent(new URL(url).searchParams.get("q")) }] : []); }
  if (/nominatim/.test(host) && url.includes("/search?")) return json(world.search ? [{ lat: String(world.search.lat), lon: String(world.search.lon), display_name: "日本, 渋谷区, " + decodeURIComponent(new URL(url).searchParams.get("q")) }] : []); // 本物の Nominatim は、探した場所の地名を返す（店名だけで探した結果の地名には、店の市区町村は入らない）
  if (/nominatim/.test(host)) return json(world.reverse || { display_name: "ミュウツー, 1, 宇田川町, 渋谷区, 東京, 150-8377, 日本", address: { tourism: "ミュウツー", house_number: "1", administrative: "宇田川町", city: "渋谷区", "ISO3166-2-lvl4": "JP-13", postcode: "150-8377", country: "日本" } });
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

await t("チェーン店の名前から業種（飲食店・美容院・アパレル…）", () => {
  assert.equal(industryOfChainName("スターバックス 渋谷駅前"), "飲食店");
  assert.equal(industryOfChainName("スターバックスコーヒー 渋谷スクランブルスクエア店"), "飲食店");
  assert.equal(industryOfChainName("一蘭 渋谷店"), "飲食店");
  assert.equal(industryOfChainName("そのへんの店"), "");
  assert.equal(industryOfChainName(""), "");
});

await t("取り込み（長いURL）：OSMに店がなく、近くに別の店（衣料品店）だけ → 別の店の業種（アパレル）にしない・電話も入れない。チェーン名（一蘭）から飲食店（今回の不具合）", async () => {
  world = { overpass: [CLOTHES] };
  const d = await call(RAMEN_LONG);
  assert.equal(d.ok, true);
  assert.equal(d.category, "飲食店");
  assert.match(d.categorySource, /チェーン/);
  assert.equal(d.phone, "");
});

await t("取り込み（長いURL）：OSMに店がなく、チェーン名でも店名の言葉でも決まらない → 「その他」を推定で入れる。近くの衣料品店の業種（アパレル）は使わない", async () => {
  world = { overpass: [CLOTHES] };
  const d = await call("https://www.google.com/maps/place/%E3%81%9D%E3%81%AE%E3%81%B8%E3%82%93%E3%81%AE%E5%BA%97/@35.662,139.699,17z/data=!3d35.6620!4d139.6990");
  assert.equal(d.category, "その他");
  assert.equal(d.categoryGuess, true);
  assert.match(d.categorySource, /推定/);
  assert.equal(d.phone, "");
});

await t("取り込み：近くの店（衣料品店）が名前も近いのに別の店のとき、その業種を流用しない（再発防止）", async () => {
  // 近い衣料品店 ミュウツー の業種（アパレル）が、店名の違う「ミュウ 新店」に入らない
  world = { overpass: [CLOTHES] };
  const d = await call("https://www.google.com/maps/place/%E3%83%9F%E3%83%A5%E3%82%A6+%E6%96%B0%E5%BA%97/@35.662,139.699,17z/data=!3d35.6620!4d139.6990");
  assert.notEqual(d.category, "アパレル", "近くの別の店の業種を使っていない");
  assert.equal(d.categoryGuess, true);
});

await t("取り込み：OSMで店が見つかれば推定ではない（categoryGuess=false）。チェーン名も推定ではない", async () => {
  world = { overpass: [CLOTHES, RAMEN] };
  const a = await call(RAMEN_LONG);
  assert.equal(a.categoryGuess, false);
  world = { overpass: [] };
  const b = await call(RAMEN_LONG); // OSMに店なし → チェーン名（一蘭）
  assert.equal(b.categoryGuess, false);
  assert.match(b.categorySource, /チェーン/);
});

await t("取り込み：店名の言葉から入れた業種は推定（categoryGuess=true）", async () => {
  world = { overpass: [] };
  const d = await call(SUSHI_LONG);
  assert.equal(d.categoryGuess, true);
  assert.match(d.categorySource, /推定/);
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
  assert.ok(d.notes.some((x) => /店名・住所から場所を探しました/.test(x)), d.notes.join("|"));
  assert.equal(d.lat, 35.662);
});

await t("取り込み（?q=店名）：座標なしでも、店名から場所を探して業種が入る", async () => {
  world = { overpass: [RAMEN], search: { lat: 35.662, lon: 139.699 } };
  const d = await call(Q_FORM);
  assert.equal(d.category, "飲食店");
});

await t("取り込み（検索の形）：場所も見つからない → 店名の言葉から業種。何も決まらなければ「その他」（エラーにはしない）", async () => {
  world = { overpass: [], search: null };
  const a = await call("https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent("寿司 太郎"));
  assert.equal(a.ok, true);
  assert.equal(a.category, "飲食店");
  const b = await call(SEARCH_NO_COORDS);
  assert.equal(b.ok, true);
  assert.equal(b.category, "飲食店"); // 一蘭（チェーン名）
  const c = await call("https://www.google.com/maps?q=" + encodeURIComponent("そのへんの店"));
  assert.equal(c.ok, true);
  assert.equal(c.category, "その他");
  assert.equal(c.categoryGuess, true);
  // 本番で場所が見つからなかった例：スターバックス
  const d = await call(Q_FORM.replace(encodeURIComponent("一蘭 渋谷店"), encodeURIComponent("スターバックス 渋谷駅前")));
  assert.equal(d.category, "飲食店");
});

await t("取り込み（place_id だけのURL）：読み取れない旨を返す（今までどおり）", async () => {
  world = { overpass: [] };
  const d = await call(PLACE_ID);
  assert.equal(d.ok, false);
  assert.match(d.error, /読み取れませんでした/);
});

// ---- 店名・住所 ----
await t("店名と住所を分ける：検索の形「店名 住所」・「店名, 住所」・郵便番号・店名に市区の語がある場合", () => {
  const cases = [
    ["一蘭 渋谷店 東京都渋谷区道玄坂", "一蘭 渋谷店", "東京都渋谷区道玄坂"],
    ["一蘭 渋谷店, 東京都渋谷区神南1-22-7", "一蘭 渋谷店", "東京都渋谷区神南1-22-7"],
    ["ほぐし処 ゆったり 札幌市中央区南1条西5丁目", "ほぐし処 ゆったり", "札幌市中央区南1条西5丁目"],
    ["寿司 太郎 〒150-0043 渋谷区道玄坂2-1", "寿司 太郎", "渋谷区道玄坂2-1"], // 郵便番号は外す
    ["Cafe Mori 日本、〒060-0001 北海道札幌市中央区", "Cafe Mori", "北海道札幌市中央区"], // 「日本、」は外す
    ["ラーメン二郎 三田本店 東京都港区三田2-16-4", "ラーメン二郎 三田本店", "東京都港区三田2-16-4"],
    ["スターバックス 渋谷駅前", "スターバックス 渋谷駅前", ""], // 駅前は住所にしない
    ["渋谷区役所", "渋谷区役所", ""], // 店名の中の区は住所にしない
    ["魚市場 かもめ", "魚市場 かもめ", ""],
  ];
  for (const [text, name, address] of cases) assert.deepEqual(splitNameAndAddress(text), { name, address }, text);
});
await t("住所の文字から、都道府県・市・区に分ける", () => {
  assert.deepEqual(splitAddress("東京都渋谷区道玄坂2-1"), { prefecture: "東京都", city: "渋谷区", ward: "" });
  assert.deepEqual(splitAddress("神奈川県横浜市中区山下町10"), { prefecture: "神奈川県", city: "横浜市", ward: "中区" });
  assert.deepEqual(splitAddress("札幌市中央区南1条西5丁目"), { prefecture: "", city: "", ward: "" });
});
await t("都道府県コード（日本のOSMは state が無く、JP-13 のように返る）→ 東京都", () => {
  assert.equal(prefectureOfIso("JP-13"), "東京都");
  assert.equal(prefectureOfIso("JP-01"), "北海道");
  assert.equal(prefectureOfIso("JP-47"), "沖縄県");
  assert.equal(prefectureOfIso(""), "");
});
await t("住所：OSMの店の住所の印（番地まで）が最優先", () => {
  const r = composeAddress({ rev: { prefecture: "東京都", city: "渋谷区", town: "神南一丁目" }, tags: { "addr:city": "渋谷区", "addr:neighbourhood": "神南一丁目", "addr:housenumber": "7" }, text: "東京都渋谷区道玄坂" });
  assert.deepEqual([r.address, r.guess], ["東京都渋谷区神南一丁目7", false]);
});
await t("住所：OSMの店の印に番地が無ければ、リンクの住所を使う。リンクの住所に県が無ければ座標の県を付ける", () => {
  const rev = { prefecture: "東京都", city: "渋谷区", town: "道玄坂" };
  const a = composeAddress({ rev, tags: { "addr:city": "渋谷区" }, text: "渋谷区道玄坂2-1" });
  assert.deepEqual([a.address, a.guess, a.source], ["東京都渋谷区道玄坂2-1", false, "リンクに書かれていた住所"]);
  const b = composeAddress({ rev: null, tags: null, text: "〒150-0043 東京都渋谷区道玄坂2-1" });
  assert.equal(b.address, "東京都渋谷区道玄坂2-1");
});
await t("住所：座標しか無ければ、座標から引く（県・市・区・町・番地）。推定。近くの店の名前や表示名は入れない", () => {
  const r = composeAddress({ rev: { prefecture: "東京都", city: "渋谷区", ward: "", town: "宇田川町", houseNumber: "1", display: "ミュウツー, 1, 宇田川町" }, tags: null, text: "" });
  assert.deepEqual([r.address, r.guess], ["東京都渋谷区宇田川町1", true]);
  assert.ok(!/ミュウツー/.test(r.address));
  assert.deepEqual(composeAddress({ rev: { display: "ミュウツー, 1" }, tags: null, text: "" }), { address: "", source: "", guess: false }); // 表示名は使わない
});
await t("店名：リンクの店名。住所が混ざっていたら除いて推定。検索の形は、見つけた店の名前", () => {
  assert.deepEqual(resolveName({ urlName: "一蘭 渋谷店", nameFrom: "place", shop: null }), { name: "一蘭 渋谷店", source: "リンクの店名", guess: false, addressText: "" });
  const a = resolveName({ urlName: "一蘭 渋谷店, 東京都渋谷区神南1-22-7", nameFrom: "place", shop: null });
  assert.deepEqual([a.name, a.guess, a.addressText], ["一蘭 渋谷店", true, "東京都渋谷区神南1-22-7"]);
  const b = resolveName({ urlName: "一蘭 渋谷店 東京都渋谷区道玄坂", nameFrom: "query", shop: { name: "一蘭 渋谷店" } });
  assert.deepEqual([b.name, b.guess], ["一蘭 渋谷店", false]);
  const c = resolveName({ urlName: "一蘭 渋谷店 東京都渋谷区道玄坂", nameFrom: "query", shop: null });
  assert.deepEqual([c.name, c.guess], ["一蘭 渋谷店", true]);
  const d = resolveName({ urlName: "", nameFrom: undefined, shop: { name: "近くの店" } }); // リンクに店名なし → 近い店（25m以内は pickShop が保証）の名前を推定で
  assert.deepEqual([d.name, d.guess], ["近くの店", true]);
  assert.equal(resolveName({ urlName: "", shop: null }).name, "");
});

await t("取り込み（長いURL・OSMに店あり）：店名はリンクの店名、住所は店の住所の印（番地まで）、都道府県・市・区も入る", async () => {
  world = { overpass: [node(1, 35.662, 139.699, { name: "一蘭 渋谷店", amenity: "restaurant", cuisine: "ramen", "addr:city": "渋谷区", "addr:neighbourhood": "神南一丁目", "addr:housenumber": "22-7" })] };
  const d = await call(RAMEN_LONG);
  assert.equal(d.name, "一蘭 渋谷店");
  assert.equal(d.nameGuess, false);
  assert.equal(d.address, "東京都渋谷区神南一丁目22-7");
  assert.equal(d.addressGuess, false);
  assert.match(d.addressSource, /OpenStreetMap/);
  assert.deepEqual([d.prefecture, d.city], ["東京都", "渋谷区"]);
});
await t("取り込み（長いURL・OSMに店なし）：店名はリンクの店名。住所は座標から引く（推定）。近くの店（ミュウツー）の名前・住所は使わない（再発防止）", async () => {
  world = { overpass: [CLOTHES] }; // 近くに別の店だけ
  const d = await call(RAMEN_LONG);
  assert.equal(d.name, "一蘭 渋谷店");
  assert.equal(d.address, "東京都渋谷区宇田川町1");
  assert.equal(d.addressGuess, true);
  assert.match(d.addressSource, /座標/);
  assert.ok(!/ミュウツー/.test(d.name + d.address), "近くの別の店の名前が入っていない");
});
await t("取り込み（検索の形「店名 住所」）：店名から住所を除き、住所はリンクの住所。座標から都道府県も補う", async () => {
  world = { overpass: [], search: { lat: 35.662, lon: 139.699 } };
  const d = await call(SEARCH_NO_COORDS); // 一蘭 渋谷店 東京都渋谷区道玄坂
  assert.equal(d.name, "一蘭 渋谷店");
  assert.equal(d.nameGuess, true);
  assert.equal(d.address, "東京都渋谷区道玄坂");
  assert.equal(d.addressGuess, false);
  assert.equal(d.addressSource, "リンクに書かれていた住所");
  assert.equal(d.category, "飲食店"); // 住所の語（道玄坂など）に引きずられず、店名（一蘭）から
});
await t("取り込み（検索の形・場所が見つからない）：リンクの住所だけでも住所に入る。座標なしでも店名は空にならない", async () => {
  world = { overpass: [], search: null };
  const d = await call("https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent("山田ヘアサロン 札幌市中央区南1条西5丁目"));
  assert.equal(d.ok, true);
  assert.equal(d.name, "山田ヘアサロン");
  assert.equal(d.address, "札幌市中央区南1条西5丁目");
  assert.equal(d.category, "美容・理容");
});
await t("取り込み（座標だけのリンク）：店名が無く、25m以内に店があれば、その店の名前を推定で入れる。住所は店の住所の印から", async () => {
  world = { overpass: [node(5, 35.66205, 139.699, { name: "ほぐし処 ゆったり", shop: "massage", "addr:city": "渋谷区", "addr:housenumber": "3-4" })] };
  const d = await call("https://www.google.com/maps/@35.66205,139.699,19z");
  assert.equal(d.name, "ほぐし処 ゆったり");
  assert.equal(d.nameGuess, true);
  assert.match(d.address, /渋谷区.*3-4/);
});
await t("取り込み（座標だけのリンク）：近くの店が25mより遠ければ、店名は空のまま（近くの別の店の名前を流用しない）。住所は座標から", async () => {
  world = { overpass: [node(6, 35.6624, 139.699, { name: "遠い店", shop: "massage" })] };
  const d = await call("https://www.google.com/maps/@35.66205,139.699,19z");
  assert.equal(d.name, "");
  assert.equal(d.address, "東京都渋谷区宇田川町1");
  assert.equal(d.addressGuess, true);
});

// ---- 古い形のリンク・住所の合わせ方（先に入っていたテストを引き継ぐ）----
await t("古い形のリンク（?q=店名&ll=緯度,経度）は ll を座標として読む", () => {
  const r = parseMapsUrl("https://maps.google.com/maps?q=" + encodeURIComponent("寿司 太郎") + "&ll=35.6595,139.7005&z=17");
  assert.equal(r.lat, 35.6595); assert.equal(r.lng, 139.7005); assert.equal(r.name, "寿司 太郎");
});
await t("?q=店名, 〒… 住所 の形は、店名と住所に分ける", () => {
  const r = parseMapsUrl("https://www.google.com/maps?q=" + encodeURIComponent("寿司 太郎, 〒150-0043 東京都渋谷区道玄坂2-10-1"));
  assert.equal(r.name, "寿司 太郎"); assert.equal(r.addressHint, "東京都渋谷区道玄坂2-10-1");
});
await t("住所の分け方：都道府県・〒・日本、で始まる所から。住所が無ければ店名のまま", () => {
  assert.deepEqual(splitNameAddress("鮨たけ 大阪府大阪市北区梅田1-1"), { name: "鮨たけ", address: "大阪府大阪市北区梅田1-1" });
  assert.deepEqual(splitNameAddress("Cafe Mori 日本、〒060-0001 北海道札幌市中央区"), { name: "Cafe Mori", address: "北海道札幌市中央区" });
  assert.deepEqual(splitNameAddress("ラーメン 新宿"), { name: "ラーメン 新宿", address: "" });
  assert.deepEqual(splitNameAddress("東京都渋谷区道玄坂"), { name: "", address: "東京都渋谷区道玄坂" }); // 住所だけのリンクは、店名なし（住所を店名に入れない）
});
await t("住所：OSM の住所が番地だけなら、県・市・区の後ろに付ける（県・市を消さない）", () => {
  assert.equal(mergeAddress("東京都渋谷区道玄坂", "2-10-1"), "東京都渋谷区道玄坂2-10-1");
  assert.equal(mergeAddress("東京都渋谷区", "東京都渋谷区道玄坂2-10-1"), "東京都渋谷区道玄坂2-10-1");
  assert.equal(mergeAddress("", "2-10-1"), "2-10-1");
  assert.equal(mergeAddress("東京都渋谷区道玄坂", ""), "東京都渋谷区道玄坂");
});
await t("取り込み（OSMの店の住所が番地だけ）：県・市・区・町の後ろに番地を付けて、番地まで入る", async () => {
  world = { overpass: [node(8, 35.662, 139.699, { name: "一蘭 渋谷店", amenity: "restaurant", cuisine: "ramen", "addr:housenumber": "22-7" })] };
  const d = await call(RAMEN_LONG);
  assert.equal(d.address, "東京都渋谷区宇田川町22-7");
  assert.equal(d.addressGuess, false);
});

// ---- 実機で起きた不具合：住所（郵便番号）が先頭にくる形で、店名が「〒335-0005」になった ----
const WARABI = "〒335-0005 埼玉県蕨市錦町4-1-1";
const qLink = (text) => "https://www.google.com/maps?q=" + encodeURIComponent(text).replace(/%20/g, "+");
await t("店名と住所を分ける：郵便番号・住所が先頭の形でも、店名は本来の店名（実機の不具合）", () => {
  const cases = [
    [`${WARABI} カフェ ルーチェ`, "カフェ ルーチェ", "埼玉県蕨市錦町4-1-1"],
    [`日本、${WARABI} カフェ ルーチェ`, "カフェ ルーチェ", "埼玉県蕨市錦町4-1-1"],
    [`カフェ ルーチェ, ${WARABI}`, "カフェ ルーチェ", "埼玉県蕨市錦町4-1-1"],
    [`カフェ ルーチェ ${WARABI}`, "カフェ ルーチェ", "埼玉県蕨市錦町4-1-1"],
    [`カフェ ルーチェ, 日本、${WARABI}`, "カフェ ルーチェ", "埼玉県蕨市錦町4-1-1"],
    ["埼玉県蕨市錦町4-1-1 カフェ ルーチェ", "カフェ ルーチェ", "埼玉県蕨市錦町4-1-1"],
    [`日本、${WARABI} ルーチェビル 3階 カフェ ルーチェ`, "カフェ ルーチェ", "埼玉県蕨市錦町4-1-1ルーチェビル3階"],
    [WARABI, "", "埼玉県蕨市錦町4-1-1"], // 住所だけ：店名なし
    ["〒335-0005", "", ""], // 郵便番号だけ：店名にしない
  ];
  for (const [text, name, address] of cases) assert.deepEqual(splitNameAndAddress(text), { name, address }, text);
});
await t("店名と住所を分ける：県・市の語で始まる店名（東京都庁・埼玉県立図書館・蕨市立病院・渋谷区役所）は、住所にしない", () => {
  for (const nm of ["東京都庁", "埼玉県立図書館", "蕨市立病院", "渋谷区役所", "京都府立医科大学"]) assert.deepEqual(splitNameAndAddress(nm), { name: nm, address: "" }, nm);
});
await t("店名に郵便番号・住所が入らない：どの並びでも、店名は 〒・郵便番号・県市の住所を含まない", () => {
  const names = ["カフェ ルーチェ", "ラーメン 太郎", "山田ヘアサロン"];
  const addrs = ["埼玉県蕨市錦町4-1-1", "東京都渋谷区道玄坂2-10-1", "札幌市中央区南1条西5丁目", "大阪府大阪市北区梅田1-1"];
  for (const nm of names) for (const ad of addrs) for (const postal of ["", "〒335-0005 ", "日本、〒335-0005 "]) {
    for (const text of [`${nm}, ${postal}${ad}`, `${nm} ${postal}${ad}`, `${postal}${ad} ${nm}`, `${postal}${ad}, ${nm}`]) {
      const r = splitNameAndAddress(text);
      assert.equal(r.name, nm, text);
      assert.ok(!/〒|\d{3}-\d{4}/.test(r.name), text);
      assert.ok(/[都道府県市区町村]/.test(r.address), `${text} → 住所 ${r.address}`);
    }
  }
});

const WARABI_REV = { address: { quarter: "錦町", neighbourhood: "錦町四丁目", city: "蕨市", "ISO3166-2-lvl4": "JP-11", postcode: "335-0005", country: "日本" } };
const CAFE = node(31, 35.8265, 139.6785, { name: "カフェ ルーチェ", amenity: "cafe", phone: "+81 48-000-0000", opening_hours: "Mo-Fr 08:00-18:00", "addr:housenumber": "4-1-1", "addr:neighbourhood": "錦町四丁目", "addr:city": "蕨市" });
const OTHER = node(32, 35.8266, 139.6786, { name: "蕨クリーニング", shop: "laundry", phone: "+81 48-999-9999" });
const WARABI_FORMS = [
  ["検索形式（住所が先）：?q=〒… 住所 店名", qLink(`${WARABI} カフェ ルーチェ`)],
  ["検索形式（日本、が先）：?q=日本、〒… 住所 店名", qLink(`日本、${WARABI} カフェ ルーチェ`)],
  ["検索形式（店名, 〒… 住所）", qLink(`カフェ ルーチェ, ${WARABI}`)],
  ["検索形式（店名 〒… 住所）", qLink(`カフェ ルーチェ ${WARABI}`)],
  ["店のページ（店名の位置に 〒… 住所 店名）", "https://www.google.com/maps/place/" + encodeURIComponent(`${WARABI} カフェ ルーチェ`).replace(/%20/g, "+")],
];
for (const [label, link] of WARABI_FORMS) {
  await t(`取り込み（${label}）：店名が正しく入り、場所と店を探し直して、業種・電話・営業時間が取れる（「その他（手がかりなし）」にならない）`, async () => {
    world = { overpass: [OTHER, CAFE], search: { lat: 35.8265, lon: 139.6785 }, reverse: WARABI_REV };
    const d = await call(link);
    assert.equal(d.ok, true, JSON.stringify(d));
    assert.equal(d.name, "カフェ ルーチェ");
    assert.ok(!/〒|\d{3}-\d{4}/.test(d.name), "店名に郵便番号が入っていない");
    assert.equal(d.category, "飲食店");
    assert.equal(d.categoryDetail, "カフェ・喫茶");
    assert.equal(d.categoryGuess, false, "OSMの店と照合できた（推定ではない）");
    assert.doesNotMatch(d.categorySource, /手がかりがなかった/);
    assert.equal(d.phone, "+81 48-000-0000", "近くの別の店（クリーニング）の電話番号ではない");
    assert.ok(d.hours.includes("08:00"), "営業時間が取れた");
    assert.match(d.address, /^埼玉県蕨市錦町/, d.address);
    assert.deepEqual([d.prefecture, d.city], ["埼玉県", "蕨市"]);
    assert.ok(!d.notes.some((x) => /OpenStreetMap にこの店のデータがありませんでした/.test(x)), d.notes.join("|"));
  });
}
await t("取り込み（住所だけのリンク）：店名は空のまま（郵便番号を店名にしない）。近くの店（座標は住所からの目安）の名前・業種も使わない", async () => {
  world = { overpass: [OTHER, CAFE], search: { lat: 35.8265, lon: 139.6785 }, reverse: WARABI_REV };
  const d = await call(qLink(WARABI));
  assert.equal(d.name, "");
  assert.equal(d.phone, "");
  assert.match(d.address, /^埼玉県蕨市/);
  assert.equal(d.category, "その他"); // 店名がないので手がかりなし（推定）。近くの店の業種は使わない
  assert.equal(d.categoryGuess, true);
});

await t("場所探し：番地までの住所が見つからなければ、番地を除いた住所（町名まで）で探す。目安の座標のときは、店を探す範囲を400mにして、店名が合う店だけを使う", async () => {
  const tried = [];
  // 番地つきでは見つからず、町名までなら見つかる。店は、その町名の中心から300mほど離れている
  world = {
    overpass: [OTHER, node(41, 35.8292, 139.6785, { name: "カフェ ルーチェ", amenity: "cafe", phone: "+81 48-111-1111", opening_hours: "Mo-Su 09:00-17:00" })],
    searchFor: (q) => { tried.push(q); return q === "埼玉県蕨市錦町" ? { lat: 35.8265, lon: 139.6785 } : null; },
    reverse: WARABI_REV,
  };
  overpassBodies.length = 0;
  const d = await call(qLink(`${WARABI} カフェ ルーチェ`));
  assert.ok(tried.includes("埼玉県蕨市錦町"), "町名までの住所でも探した: " + tried.join(" | "));
  assert.ok(tried.length <= 3, "探す回数は3回まで");
  assert.equal(d.name, "カフェ ルーチェ");
  assert.equal(d.phone, "+81 48-111-1111", "店名が合う店（300m先）が見つかる");
  assert.equal(d.category, "飲食店");
  assert.ok(overpassBodies.some((b) => /around%3A400|around:400/.test(decodeURIComponent(b))), "目安の座標なので、範囲は400m");
});
await t("地図のピン（pos=1）：座標のないリンクは、リンクの住所を国土地理院で番地まで探し、住所も返す", async () => {
  const tried = [];
  world = {
    overpass: [],
    gsi: (q) => { tried.push(q); return [{ geometry: { coordinates: [139.6795, 35.8268] }, properties: { title: "埼玉県蕨市錦町四丁目1" } }]; },
    searchFor: () => { throw new Error("Nominatim は呼ばない"); },
  };
  const r = await onRequestGet({ request: new Request("https://app.example/api/maps-info?pos=1&url=" + encodeURIComponent(qLink(`カフェ ルーチェ ${WARABI}`))) });
  const d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.level, "addr");
  assert.equal(d.lat, 35.8268);
  assert.match(d.addr, /埼玉県蕨市錦町4-1-1/);
  assert.ok(tried.length >= 1);
});
await t("地図のピン（pos=1）：リンクの @（地図の表示の中心）は店の場所として使わず、リンクの住所で探す", async () => {
  world = {
    overpass: [],
    gsi: () => [{ geometry: { coordinates: [139.6795, 35.8268] }, properties: { title: "埼玉県蕨市錦町四丁目1" } }],
    searchFor: () => { throw new Error("Nominatim は呼ばない"); },
  };
  const link = `https://www.google.com/maps/search/${encodeURIComponent("カフェ ルーチェ " + WARABI)}/@35.9999,139.9999,17z`;
  const r = await onRequestGet({ request: new Request("https://app.example/api/maps-info?pos=1&url=" + encodeURIComponent(link)) });
  const d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.lat, 35.8268); // @ の 35.9999 ではない
  assert.equal(d.level, "addr");
});
await t("地図のピン（pos=1）：住所からも見つからないときは、リンクの @ でおおよその位置にする（ピンを落とさない）", async () => {
  world = { overpass: [], gsi: () => [], searchFor: () => null };
  const link = `https://www.google.com/maps/search/${encodeURIComponent("カフェ ルーチェ " + WARABI)}/@35.9999,139.9999,17z`;
  const r = await onRequestGet({ request: new Request("https://app.example/api/maps-info?pos=1&url=" + encodeURIComponent(link)) });
  const d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.lat, 35.9999);
  assert.equal(d.level, "view");
  assert.equal(d.approx, true);
});
await t("場所探し：リンクに座標があるときは、店を探す範囲は今までどおり150m", async () => {
  world = { overpass: [RAMEN] };
  overpassBodies.length = 0;
  await call(RAMEN_LONG);
  assert.ok(overpassBodies.some((b) => /around%3A150|around:150/.test(decodeURIComponent(b))));
  assert.ok(!overpassBodies.some((b) => /around%3A400|around:400/.test(decodeURIComponent(b))));
});
await t("場所探し：範囲を広げても、店名が違う近くの店（クリーニング）の電話・業種は使わない", async () => {
  world = { overpass: [OTHER], search: { lat: 35.8265, lon: 139.6785 }, reverse: WARABI_REV };
  const d = await call(qLink(`${WARABI} カフェ ルーチェ`));
  assert.equal(d.phone, "");
  assert.notEqual(d.category, "その他", "店名の言葉（カフェ）から飲食店");
  assert.equal(d.category, "飲食店");
  assert.equal(d.categoryGuess, true);
});

// ---- 実機の不具合（短縮URL）：店名が「〒335-0005」になった。Google の住所は、ハイフンが ASCII でないことがある ----
const HYPHENS = { "ASCII -": "-", "U+2010 ‐": "\u2010", "U+2011 ‑": "\u2011", "U+2212 −": "\u2212", "U+2013 –": "\u2013", "U+FF0D －": "\uFF0D", "U+30FC ー": "\u30FC" };
await t("郵便番号のハイフンの種類（ASCII・U+2010・U+2011・U+2212・U+2013・全角・長音）× 並び方 のどれでも、店名は「焼肉キング」（実機の不具合）", () => {
  for (const [label, h] of Object.entries(HYPHENS)) {
    const forms = [
      `焼肉キング, 日本、〒335${h}0005 埼玉県蕨市錦町4丁目1${h}1`, // 店名, 日本、〒… 住所
      `日本、〒335${h}0005 埼玉県蕨市錦町4丁目1${h}1 焼肉キング`, // 日本、〒… 住所 店名（実機の形）
      `〒 335${h}0005 埼玉県蕨市錦町 焼肉キング`, // 〒の後ろに空白
      `〒335${h}0005埼玉県蕨市錦町 焼肉キング`, // 郵便番号と住所が続けて
      `焼肉キング 〒335${h}0005埼玉県蕨市錦町`,
      `焼肉キング 郵便番号335${h}0005 埼玉県蕨市錦町`,
    ];
    for (const f of forms) {
      const r = splitNameAndAddress(f);
      assert.equal(r.name, "焼肉キング", `${label} / ${f} → ${JSON.stringify(r)}`);
      assert.ok(!/〒|\d{3}-\d{4}/.test(r.name), f);
      assert.match(r.address, /^埼玉県蕨市錦町/, `${label} / ${f} → 住所 ${r.address}`);
    }
  }
});
await t("文字の正規化：ハイフン・〒の後ろの空白・続け書き", () => {
  assert.equal(normText("〒335\u20100005"), "〒335-0005");
  assert.equal(normText("〒 335-0005埼玉県"), "〒335-0005 埼玉県");
  assert.equal(normText("1\u22121"), "1-1");
});
await t("郵便番号だけ・〒だけ・ハイフン違いの郵便番号だけでも、店名にしない", () => {
  for (const f of ["〒335-0005", "〒335\u20100005", "〒 335-0005", "335\u22120005", "〒"]) {
    const r = splitNameAndAddress(f);
    assert.ok(!/〒|\d{3}-\d{4}/.test(r.name) && r.name === "", `${f} → ${JSON.stringify(r)}`);
  }
  assert.equal(resolveName({ urlName: "〒335\u20100005", nameFrom: "place", shop: null }).name, "");
});

// 短縮URLを展開した先（Google が実際に返すURLの作り）。店名の場所が、形によって違う
const HEX = "ftid=0x6018c4a1b2c3d4e5:0xaabbccddeeff0011&entry=gps&hl=ja&gl=jp&g_ep=EgoyMDI2MTEyNC4w&shorturl=1";
const KING_ADDR = "〒335\u20100005 埼玉県蕨市錦町4丁目1\u22121";
const enc = (x) => encodeURIComponent(x).replace(/%20/g, "+");
const EXPANDED = {
  "?q=（店名, 日本、〒住所）": `https://www.google.com/maps?q=${enc("焼肉キング 蕨店")},+${enc("日本、" + KING_ADDR)}&${HEX}`,
  "?q=（〒住所 店名）": `https://www.google.com/maps?q=${enc("日本、" + KING_ADDR + " 焼肉キング 蕨店")}&${HEX}`,
  "/maps/place/店名,+住所/@座標": `https://www.google.com/maps/place/${enc("焼肉キング 蕨店")},+${enc(KING_ADDR)}/@35.8317,139.6719,17z/data=!4m6!3m5!1s0x6018c4a1b2c3d4e5:0xaabbccddeeff0011!8m2!3d35.8317!4d139.6719!16s%2Fg%2F11abc?entry=ttu&g_ep=EgoyMDI2MTEyNC4w`,
  "/maps/place/〒住所（名前欄が住所）+ q に店名": `https://www.google.com/maps/place/${enc(KING_ADDR)}/@35.8317,139.6719,17z/data=!3d35.8317!4d139.6719?q=${enc("焼肉キング 蕨店")}&${HEX}`,
  "/maps/place/〒住所（名前欄が住所）。店名は data の中だけ": `https://www.google.com/maps/place/${enc(KING_ADDR)}/@35.8317,139.6719,17z/data=!4m5!3m4!1s0x6018c4a1b2c3d4e5:0xaabbccddeeff0011!8m2!3d35.8317!4d139.6719!2s${enc("焼肉キング 蕨店")}?entry=ttu`,
};
for (const [label, url] of Object.entries(EXPANDED)) {
  await t(`短縮URLを展開した形（${label}）：店名が「焼肉キング…」になる。郵便番号は店名に入らない`, () => {
    const r = parseMapsUrl(url);
    assert.ok(/^焼肉キング/.test(r.name), `${label} → ${JSON.stringify(r)}`);
    assert.ok(!/〒|\d{3}-\d{4}/.test(r.name), r.name);
  });
}
const KING_REV = { address: { quarter: "錦町", neighbourhood: "錦町四丁目", city: "蕨市", "ISO3166-2-lvl4": "JP-11", postcode: "335-0005", country: "日本" } };
for (const [label, expanded] of Object.entries(EXPANDED)) {
  await t(`取り込み（実在の短縮URL → 展開 → ${label}）：店名「焼肉キング」・業種=飲食店（チェーン名）・地域=埼玉県蕨市（その他にならない）`, async () => {
    world = { overpass: [], search: { lat: 35.8317, lon: 139.6719 }, reverse: KING_REV, shortTo: expanded };
    const d = await call(SHORT);
    assert.equal(d.ok, true, JSON.stringify(d));
    assert.ok(/^焼肉キング/.test(d.name), `店名 ${d.name}`);
    assert.ok(!/〒|\d{3}-\d{4}/.test(d.name), d.name);
    assert.equal(d.category, "飲食店");
    assert.notEqual(d.category, "その他");
    assert.match(d.categorySource, /チェーン/, d.categorySource);
    assert.equal(d.categoryGuess, false);
    assert.deepEqual([d.prefecture, d.city], ["埼玉県", "蕨市"]);
    assert.match(d.address, /^埼玉県蕨市錦町/, d.address);
    assert.ok(calls.some((u) => u.startsWith("https://maps.app.goo.gl/")), "短縮URLを展開した");
  });
}
await t("短縮URLの展開：確認用（?debug=1）で、展開後のURLと解析結果が返る", async () => {
  world = { overpass: [], search: { lat: 35.8317, lon: 139.6719 }, reverse: KING_REV, shortTo: EXPANDED["?q=（〒住所 店名）"] };
  const r = await onRequestGet({ request: new Request("https://app.example/api/maps-info?debug=1&url=" + encodeURIComponent(SHORT)) });
  const d = await r.json();
  assert.equal(d.debug.given, SHORT);
  assert.equal(d.debug.finalUrl, EXPANDED["?q=（〒住所 店名）"]);
  assert.ok(/焼肉キング/.test(d.debug.parsed.name));
  const r2 = await onRequestGet({ request: new Request("https://app.example/api/maps-info?url=" + encodeURIComponent(SHORT)) });
  assert.equal((await r2.json()).debug, undefined, "?debug=1 が無ければ、出さない");
});
await t("リンクの中のチェーン店の名前：短い名前や無関係な文字には当たらない", () => {
  assert.equal(chainNameInText("https://www.google.com/maps/place/x/data=!2s%E7%84%BC%E8%82%89%E3%82%AD%E3%83%B3%E3%82%B0"), "");
  assert.equal(chainNameInText("焼肉キング 蕨店"), "焼肉キング");
  assert.equal(chainNameInText("たこ 焼肉 屋"), "");
  assert.equal(chainNameInText(""), "");
});
await t("短縮URLの展開（200で返ったとき）：本文から取るURLは、店のURLらしいものだけ（無関係な Google マップのURLを拾わない）", () => {
  assert.equal(longUrlFromHtml('<a href="https://www.google.com/maps/vt/pb=!1m4">tile</a><script>var u="https://www.google.com/maps/preview/place";</script>'), "");
  assert.equal(longUrlFromHtml('<link rel="canonical" href="https://www.google.com/maps/place/x/@35,139,17z">'), "https://www.google.com/maps/place/x/@35,139,17z");
  assert.ok(longUrlFromHtml('<script>"https://www.google.com/maps/place/%E7%84%BC%E8%82%89/@35.8,139.6,17z"</script>').includes("/maps/place/"));
});


// ---- 業種は8分類（飲食店／美容・理容／整体・整骨院／アパレル／住まい・建築／教室・スクール／小売・販売店／その他）に必ず寄せる ----
import { INDUSTRIES as IND7, classifyIndustry as cls7 } from "../public/industry.js";
await t("業種は8分類。以前の分類名で保存された値も新しい分類に直る", () => {
  assert.deepEqual(IND7, ["飲食店", "美容・理容", "整体・整骨院", "アパレル", "住まい・建築", "教室・スクール", "小売・販売店", "その他"]);
  assert.equal(cls7("美容院"), "美容・理容");
  assert.equal(cls7("不動産"), "住まい・建築");
  assert.equal(cls7("建築・土木"), "住まい・建築");
  assert.equal(cls7("学習塾"), "教室・スクール");
  assert.equal(cls7("language_school"), "教室・スクール");
  assert.equal(cls7("", "駅前ダンススクール"), "教室・スクール");
  assert.equal(cls7("", "山田工務店"), "住まい・建築");
  assert.equal(cls7("謎の分類"), "その他");   // 情報はあるが、どれにも近づけられない時だけ「その他」
  assert.equal(cls7("", ""), "");
});

await t("小売・販売店：物を売る店（雑貨・酒屋・文具・花屋・コンビニなど）が最も近い時に入る。美容・飲食・アパレルなどは今までどおり", async () => {
  for (const x of ["Florist", "Liquor store", "Stationery store", "Gift shop", "Convenience store", "Pet store", "雑貨店", "酒屋"]) assert.equal(cls7(x), "小売・販売店", x);
  assert.equal(cls7("", "田中酒店"), "小売・販売店");
  assert.equal(cls7("", "フラワーショップ花音"), "小売・販売店");
  assert.equal(cls7("Coffee shop"), "飲食店");
  assert.equal(cls7("Hair salon"), "美容・理容");
  assert.equal(cls7("Clothing store"), "アパレル");
  assert.equal(cls7("Furniture store"), "住まい・建築");
  assert.equal(industryOfChainName("ファミリーマート"), "小売・販売店");
  assert.equal(industryOfChainName("ダイソー 池袋店"), "小売・販売店");
  assert.equal(industryOfChainName("カラオケ館 新宿"), "その他");
  assert.equal(quickInfo({ name: "みどり文具店", lat: 35.1, lng: 139.1 }).category, "小売・販売店");
  const { industryOfTags } = await import("./osm.js");
  for (const [tags, sub] of [[{ shop: "florist" }, "花屋・園芸・ペット"], [{ shop: "alcohol" }, "酒屋・食料品・青果"], [{ shop: "stationery" }, "雑貨・文具・書店"], [{ shop: "electronics" }, "家電・日用品・ホームセンター"]]) {
    assert.equal(industryOfTags(tags), sub);
    assert.equal(cls7(sub), "小売・販売店", sub);   // 画面の子ジャンルの名前でも、同じ分類に入る
  }
});

await t("すぐ返す版でも、店名から業種を出す（店名の言葉からは「推定」付き。手がかりが無ければ空）", () => {
  const a = quickInfo({ name: "ヘアサロン山田", lat: 35.1, lng: 139.1 });
  assert.equal(a.category, "美容・理容"); assert.equal(a.categoryGuess, true);
  const b = quickInfo({ name: "ピアノ教室 さくら", lat: 35.1, lng: 139.1 });
  assert.equal(b.category, "教室・スクール");
  const c = quickInfo({ name: "佐藤", lat: 35.1, lng: 139.1 });
  assert.equal(c.category, "");   // 手がかりなし：通常版にまかせる（その他は、通常版でもどうしても分からない時だけ）
});

await t("parseMapsUrl：店そのものの座標（!3d!4d・q=緯度,経度）だけ exactLl。@ は表示の中心", () => {
  assert.equal(parseMapsUrl("https://www.google.com/maps/place/x/@35.1,139.1,17z/data=!3d35.2!4d139.2").exactLl, true);
  assert.equal(parseMapsUrl("https://maps.google.com/maps?q=35.5,139.5").exactLl, true);
  const v = parseMapsUrl("https://www.google.com/maps/search/x/@35.1,139.1,17z");
  assert.equal(v.exactLl, false);
});

await t("場所探し：店名だけの検索が別の街（板橋区）の同名の店に当たっても、戸田市の店には使わない（A094 亀井鮨の不具合）", async () => {
  world = {
    overpass: [],
    searchFor: (q) => (/戸田市/.test(q) ? null : { lat: 35.7787, lon: 139.7064, label: "板橋区" }), // 住所を含まない検索（店名だけ）は板橋区の同名の店を返す
    reverse: { address: { city: "戸田市", "ISO3166-2-lvl4": "JP-11", country: "日本" } },
  };
  const d = await call(qLink("埼玉県戸田市上戸田1-1-1 亀井鮨"));
  assert.ok(d.lat == null || d.lat > 35.8, `板橋区の座標を採用していない: ${d.lat}`);
});

// 住所を番地まで：リンクの住所が町名までのとき、座標のすぐ近くの建物の番地で補う（町が合うときだけ）
const EXACT = (name, addr) => `https://www.google.com/maps/place/${encodeURIComponent(name + " " + addr)}/@35.9001,139.7002,17z/data=!3d35.9001!4d139.7002`;
await t("住所を番地まで：リンクの住所が町名までなら、近くの建物の番地（同じ町）で「◯番◯号」まで補う", async () => {
  world = {
    overpass: [node(51, 35.90012, 139.70022, { "addr:housenumber": "4-1-1", "addr:quarter": "錦町" })],
    reverse: { address: { quarter: "錦町", city: "蕨市", "ISO3166-2-lvl4": "JP-11", country: "日本" } },
  };
  const d = await call(EXACT("カフェ ルーチェ", "埼玉県蕨市錦町"));
  assert.equal(d.address, "埼玉県蕨市錦町4-1-1", JSON.stringify(d));
});
await t("住所を番地まで：近くの番地の町がリンクの住所と食い違うときは、補わない（無理に作らない）", async () => {
  world = {
    overpass: [node(52, 35.90012, 139.70022, { "addr:housenumber": "9-9", "addr:quarter": "中央" })],
    reverse: { address: { quarter: "中央", city: "蕨市", "ISO3166-2-lvl4": "JP-11", country: "日本" } },
  };
  const d = await call(EXACT("カフェ ルーチェ", "埼玉県蕨市錦町"));
  assert.equal(d.address, "埼玉県蕨市錦町", JSON.stringify(d));
});

globalThis.fetch = realFetch;
console.log(`\n${n}/${n} 通過`);
