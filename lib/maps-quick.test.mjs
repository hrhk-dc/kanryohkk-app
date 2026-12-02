// すぐ返す版（/api/maps-info?quick=1）の、リンクだけで分かる情報
import { test } from "node:test";
import assert from "node:assert/strict";
import { quickInfo, parseMapsUrl } from "./maps-lookup.js";

test("店のページのリンク：店名と座標。チェーン店は業種も入る", () => {
  const u = "https://www.google.com/maps/place/" + encodeURIComponent("スターバックス コーヒー 渋谷店") + "/@35.659,139.70,17z/data=!3d35.6595!4d139.7005";
  const q = quickInfo(parseMapsUrl(u));
  assert.equal(q.name, "スターバックス コーヒー 渋谷店");
  assert.equal(q.lat, 35.6595);
  assert.equal(q.lng, 139.7005);
  assert.equal(q.category, "飲食店");
  assert.equal(q.address, "");
});

test("検索の形のリンク：店名と住所を分け、県・市まで入る", () => {
  const u = "https://www.google.com/maps/search/" + encodeURIComponent("ラーメン太郎 埼玉県蕨市中央1-2-3");
  const q = quickInfo(parseMapsUrl(u));
  assert.equal(q.name, "ラーメン太郎");
  assert.equal(q.address, "埼玉県蕨市中央1-2-3");
  assert.equal(q.prefecture, "埼玉県");
  assert.equal(q.city, "蕨市");
  assert.equal(q.area, "埼玉県蕨市");
});

test("業種は、推定しかできないときは空のまま（通常版にまかせる）", () => {
  const u = "https://www.google.com/maps/place/" + encodeURIComponent("まるいち") + "/@35.1,139.1,17z";
  const q = quickInfo(parseMapsUrl(u));
  assert.equal(q.category, "");
});
