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
