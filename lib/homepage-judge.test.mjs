// ホームページ有無の判定（SNSだけ・ポータルだけは「なし」、独自ドメインが1つでもあれば「あり」）
import test from "node:test";
import assert from "node:assert/strict";
import { websiteOf, shopOfElement, homepageUrlsOf } from "./osm.js";
import { filterByCategory } from "./osm-search.js";

const has = (tags) => websiteOf(tags) !== "";
test("公式サイトURLあり → あり（除外）", () => assert.ok(has({ website: "https://shop.example.jp" })));
test("contact:website に公式サイト → あり", () => assert.ok(has({ "contact:website": "https://shop.example.jp" })));
test("url / website:ja / reservation:website（独自ドメイン）→ あり", () => {
  assert.ok(has({ url: "shop.example.jp" }));
  assert.ok(has({ "website:ja": "https://shop.example.jp" }));
  assert.ok(has({ "reservation:website": "https://shop.example.jp/reserve" }));
});
test("末尾に見えない文字が付いた url（alaturca.jp＋U+200E）→ あり", () => assert.ok(has({ url: "alaturca.jp‎" })));
test("website無し → なし（残る）", () => assert.ok(!has({ name: "店" })));
test("Instagramのみ・Facebookのみ・X・TikTok・YouTube・LINE → なし（残る）", () => {
  for (const u of ["https://www.instagram.com/abc/", "https://facebook.com/abc", "https://m.facebook.com/abc", "https://x.com/abc", "https://twitter.com/abc", "https://www.tiktok.com/@abc", "https://youtube.com/@abc", "https://lin.ee/abc", "https://line.me/R/ti/p/@abc"])
    assert.ok(!has({ website: u }), u);
});
test("SNS＋独自ドメインが両方 → あり（1つでもあれば除外）", () => {
  assert.ok(has({ website: "https://instagram.com/abc", "contact:website": "https://shop.example.jp" }));
  assert.ok(has({ website: "https://instagram.com/abc;https://shop.example.jp" }));
});
test("ポータルだけ（食べログ・ホットペッパー・Googleマップ）→ なし", () => {
  for (const u of ["https://tabelog.com/tokyo/A1/A2/1/", "https://beauty.hotpepper.jp/slnH1/", "https://www.hotpepper.jp/strJ1/", "https://maps.app.goo.gl/x", "https://www.google.com/maps/place/x"])
    assert.ok(!has({ website: u }), u);
});
test("紛らわしい名前のドメインはSNS扱いしない（notinstagram.com は独自ドメイン）", () => assert.ok(has({ website: "https://notinstagram.com" })));
test("「no」などドメインでない値は無視", () => assert.ok(!has({ website: "no" })));
test("サイト欄のInstagramはinstaに補う", () => {
  const s = shopOfElement({ type: "node", id: 1, lat: 35.6, lon: 139.7, tags: { name: "店", amenity: "cafe", website: "https://www.instagram.com/my_cafe/" } });
  assert.equal(s.website, ""); assert.equal(s.insta, "my_cafe");
});
test("検索結果の出口：一覧に残るのはサイトなし・SNSのみの店だけ（件数も同じ）", () => {
  const el = (id, tags) => shopOfElement({ type: "node", id, lat: 35.6, lon: 139.7, tags: { name: "店" + id, amenity: "restaurant", ...tags } });
  const shops = [el(1, { website: "https://a.example" }), el(2, { website: "https://instagram.com/b" }), el(3, {}), el(4, { "contact:website": "https://d.example" }), el(5, { url: "https://tabelog.com/x" })];
  const out = filterByCategory(shops, "all", { lat: 35.6, lng: 139.7 });
  assert.deepEqual(out.map((s) => s.id).sort(), ["osm:node/2", "osm:node/3", "osm:node/5"]);
});

// ---- 住所・営業時間（同じ便の追加分） ----
import { addressOf } from "./osm.js";
test("住所：番・号まで組み立てる／無い部分は埋めない", () => {
  assert.equal(addressOf({ "addr:province": "東京都", "addr:city": "渋谷区", "addr:neighbourhood": "宇田川町", "addr:block_number": "28", "addr:housenumber": "15" }), "東京都渋谷区宇田川町28-15");
  assert.equal(addressOf({ "addr:city": "渋谷区", "addr:quarter": "道玄坂", "addr:neighbourhood": "2", "addr:housenumber": "10" }), "渋谷区道玄坂2丁目10");
  assert.equal(addressOf({ "addr:city": "渋谷区", "addr:suburb": "神南", "addr:quarter": "1", "addr:neighbourhood": "20", "addr:housenumber": "Gビル渋谷01" }), "渋谷区神南1丁目20 Gビル渋谷01");
  assert.equal(addressOf({ name: "x" }), "");
});
test("営業時間：読める書き方は整形、読めない書き方は原文を持つ", () => {
  const mk = (oh) => shopOfElement({ type: "node", id: 7, lat: 35.6, lon: 139.7, tags: { name: "店", amenity: "cafe", opening_hours: oh } });
  assert.equal(mk("Mo-Fr 11:00-14:00,17:00-22:00; Sa,Su 10:00-20:00").hours.mon, "11:00〜14:00 / 17:00〜22:00");
  assert.equal(mk("Mo-Fr 11:00-14:00,17:00-22:00; Sa,Su 10:00-20:00").hoursRaw, "");
  const bad = mk("12:00-14:30 sat sun , 17:30-23:00 22 last order");
  assert.equal(bad.hoursRaw, "12:00-14:30 sat sun , 17:30-23:00 22 last order");
});

// ---- チェーン除外（ブランド系タグ＋店名の照合）と、候補の拡大 ----
test("チェーン：brand・operator・店名のどれでも外れる／個人店は残る", () => {
  const el = (id, name, tags = {}) => shopOfElement({ type: "node", id, lat: 35.6, lon: 139.7, tags: { name, amenity: "restaurant", ...tags } });
  const shops = [el(1, "喫茶みどり", { brand: "ドトール" }), el(2, "ある店", { operator: "すき家" }), el(3, "すき家 渋谷店"), el(4, "珈琲あおぞら"), el(5, "ブランドなし食堂", { "brand:wikidata": "Q1" })];
  const out = filterByCategory(shops, "all", { lat: 35.6, lng: 139.7 }).map((s) => s.id);
  assert.deepEqual(out, ["osm:node/4"]);
});
test("候補の拡大：類似タグと分類できない店も「その他」に残る", () => {
  const ind = (tags) => shopOfElement({ type: "node", id: 1, lat: 35.6, lon: 139.7, tags: { name: "店", ...tags } })?.industry;
  assert.equal(ind({ amenity: "prep_school" }), "学習塾（個別指導・小中高）");
  assert.equal(ind({ shop: "tea" }), "カフェ・喫茶");
  assert.equal(ind({ healthcare: "alternative" }), "リラクゼーション");
  assert.equal(ind({ craft: "tiler" }), "工務店・注文住宅・リフォーム");
  assert.equal(ind({ shop: "jewelry" }), "靴・バッグ・小物");
  assert.equal(ind({ shop: "stationery" }), "雑貨・文具・書店"); // 物を売る店は「小売・販売店」の子ジャンルへ
  assert.equal(ind({ shop: "vacuum_cleaner" }), "汎用（例：クリーニング）"); // どれにも入らない店は「その他」に残す
  assert.equal(ind({ amenity: "bench" }), undefined);
});
