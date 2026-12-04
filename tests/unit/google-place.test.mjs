// リンク読み取りの作り直し：実例（ドドハン）の展開後URLと、実際に取ったGoogleマップの応答で確認する
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { placeRef, lookupGooglePlace, parseHours } from "../../lib/google-place.js";
import { parseMapsUrl, splitNameAndAddress, splitAddress } from "../../lib/maps-lookup.js";

const FINAL = "https://maps.google.com/?q=%E3%80%92175-0082+%E6%9D%B1%E4%BA%AC%E9%83%BD%E6%9D%BF%E6%A9%8B%E5%8C%BA%E9%AB%98%E5%B3%B6%E5%B9%B3%EF%BC%91%E4%B8%81%E7%9B%AE%EF%BC%96%EF%BC%92%E2%88%92%EF%BC%96+%E7%AC%AC%EF%BC%92%E3%82%B3%E3%83%BC%E3%83%9D%E8%8D%92%E4%BA%95+%EF%BC%91%EF%BC%90%EF%BC%96%E5%8F%B7+%E3%83%89%E3%83%89%E3%83%8F%E3%83%B3/%EF%BC%A4%EF%BD%8F%EF%BC%A4%EF%BD%8F%EF%BC%A8%EF%BD%81%EF%BD%8E%E9%9F%93&ftid=0x6018ed905227d911:0xdcaadd06d142ff5d&entry=gps";
const fx = readFileSync(new URL("../fixtures/gmap-dodohan.json", import.meta.url), "utf8");
const ok = async () => ({ ok: true, text: async () => fx });

test("展開後URLから、検索の文字と店のIDを取り出す", () => {
  const r = placeRef(FINAL);
  assert.match(r.q, /ドドハン/); assert.equal(r.ftid, "0x6018ed905227d911:0xdcaadd06d142ff5d");
});
test("ドドハン：店名＝ドドハン、住所＝板橋区高島平1丁目62-6、座標、営業時間10:30〜20:00（月火水は定休）、業種＝飲食店", async () => {
  const { place: p } = await lookupGooglePlace(FINAL, ok);
  assert.equal(p.name, "ドドハン");
  assert.match(p.address, /^東京都板橋区高島平1丁目62-6/); assert.match(p.address, /コーポ荒井/);
  assert.deepEqual(splitAddress(p.address).city, "板橋区");
  assert.ok(Math.abs(p.lat - 35.7855821) < 1e-6 && Math.abs(p.lng - 139.6704713) < 1e-6);
  assert.equal(p.hours.thu, "10:30-20:00"); assert.equal(p.hours.sun, "10:30-20:00");
  assert.equal(p.hours.mon, null); assert.equal(p.hours.tue, null); assert.equal(p.hours.wed, null);
  assert.match(p.hoursText, /月：定休日/); assert.equal(p.industry.category, "飲食店");
});
test("同じ店で読み直しても同じ結果", async () => {
  const a = await lookupGooglePlace(FINAL, ok), b = await lookupGooglePlace(FINAL, ok);
  assert.deepEqual(a, b);
});
test("店のIDが違う場所・断られた・読めない応答は、店を決めずに理由を返す（従来の読み取りに戻る）", async () => {
  assert.equal((await lookupGooglePlace(FINAL.replace("0xdcaadd06d142ff5d", "0x1:0x2"), ok)).error, "同じ店が見つからない");
  assert.equal((await lookupGooglePlace(FINAL, async () => ({ ok: false, status: 429 }))).error, "http 429");
  assert.equal((await lookupGooglePlace(FINAL, async () => ({ ok: true, text: async () => "<html>" }))).error, "読めない応答");
  assert.equal((await lookupGooglePlace(FINAL, async () => { throw new Error("x"); })).error, "通信できず");
});
test("従来の読み取り（Googleに断られた時）も、建物名を店名にしない：店名＝ドドハン、住所に建物名", () => {
  const i = parseMapsUrl(FINAL);
  assert.equal(i.name, "ドドハン"); assert.match(i.addressHint, /^東京都板橋区高島平1丁目62-6/);
  assert.equal(splitNameAndAddress("〒175-0082 東京都板橋区高島平１丁目６２−６ 第２コーポ荒井 １０６号 ドドハン/ＤｏＤｏＨａｎ韓").name, "ドドハン");
  assert.equal(splitNameAndAddress("東京都渋谷区道玄坂1-2-3 ラーメン 二郎").name, "ラーメン 二郎");   // 建物の語が無い店名は、いままでどおり
});
test("営業時間の読み方：複数の時間帯・定休日・24時間", () => {
  const h = parseHours([["月", 1, [2026, 1, 5], [["11時00分～14時00分", [[11], [14]]], ["17時00分～22時30分", [[17], [22, 30]]]], 0, 1], ["火", 2, [2026, 1, 6], [["定休日"]], 0, 2], ["水", 3, [2026, 1, 7], [["24 時間営業"]], 0, 1]]);
  assert.equal(h.mon, "11:00-14:00,17:00-22:30"); assert.equal(h.tue, null); assert.equal(h.wed, "00:00-24:00"); assert.equal(h.thu, "時間不明");
});
