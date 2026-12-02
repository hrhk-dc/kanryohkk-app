import assert from "node:assert/strict";
import { hoursFromJsonLd, hoursFromPageText, hoursFromWebsite, siteUrlForHours } from "./shop-hours.js";
import { altNamesOf } from "./osm.js";
import { pickShop } from "./maps-lookup.js";

// JSON-LD（openingHoursSpecification。昼・夜の2つ）
const ld = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Restaurant","openingHoursSpecification":[
 {"@type":"OpeningHoursSpecification","dayOfWeek":["https://schema.org/Monday","Tuesday","Wednesday","Thursday","Friday"],"opens":"11:00","closes":"14:00"},
 {"@type":"OpeningHoursSpecification","dayOfWeek":["Monday","Tuesday","Wednesday","Thursday","Friday"],"opens":"17:00:00","closes":"22:00:00"},
 {"dayOfWeek":"Saturday","opens":"11:00","closes":"21:00"}]}</script>`;
assert.equal(hoursFromJsonLd(ld), "月：11:00〜14:00 / 17:00〜22:00\n火：11:00〜14:00 / 17:00〜22:00\n水：11:00〜14:00 / 17:00〜22:00\n木：11:00〜14:00 / 17:00〜22:00\n金：11:00〜14:00 / 17:00〜22:00\n土：11:00〜21:00\n日：定休日");
// JSON-LD（openingHours の文字）・@graph の中
assert.equal(hoursFromJsonLd(`<script type="application/ld+json">{"@graph":[{"@type":"HairSalon","openingHours":["Tu-Su 10:00-19:00"]}]}</script>`).split("\n")[0], "月：定休日");
assert.equal(hoursFromJsonLd(`<script type="application/ld+json">{broken</script>`), "");
// 本文の「営業時間」
assert.equal(hoursFromPageText(`<dl><dt>営業時間</dt><dd>11:30～15:00 / 17:30～23:00（L.O.22:30）</dd><dt>定休日</dt><dd>月曜日</dd><dt>TEL</dt><dd>03-1234-5678</dd></dl>`), "11:30～15:00 / 17:30～23:00（L.O.22:30）\n定休日：月曜日");
assert.equal(hoursFromPageText(`<p>営業時間：10時〜19時 住所：東京都</p>`), "10時〜19時");
assert.equal(hoursFromPageText(`<p>営業時間についてのお知らせ</p>`), "");
// SNS・口コミサイトは開かない
assert.equal(siteUrlForHours("https://www.instagram.com/shop"), "");
assert.equal(siteUrlForHours("https://tabelog.com/tokyo/A1/"), "");
assert.equal(siteUrlForHours("example.jp"), "https://example.jp/");
// サイトを開く（偽の fetch）
const fakeFetch = async () => ({ ok: true, headers: { get: () => "text/html; charset=utf-8" }, text: async () => ld });
assert.equal((await hoursFromWebsite("https://example.jp", fakeFetch)).source, "お店のサイトから");
assert.deepEqual(await hoursFromWebsite("https://instagram.com/x", fakeFetch), { hours: "", source: "" });
// 別名：name:ja・name:en・ブランド＋支店
assert.deepEqual(altNamesOf({ name: "Cafe Lumo", "name:ja": "カフェ ルモ", brand: "ルモ", branch: "蕨店" }, "Cafe Lumo"), ["カフェ ルモ", "ルモ 蕨店"]);
const shops = [{ id: "a", name: "Cafe Lumo", altNames: ["カフェ ルモ"], lat: 35.8, lng: 139.68 }];
assert.equal(pickShop(shops, "カフェ ルモ", 35.8, 139.68)?.id, "a");
console.log("shop-hours ok");
