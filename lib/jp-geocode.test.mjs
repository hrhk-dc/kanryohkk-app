// 住所 → 座標（予定の地図のピン）。通信は偽物（実行：node --test lib/jp-geocode.test.mjs）
import test from "node:test";
import assert from "node:assert/strict";
import { normAddr, muniOf, gsiLevel, osmTries, withArea, pickGsi, sameMuni, geocodeJpAddress, parseAddr, gsiQueries, matchGsi, kanjiToNum } from "./jp-geocode.js";

test("住所の表記をそろえる（全角・郵便番号・ダッシュ・建物名）", () => {
  assert.equal(normAddr("〒335-0022 埼玉県戸田市上戸田２丁目２１−１ 戸田ビル３F"), "埼玉県戸田市上戸田2丁目21-1");
  assert.equal(normAddr("日本、埼玉県蕨市中央1ー2ー3"), "埼玉県蕨市中央1-2-3");
  assert.equal(normAddr("埼玉県蕨市"), "埼玉県蕨市");
  assert.equal(normAddr("北海道札幌市中央区北2条西3丁目1-1 さっぽろビル"), "北海道札幌市中央区北2条西3丁目1-1");
});

test("市区町村を取り出す", () => {
  assert.equal(muniOf("埼玉県戸田市上戸田2-21-1"), "戸田市");
  assert.equal(muniOf("埼玉県さいたま市浦和区高砂3-1"), "さいたま市浦和区");
  assert.equal(muniOf("東京都新宿区市谷田町1"), "新宿区");
  assert.equal(muniOf("埼玉県北足立郡伊奈町小室1"), "北足立郡伊奈町");
  assert.equal(muniOf("町田市原町田1"), "町田市");
});

test("地理院の結果の細かさ", () => {
  assert.equal(gsiLevel("埼玉県戸田市上戸田二丁目21"), "addr");
  assert.equal(gsiLevel("埼玉県戸田市上戸田二丁目"), "town");
  assert.equal(gsiLevel("埼玉県戸田市"), "city");
});

test("Nominatim で探す順", () => {
  assert.deepEqual(osmTries("埼玉県戸田市上戸田2-21-1"), ["埼玉県戸田市上戸田2-21-1", "埼玉県戸田市上戸田二丁目", "埼玉県戸田市上戸田"]);
  assert.deepEqual(osmTries("埼玉県蕨市錦町5"), ["埼玉県蕨市錦町5", "埼玉県蕨市錦町五丁目", "埼玉県蕨市錦町"]);
  assert.deepEqual(osmTries("埼玉県戸田市"), ["埼玉県戸田市"]);
});

// 実データで見た住所の書き方（Googleマップのリンク・OpenStreetMap・手入力）。どれも同じ形にそろうこと
test("実データの住所の書き方をそろえる", () => {
  const cases = [
    ["〒335\u20100005 埼玉県蕨市錦町4丁目1\u22121 焼肉キング", "埼玉県蕨市錦町4丁目1-1"], // リンクの店名つき・特殊なダッシュ
    ["日本、〒335-0005 埼玉県蕨市錦町４−１−１ルーチェビル3階", "埼玉県蕨市錦町4-1-1"], // 全角・ビル名が続けて
    ["郵便番号335-0005 埼玉県蕨市錦町4-1-1", "埼玉県蕨市錦町4-1-1"],
    ["335-0005 埼玉県蕨市錦町4-1-1", "埼玉県蕨市錦町4-1-1"], // 〒なしの郵便番号
    ["3350005 埼玉県蕨市錦町4-1-1", "埼玉県蕨市錦町4-1-1"], // ハイフンなしの郵便番号
    ["東京都渋谷区神南一丁目22-7", "東京都渋谷区神南1丁目22-7"], // OpenStreetMap の住所（漢数字の丁目）
    ["埼玉県戸田市上戸田二丁目21番1号", "埼玉県戸田市上戸田2丁目21-1"],
    ["埼玉県戸田市上戸田二丁目二十一番一号", "埼玉県戸田市上戸田2丁目21-1"],
    ["埼玉県北足立郡伊奈町大字小室1234番地の5", "埼玉県北足立郡伊奈町大字小室1234-5"],
    ["埼玉県戸田市上戸田2-21-1-301", "埼玉県戸田市上戸田2-21-1"], // 部屋番号
    ["住所：埼玉県蕨市中央1-2-3 1F", "埼玉県蕨市中央1-2-3"],
    ["埼玉県川口市芝新町 3ー1", "埼玉県川口市芝新町3-1"],
    ["埼玉県蕨市中央1の2の3", "埼玉県蕨市中央1-2-3"],
  ];
  for (const [i, o] of cases) assert.equal(normAddr(i), o, i);
  assert.equal(kanjiToNum("二十一"), 21); assert.equal(kanjiToNum("百二"), 102); assert.equal(kanjiToNum("一〇五"), 105);
});

test("丁目・番地を分ける", () => {
  assert.deepEqual(parseAddr("埼玉県戸田市上戸田2-21-1"), { head: "埼玉県戸田市上戸田", chome: 2, nums: [21, 1], sure: false });
  assert.deepEqual(parseAddr("東京都渋谷区神南1丁目22-7"), { head: "東京都渋谷区神南", chome: 1, nums: [22, 7], sure: true });
  assert.deepEqual(parseAddr("埼玉県蕨市錦町4-1"), { head: "埼玉県蕨市錦町", chome: null, nums: [4, 1], sure: false });
});

test("地理院に聞く書き方", () => {
  assert.deepEqual(gsiQueries("埼玉県戸田市上戸田2-21-1"), ["埼玉県戸田市上戸田2-21-1", "埼玉県戸田市上戸田二丁目21-1", "埼玉県戸田市上戸田二丁目21番1号"]);
  assert.deepEqual(gsiQueries("埼玉県蕨市錦町4-1"), ["埼玉県蕨市錦町4-1", "埼玉県蕨市錦町四丁目1", "埼玉県蕨市錦町4番地1"]);
  assert.deepEqual(gsiQueries("埼玉県北足立郡伊奈町大字小室1234-5"), ["埼玉県北足立郡伊奈町大字小室1234-5", "埼玉県北足立郡伊奈町大字小室1234番地5", "埼玉県北足立郡伊奈町小室1234-5"]);
});

test("地理院の候補が住所と合うか（丁目・番地まで照らす）", () => {
  const q = "埼玉県戸田市上戸田2-21-1";
  assert.equal(matchGsi("埼玉県戸田市上戸田二丁目21", q), "addr");
  assert.equal(matchGsi("埼玉県戸田市上戸田二丁目", q), "town");
  assert.equal(matchGsi("埼玉県戸田市上戸田三丁目21", q), null); // 丁目違い
  assert.equal(matchGsi("埼玉県戸田市上戸田二丁目5", q), null); // 番地違い
  assert.equal(matchGsi("埼玉県戸田市下戸田二丁目21", q), null); // 町違い
  assert.equal(matchGsi("埼玉県戸田市", q), "city");
  assert.equal(matchGsi("埼玉県蕨市錦町四丁目1", "埼玉県蕨市錦町4-1"), "addr"); // 丁目か番地か分からない書き方
  assert.equal(matchGsi("埼玉県蕨市錦町4", "埼玉県蕨市錦町4-1"), "addr");
  assert.equal(matchGsi("埼玉県北足立郡伊奈町大字小室1234", "埼玉県北足立郡伊奈町小室1234-5"), "addr"); // 大字のあるなし
  assert.equal(matchGsi("東京都渋谷区神南一丁目22", "東京都渋谷区神南一丁目22-7"), "addr");
});

test("エリアで住所を補う", () => {
  assert.equal(withArea("上戸田2-21-1", "埼玉県戸田市"), "埼玉県戸田市上戸田2-21-1");
  assert.equal(withArea("戸田市上戸田2-21-1", "埼玉県戸田市"), "埼玉県戸田市上戸田2-21-1");
  assert.equal(withArea("埼玉県戸田市上戸田1", "東京都"), "埼玉県戸田市上戸田1");
  assert.equal(withArea("戸田市上戸田1", ""), "戸田市上戸田1");
  assert.equal(withArea("錦町4-1-1", "埼玉県蕨市"), "埼玉県蕨市錦町4-1-1"); // 町名から書いた住所
  assert.equal(withArea("川口市芝新町3-1", "埼玉県蕨市"), "埼玉県川口市芝新町3-1"); // 別の市なら県だけ
});

test("同じ市区町村の候補だけ使う", () => {
  assert.ok(sameMuni("21, 上戸田二丁目, 戸田市, 埼玉県", "埼玉県戸田市上戸田2-21-1"));
  assert.ok(sameMuni("高砂三丁目, 浦和区, さいたま市, 埼玉県", "埼玉県さいたま市浦和区高砂3"));
  assert.ok(!sameMuni("中央, 千代田区, 東京都", "埼玉県蕨市中央1-2-3"));
  const g = [
    { geometry: { coordinates: [139.0, 35.0] }, properties: { title: "東京都千代田区中央" } },
    { geometry: { coordinates: [139.68, 35.82] }, properties: { title: "埼玉県蕨市中央一丁目" } },
    { geometry: { coordinates: [139.681, 35.821] }, properties: { title: "埼玉県蕨市中央一丁目2" } },
  ];
  const p = pickGsi(g, "埼玉県蕨市中央1-2-3");
  assert.equal(p.level, "addr"); assert.equal(p.lat, 35.821);
});

const res = (body) => ({ ok: true, json: async () => body });
const fakeFetch = (gsi, osm) => async (url) => {
  if (url.includes("gsi.go.jp")) return res(gsi);
  const q = decodeURIComponent(/[?&]q=([^&]+)/.exec(url)[1]);
  return res(osm[q] ? [osm[q]] : []);
};
const noPause = async () => {};

test("地理院で番地まで分かれば、それを使う", async () => {
  const f = fakeFetch([{ geometry: { coordinates: [139.68, 35.81] }, properties: { title: "埼玉県戸田市上戸田二丁目21" } }], {});
  const r = await geocodeJpAddress("埼玉県戸田市上戸田2-21-1", { fetchImpl: f, pause: noPause });
  assert.equal(r.level, "addr"); assert.equal(r.src, "gsi");
});

test("地理院の1つ目の書き方で合わなくても、漢数字の丁目の書き方で当てる", async () => {
  const f = async (url) => {
    if (url.includes("gsi.go.jp")) {
      const q = decodeURIComponent(/q=([^&]+)/.exec(url)[1]);
      return res(q.includes("二丁目") ? [{ geometry: { coordinates: [139.68, 35.81] }, properties: { title: "埼玉県戸田市上戸田二丁目21" } }]
        : [{ geometry: { coordinates: [139.6, 35.8] }, properties: { title: "埼玉県戸田市上戸田" } }]);
    }
    return res([]);
  };
  const r = await geocodeJpAddress("〒335-0022 埼玉県戸田市上戸田２−２１−１ 戸田ビル3F", { fetchImpl: f, pause: async () => {} });
  assert.equal(r.level, "addr"); assert.equal(r.lat, 35.81);
});

test("地理院が市までのときは、Nominatim で丁目まで探す", async () => {
  const f = fakeFetch([{ geometry: { coordinates: [139.6, 35.8] }, properties: { title: "埼玉県戸田市" } }], {
    "埼玉県戸田市上戸田2-21-1": { lat: "35.8", lon: "139.6", addresstype: "city", display_name: "戸田市, 埼玉県" },
    "埼玉県戸田市上戸田二丁目": { lat: "35.81", lon: "139.68", addresstype: "quarter", display_name: "上戸田二丁目, 戸田市, 埼玉県" },
  });
  const r = await geocodeJpAddress("埼玉県戸田市上戸田2-21-1", { fetchImpl: f, pause: noPause });
  assert.equal(r.level, "town"); assert.equal(r.lat, 35.81);
});

test("市までしか分からないときは city（ピンは立てない）", async () => {
  const f = fakeFetch([], { "埼玉県戸田市": { lat: "35.8", lon: "139.6", addresstype: "city", display_name: "戸田市, 埼玉県" } });
  const r = await geocodeJpAddress("埼玉県戸田市", { fetchImpl: f, pause: noPause });
  assert.equal(r.level, "city");
});

test("地理院が使えなくても Nominatim で探す", async () => {
  const f = async (url) => {
    if (url.includes("gsi.go.jp")) return { ok: false, status: 503, json: async () => ({}) };
    return res([{ lat: "35.82", lon: "139.68", addresstype: "building", display_name: "1, 中央一丁目, 蕨市, 埼玉県" }]);
  };
  const r = await geocodeJpAddress("埼玉県蕨市中央1-2-3", { fetchImpl: f, pause: noPause });
  assert.equal(r.level, "addr"); assert.equal(r.src, "osm");
});

test("ブラウザ用（public/jp-geocode.js）：名乗りのヘッダーを付けず、OpenStreetMap は呼ばない", async () => {
  const { geocodeJpAddress: browserGeo } = await import("../public/jp-geocode.js");
  const calls = [];
  const fetchImpl = async (url, opt) => {
    calls.push({ url, opt });
    if (!url.includes("msearch.gsi.go.jp")) throw new Error("GSI 以外は呼ばない");
    return { ok: true, json: async () => [{ geometry: { coordinates: [139.6797, 35.8176] }, properties: { title: "埼玉県戸田市上戸田二丁目21" } }] };
  };
  const hit = await browserGeo("埼玉県戸田市上戸田2丁目21-1", { fetchImpl });
  assert.equal(hit.level, "addr");
  assert.equal(hit.src, "gsi");
  assert.equal(calls[0].opt, undefined);
  // 地理院に聞けない（CORS など）ときは、例外にしてサーバーに任せる
  await assert.rejects(browserGeo("埼玉県戸田市上戸田2丁目21-1", { fetchImpl: async () => { throw new TypeError("Failed to fetch"); } }));
});
// 店名だけの検索で、同じ名前の別の街の店（板橋区）に当たっても、戸田市の店には採用しない
test("sameMuni：地域が食い違う店名検索の結果は採用しない", () => {
  assert.equal(sameMuni("亀井鮨, 志村, 板橋区, 東京都", "埼玉県戸田市"), false);
  assert.equal(sameMuni("亀井鮨, 上戸田, 戸田市, 埼玉県", "戸田市"), true);
  assert.equal(sameMuni("亀井鮨, 板橋区, 東京都", ""), true); // 地域が分からないときは確かめられない
});
