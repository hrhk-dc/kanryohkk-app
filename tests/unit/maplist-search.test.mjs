// 地図から探す（中心・半径の円）の検索：Overpass の問い合わせ、業種の分け方、除外（サイトあり・チェーン）、分類、ページ、保存の使い回し
// 既存の処理（lib/osm.js・lib/osm-search.js）のテスト。円を作る処理（軌跡→中心・半径）は別のテストで扱う。
import test from "node:test";
import assert from "node:assert/strict";
import { overpassQueries, overpassFetch, industryOfTags, shopsOfElements, OVERPASS_MIRRORS } from "../../lib/osm.js";
import { loadPool, publishable, filterByCategory, pageOf, areaBaseKey, PAGE_SIZE, MAX_PAGES } from "../../lib/osm-search.js";

const CENTER = { lat: 35.6595, lng: 139.7005 }; // 渋谷付近
const near = (dLat, dLng) => ({ lat: CENTER.lat + dLat, lng: CENTER.lng + dLng });

// 問い合わせ文から、円（around）の部分を取り出す
const aroundOf = (q) => [...q.matchAll(/\(around:([^)]*)\)/g)].map((m) => m[1]);

// ---------- Overpass の問い合わせ（中心・半径） ----------
test("円の問い合わせ：両方の問い合わせが中心・半径の around を使う", () => {
  const [main, extra] = overpassQueries({ center: CENTER, radius: 1000 });
  assert.deepEqual(aroundOf(main).length, 7);
  for (const a of aroundOf(main)) assert.equal(a, `1000,${CENTER.lat},${CENTER.lng}`);
  assert.deepEqual(aroundOf(extra), [`1000,${CENTER.lat},${CENTER.lng}`]);
  assert.match(main, /\[out:json\]/);
  assert.match(main, /out center tags;$/);
});

test("円の半径：小数は丸め、10000m を超えるときは 10000m に切る", () => {
  const [a, a2] = overpassQueries({ center: CENTER, radius: 1234.6 });
  assert.ok(aroundOf(a).length > 0 && aroundOf(a).every((x) => x === `1235,${CENTER.lat},${CENTER.lng}`));
  assert.deepEqual(aroundOf(a2), [`1235,${CENTER.lat},${CENTER.lng}`]);
  const [b, b2] = overpassQueries({ center: CENTER, radius: 20000 });
  assert.ok(aroundOf(b).every((x) => x === `10000,${CENTER.lat},${CENTER.lng}`));
  assert.deepEqual(aroundOf(b2), [`10000,${CENTER.lat},${CENTER.lng}`]);
});

test("問い合わせの本線：業種のタグ（飲食・美容・整体・不動産・教室・物販）を含み、追加は名前のある shop だけ", () => {
  const [main, extra] = overpassQueries({ center: CENTER, radius: 500 });
  for (const tag of ['"amenity"~"^(restaurant|', '"shop"~"^(hairdresser|', '"healthcare"~"^(physiotherapist|', '"office"~"^(estate_agent|', '"craft"', '"amenity"~"^(', '"leisure"~"^(dance|']) {
    assert.ok(main.includes(tag), tag);
  }
  assert.match(extra, /nwr\["shop"\]\["name"\]/);
  assert.ok(!extra.includes("amenity"), "追加の問い合わせは重い全部拾いを含まない");
});

test("範囲が町名（bbox）のときは円ではなく範囲で問い合わせる", () => {
  const [main] = overpassQueries({ center: CENTER, radius: 500, bbox: { south: 35.65, west: 139.69, north: 35.67, east: 139.71 } });
  assert.equal(aroundOf(main).length, 0);
  assert.match(main, /\(35\.65,139\.69,35\.67,139\.71\)/);
});

// ---------- 業種の分け方 ----------
test("業種：タグから業種が決まる", () => {
  assert.equal(industryOfTags({ amenity: "restaurant", cuisine: "ramen" }, "らーめん 一番"), "ラーメン・中華そば");
  assert.equal(industryOfTags({ amenity: "restaurant", cuisine: "sushi" }, "鮨 たけ"), "寿司・割烹");
  assert.equal(industryOfTags({ amenity: "cafe" }, "喫茶 みどり"), "カフェ・喫茶");
  assert.equal(industryOfTags({ amenity: "bar" }, "バー ルナ"), "バー・スナック");
  assert.equal(industryOfTags({ shop: "hairdresser" }, "ヘア サロン"), "美容室（ヘア）");
  assert.equal(industryOfTags({ shop: "nail" }, "ネイル"), "ネイル・まつげ");
  assert.equal(industryOfTags({ healthcare: "physiotherapist" }, "さくら整骨院"), "整骨院・接骨院");
  assert.equal(industryOfTags({ healthcare: "physiotherapist" }, "整体 さくら"), "整体・カイロ");
  assert.equal(industryOfTags({ healthcare: "acupuncture" }, "鍼灸院"), "鍼灸");
  assert.equal(industryOfTags({ office: "estate_agent" }, "不動産 まるやま"), "賃貸仲介");
  assert.equal(industryOfTags({ office: "estate_agent" }, "買取 まるやま"), "売買・買取");
  assert.equal(industryOfTags({ amenity: "music_school" }, "音楽教室"), "学習塾（個別指導・小中高）");
  assert.equal(industryOfTags({ amenity: "language_school" }, "英会話"), "スクール（語学・教習・専門）");
  assert.equal(industryOfTags({ shop: "florist" }, "花の店"), "花屋・園芸・ペット");
  assert.equal(industryOfTags({ craft: "painter" }, "塗装 山田"), "外壁・屋根塗装");
});

test("業種：どれにも入らないものは店として扱わない（空）", () => {
  assert.equal(industryOfTags({}, "名前だけ"), "");
  assert.equal(industryOfTags({ shop: "vacant" }, "空き"), "");
});

// ---------- 除外（サイトあり・チェーン）と分類 ----------
const el = (id, tags, dLat = 0, dLng = 0) => ({ type: "node", id, lat: CENTER.lat + dLat, lon: CENTER.lng + dLng, tags });

test("除外：ウェブサイトのある店は外し、サイトなしの店だけ残す", () => {
  const shops = shopsOfElements([
    el(1, { amenity: "restaurant", cuisine: "ramen", name: "独立ラーメン 一番" }),
    el(2, { amenity: "restaurant", cuisine: "ramen", name: "サイトあり食堂", website: "https://example.jp" }),
    el(3, { amenity: "restaurant", cuisine: "ramen", name: "SNSだけの店", "contact:instagram": "shop_insta" }),
  ]);
  const ids = publishable(shops).map((s) => s.name);
  assert.ok(ids.includes("独立ラーメン 一番"));
  assert.ok(!ids.includes("サイトあり食堂"));
});

test("除外：OSM の brand の印がある店は外す", () => {
  const shops = shopsOfElements([
    el(1, { shop: "hairdresser", name: "独立美容室 さくら" }),
    el(2, { shop: "hairdresser", name: "系列美容室 ふじ", brand: "ヘアブランドX" }),
  ]);
  assert.deepEqual(publishable(shops).map((s) => s.name), ["独立美容室 さくら"]);
});

test("除外：既知のチェーン名（表記のゆれ込み）は外し、似た独立店は残す", () => {
  const shops = shopsOfElements([
    el(1, { amenity: "restaurant", cuisine: "ramen", name: "セブン‐イレブン 新宿店" }),
    el(2, { shop: "hairdresser", name: "りらくる 中野店" }),
    el(3, { amenity: "restaurant", cuisine: "ramen", name: "ほねつぎ 山田接骨院" }),
    el(4, { amenity: "bar", name: "Dash Cafe" }),
  ]);
  const names = publishable(shops).map((s) => s.name);
  assert.deepEqual(names.sort(), ["Dash Cafe", "ほねつぎ 山田接骨院"].sort());
});

test("除外：同じブランドが検索の中に2件以上あれば、サイトなしでもチェーンとして外す", () => {
  const shops = shopsOfElements([
    el(1, { shop: "hairdresser", name: "ふじサロン 渋谷店" }, 0.001, 0),
    el(2, { shop: "hairdresser", name: "ふじサロン 新宿店" }, 0.002, 0),
    el(3, { shop: "hairdresser", name: "まるやまヘア" }, 0.003, 0),
  ]);
  assert.deepEqual(publishable(shops).map((s) => s.name), ["まるやまヘア"]);
});

test("分類：food は飲食、other は飲食以外、all は両方。中心から近い順に並ぶ", () => {
  const shops = shopsOfElements([
    el(1, { amenity: "restaurant", cuisine: "ramen", name: "遠いラーメン" }, 0.009, 0),
    el(2, { shop: "hairdresser", name: "近い美容室" }, 0.001, 0),
    el(3, { amenity: "cafe", name: "中くらいのカフェ" }, 0.004, 0),
  ]);
  const names = (c) => filterByCategory(shops, c, CENTER).map((s) => s.name);
  assert.deepEqual(names("food"), ["中くらいのカフェ", "遠いラーメン"]);
  assert.deepEqual(names("other"), ["近い美容室"]);
  assert.deepEqual(names("all"), ["近い美容室", "中くらいのカフェ", "遠いラーメン"]);
  assert.equal(shops.find((s) => s.name === "中くらいのカフェ").group, "food");
  assert.equal(shops.find((s) => s.name === "近い美容室").group, "other");
});

test("除外は分類より先に効く：飲食（food）でもサイトありは出ない", () => {
  const shops = shopsOfElements([el(1, { amenity: "cafe", name: "サイトある喫茶", website: "https://x.example" })]);
  assert.deepEqual(filterByCategory(shops, "food", CENTER), []);
  assert.deepEqual(filterByCategory(shops, "all", CENTER), []);
});

test("ページ：20件ずつ区切り、次があるかを返す", () => {
  const sorted = Array.from({ length: 45 }, (_, i) => ({ id: String(i) }));
  assert.equal(PAGE_SIZE, 20);
  assert.equal(pageOf(sorted, 1).shops.length, 20);
  assert.equal(pageOf(sorted, 1).hasMore, true);
  assert.equal(pageOf(sorted, 3).shops.length, 5);
  assert.equal(pageOf(sorted, 3).hasMore, false);
  assert.equal(pageOf(sorted, 3).total, 45);
  assert.equal(MAX_PAGES, 10);
});

// ---------- 円の条件の保存（同じ円なら使い回す） ----------
const memCache = () => { const m = new Map(); return {
  m,
  match: async (k) => (m.has(k) ? new Response(m.get(k), { headers: { "Content-Type": "application/json" } }) : undefined),
  put: async (k, r) => { m.set(k, await r.text()); },
}; };
const fakeFetch = (elements, log, { failExtra = false } = {}) => async (url, init) => {
  const q = decodeURIComponent(String(init.body).replace(/^data=/, ""));
  log.push(q);
  if (failExtra && !q.includes("amenity")) return { ok: false, status: 504 };
  return { ok: true, status: 200, json: async () => ({ elements }) };
};

test("円の検索：同じ中心・半径なら2回目は Overpass を呼ばない", async () => {
  const log = [];
  const cache = memCache();
  const elements = [el(1, { amenity: "restaurant", cuisine: "ramen", name: "独立ラーメン" }, 0.001, 0)];
  const geo = { center: CENTER, radius: 1000, town: false };
  const hits1 = [];
  const first = await loadPool({ cache, geo, hits: hits1, fetchImpl: fakeFetch(elements, log) });
  assert.equal(first.length, 1);
  assert.deepEqual(hits1, ["MISS"]);
  assert.equal(log.length, 2); // 本線＋追加
  const hits2 = [];
  const second = await loadPool({ cache, geo, hits: hits2, fetchImpl: fakeFetch([], log) });
  assert.deepEqual(hits2, ["HIT"]);
  assert.equal(log.length, 2);
  assert.equal(second.length, 1);
});

test("円の検索：半径が違えば別の検索になる（保存を使い回さない）", () => {
  const a = areaBaseKey({ center: CENTER, radius: 1000 });
  const b = areaBaseKey({ center: CENTER, radius: 1500 });
  const c = areaBaseKey({ center: near(0.0001, 0), radius: 1000 });
  assert.notEqual(a, b);
  assert.notEqual(a, c);
  assert.equal(a, areaBaseKey({ center: { lat: CENTER.lat, lng: CENTER.lng }, radius: 1000.2 }));
});

test("円の検索：追加の問い合わせが失敗しても、本線の結果は使う", async () => {
  const log = [];
  const elements = [el(1, { amenity: "cafe", name: "独立カフェ" }, 0.001, 0)];
  const shops = await loadPool({ cache: null, geo: { center: CENTER, radius: 800 }, fetchImpl: fakeFetch(elements, log, { failExtra: true }) });
  assert.deepEqual(shops.map((s) => s.name), ["独立カフェ"]);
});

test("円の検索：すべての Overpass が落ちたら失敗（理由つき）になり、保存されない", async () => {
  const cache = memCache();
  const bad = async () => ({ ok: false, status: 429 });
  await assert.rejects(
    loadPool({ cache, geo: { center: CENTER, radius: 800 }, fetchImpl: bad }),
    (e) => e.reason === "OVERPASS" && e.detail.split(" / ").length === OVERPASS_MIRRORS.length,
  );
  assert.equal(cache.m.size, 0);
});

test("Overpass の取り出し：ミラーを順に切り替える", async () => {
  const hosts = [];
  const f = async (url) => { hosts.push(new URL(url).hostname); return hosts.length < 2 ? { ok: false, status: 503 } : { ok: true, json: async () => ({ elements: [] }) }; };
  assert.deepEqual(await overpassFetch("[out:json];out;", f), []);
  assert.equal(hosts.length, 2);
  assert.notEqual(hosts[0], hosts[1]);
});

console.log("maplist-search.test: done");
