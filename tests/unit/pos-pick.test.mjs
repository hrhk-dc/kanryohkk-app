// ピンの位置の選び方：番地まで合っている住所の位置を、リンクの推し量りや町名までの位置が上書きしない
import test from "node:test";
import assert from "node:assert/strict";
import { pickPos, distMeters } from "../../public/pos-pick.js";

const shinjuku = { lat: 35.689629, lng: 139.691772 }; // 西新宿2-8-1（国土地理院）
const farBranch = { lat: 35.7016, lng: 139.7005 }; // 同じ市内の別店舗（約1.4km）
const near = { lat: 35.68985, lng: 139.69205 };

test("店そのものの座標が最優先", () => {
  const r = pickPos([{ ...shinjuku, level: "addr", src: "link-exact" }, { ...farBranch, level: "addr", src: "addr" }]);
  assert.equal(r.pos.src, "link-exact");
});
test("番地まで分かる住所は、離れた店名推し量り（同市内の別店舗）に負けない", () => {
  const r = pickPos([{ ...farBranch, level: "addr", src: "link-guess", approx: true }, { ...shinjuku, level: "addr", src: "addr" }]);
  assert.equal(r.pos.src, "addr");
  assert.ok(distMeters(r.pos, shinjuku) < 1);
  assert.match(r.note, /離れて/);
});
test("住所と推し量りが近ければ、住所の位置を採る（食い違いの注記なし）", () => {
  const r = pickPos([{ ...near, level: "addr", src: "link-guess" }, { ...shinjuku, level: "addr", src: "addr" }]);
  assert.equal(r.pos.src, "addr");
  assert.equal(r.note, "");
});
test("住所が町名までのとき、近い推し量りは採り、町から遠い推し量りは捨てる", () => {
  const town = { ...shinjuku, level: "town", src: "addr" };
  assert.equal(pickPos([{ ...near, level: "addr", src: "link-guess" }, town]).pos.src, "link-guess");
  assert.equal(pickPos([{ ...farBranch, level: "addr", src: "link-guess" }, town]).pos.src, "addr");
});
test("市区町村までの位置では確定しない", () => {
  const r = pickPos([{ ...shinjuku, level: "city", src: "addr" }]);
  assert.equal(r.pos, null);
  assert.equal(r.why, "rough");
});
test("住所が無ければ、推し量りを採る。何も無ければ null", () => {
  assert.equal(pickPos([{ ...near, level: "addr", src: "link-guess" }]).pos.src, "link-guess");
  assert.equal(pickPos([]).pos, null);
});
test("町名までの位置は、リンクの地図の中心（view）より優先される場合も、rank が同じなら住所側", () => {
  const r = pickPos([{ ...farBranch, level: "view", src: "view" }, { ...shinjuku, level: "town", src: "addr" }]);
  assert.equal(r.pos.src, "addr");
});
