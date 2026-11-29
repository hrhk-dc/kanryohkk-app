// チェーン・ウェブサイト除外の監査で見つかった漏れのテスト（node tests/unit/exclusion-audit-test.mjs）
import assert from "node:assert/strict";
import { isKnownChainName, chainIds } from "../../lib/vla-core.js";
import { websiteOf } from "../../lib/osm.js";
import { publishable } from "../../lib/osm-search.js";

// 業種ごとの主要チェーンと表記ゆれ
const chains = [
  "セブン‐イレブン 新宿店", "セブン−イレブン", "7-Eleven", "FamilyMart 渋谷", "LAWSON", "セイコーマート", "まいばすけっと",
  "McDonalds 渋谷", "マクドナルド", "スターバックス コーヒー", "STARBUCKS", "スタバ", "ミスド", "ドンキホーテ", "いきなりステーキ",
  "Ash 吉祥寺店", "HAIR&MAKE EARTH 大宮", "イレブンカット", "QB HOUSE", "ファストネイル",
  "りらくる 中野店", "てもみん", "カラダファクトリー", "ほぐしの名人",
  "UNIQLO", "GU 池袋", "H&M", "ABC-MART", "ワークマン",
  "KUMON", "くもん", "公文式 〇〇教室", "明光義塾", "ECC ジュニア", "NOVA", "ヤマハ音楽教室", "chocoZAP",
  "アパマンショップ 大宮", "エイブル", "センチュリー21", "CENTURY 21", "三井のリハウス", "ピタットハウス",
];
for (const n of chains) assert.equal(isKnownChainName(n), true, n);
// 独立店は外さない
for (const n of ["Dash Cafe", "Dashi", "スナック ひまわり", "鮨 たけ", "Trattoria Gusto", "ほねつぎ 山田接骨院", "Agua"]) {
  assert.equal(isKnownChainName(n), false, n);
}
// 検索結果のチェーン判定でも効く
assert.deepEqual([...chainIds([{ id: "a", displayName: { text: "りらくる 中野店" } }, { id: "b", displayName: { text: "整体 さくら" } }])], ["a"]);
// publishable（OSM の候補プール）で名前のチェーンが外れる
assert.deepEqual(publishable([{ id: "x", name: "アパマンショップ 大宮店" }, { id: "y", name: "不動産 まるやま" }]).map((s) => s.id), ["y"]);

// website 系タグの表記ゆれ
for (const k of ["website", "contact:website", "url", "homepage", "contact:homepage", "website:ja", "website:en-US", "website:official",
  "website_1", "website:2", "web_site", "home_page", "Website", "contact:url", "url:official"]) {
  assert.equal(websiteOf({ [k]: "https://x.example" }), "https://x.example", k);
}
for (const k of ["source:website", "image", "website_note_x:"]) assert.equal(websiteOf({ [k]: "x" }), "", k);
assert.equal(websiteOf({ website: "  " }), "");
console.log("exclusion-audit-test: ok");
