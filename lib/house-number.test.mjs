import { test } from "node:test";
import assert from "node:assert/strict";
import { numberOfTags, townOfTags, nearestAddress, detailAddress, withAddrLines, hasNumber } from "./house-number.js";
import { overpassQuery } from "./osm.js";

test("番と号をつなぐ", () => {
  assert.equal(numberOfTags({ "addr:block_number": "2", "addr:housenumber": "3" }), "2-3");
  assert.equal(numberOfTags({ "addr:housenumber": "2-3" }), "2-3");
  assert.equal(numberOfTags({ "addr:block_number": "2", "addr:housenumber": "2-3" }), "2-3");
  assert.equal(numberOfTags({ "addr:block_number": "5" }), "5");
  assert.equal(numberOfTags({}), "");
});
test("町と丁目", () => {
  assert.equal(townOfTags({ "addr:quarter": "中央", "addr:neighbourhood": "1丁目" }), "中央1丁目");
  assert.equal(townOfTags({ "addr:quarter": "中央", "addr:neighbourhood": "中央1丁目" }), "中央1丁目");
  assert.equal(townOfTags({ "addr:quarter": "中央" }), "中央");
});
test("一番近い番地の点を選ぶ（30mより遠いものは使わない）", () => {
  const els = [
    { type: "node", lat: 35.8200, lon: 139.6800, tags: { "addr:block_number": "9" } },
    { type: "way", center: { lat: 35.82005, lon: 139.68002 }, tags: { "addr:block_number": "2", "addr:housenumber": "3" } },
    { type: "node", lat: 35.8210, lon: 139.6800, tags: { "addr:housenumber": "99" } },
    { type: "node", lat: 35.82001, lon: 139.68001, tags: { amenity: "cafe" } },
  ];
  const n = nearestAddress(els, 35.82006, 139.68002);
  assert.equal(numberOfTags(n.tags), "2-3");
  assert.equal(nearestAddress([els[2]], 35.82, 139.68), null);
});
test("県・市・町・番地をつなぐ。町名が分からなければ使わない", () => {
  const rev = { prefecture: "埼玉県", city: "蕨市", ward: "", town: "中央一丁目" };
  const near = { tags: { "addr:block_number": "2", "addr:housenumber": "3" }, dist: 8 };
  assert.equal(detailAddress({ rev, near }).address, "埼玉県蕨市中央一丁目2-3");
  assert.equal(detailAddress({ rev: { ...rev, town: "" }, near, gsiTown: "中央一丁目" }).address, "埼玉県蕨市中央一丁目2-3");
  assert.equal(detailAddress({ rev: { ...rev, town: "" }, near }), null);
  assert.equal(detailAddress({ rev, near: null }), null);
});
test("番地が入っているか", () => {
  assert.equal(hasNumber("埼玉県蕨市中央一丁目"), false);
  assert.equal(hasNumber("埼玉県蕨市中央1丁目"), false); // 丁目だけは番地なし
  assert.equal(hasNumber("埼玉県蕨市中央一丁目2-3"), true);
});
test("店の問い合わせに住所の行を足す", () => {
  const q = withAddrLines(overpassQuery({ center: { lat: 35.8, lng: 139.6 }, radius: 150 }), 35.8, 139.6);
  assert.match(q, /addr:block_number"\]\(around:30,35\.8,139\.6\);\n\);\nout center tags;$/);
});
