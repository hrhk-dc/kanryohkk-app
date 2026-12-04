// Google マップのウェブサイト欄による除外：実際に取った応答（tests/fixtures）で、独自サイト・SNSのみ・サイトなしを判定する
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parsePlaces, pickPlace, siteKind, checkShopSite } from "../../lib/google-site.js";

const fx = (n) => readFileSync(new URL(`../fixtures/gmap-${n}.json`, import.meta.url), "utf8");
const run = async (n, shop) => checkShopSite(shop, async () => ({ ok: true, text: async () => fx(n) }));

test("魚屋路 西台駅南店：skylark.co.jp が出る → 独自サイトあり（除外）", async () => {
  const r = await run("uoyamichi", { name: "魚屋路 西台駅南店", lat: 35.7855, lng: 139.6745 });
  assert.equal(r.status, "own"); assert.match(r.url, /skylark\.co\.jp/);
});
test("salt moon：Instagramのみ → 残す", async () => {
  const p = parsePlaces(fx("saltmoon")); const hit = p.find((x) => x.name === "salt moon");
  assert.match(hit.website, /instagram\.com/);
  const r = await run("saltmoon", { name: "salt moon", lat: hit.lat, lng: hit.lng });
  assert.equal(r.status, "none");
});
test("川上青果 ベジ太郎：Facebookのみ → 残す", async () => {
  const hit = parsePlaces(fx("vegetaro")).find((x) => /ベジ太郎/.test(x.name));
  assert.equal((await run("vegetaro", { name: "川上青果 ベジ太郎", lat: hit.lat, lng: hit.lng })).status, "none");
});
test("136キッチン：ウェブサイト欄なし → 残す", async () => {
  const hit = parsePlaces(fx("kitchen136"))[0];
  const r = await run("kitchen136", { name: "136キッチン", lat: hit.lat, lng: hit.lng });
  assert.equal(r.status, "none"); assert.equal(r.url, "");
});
test("遠い別の場所の結果は採用しない（unknown）", async () => {
  const r = await run("uoyamichi", { name: "魚屋路 西台駅南店", lat: 35.9, lng: 139.9 });
  assert.equal(r.status, "unknown");
});
test("読めない応答・通信失敗・ブロックは unknown（除外も確定もしない）", async () => {
  assert.equal(parsePlaces("<html>blocked</html>"), null);
  assert.equal((await checkShopSite({ name: "x", lat: 35, lng: 139 }, async () => ({ ok: true, text: async () => "<html>" }))).status, "unknown");
  assert.equal((await checkShopSite({ name: "x", lat: 35, lng: 139 }, async () => { throw new Error("net"); })).status, "unknown");
  assert.equal((await checkShopSite({ name: "x", lat: 35, lng: 139 }, async () => ({ ok: false, status: 429 }))).status, "unknown");
});
test("判定規則：独自ドメイン＝own／SNS・ポータル・空＝none", () => {
  assert.equal(siteKind("https://www.skylark.co.jp/x?utm=1"), "own");
  for (const u of ["", "https://instagram.com/a?igshid=1", "https://www.facebook.com/a/", "https://x.com/a", "https://tabelog.com/a", "https://www.hotpepper.jp/strJ1/"]) assert.equal(siteKind(u), "none", u);
});
