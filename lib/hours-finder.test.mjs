import assert from "node:assert/strict";
import { withInfoLines, hoursOfTags, findNamedPlace, nominatimNamedPlace } from "./hours-finder.js";

const q = withInfoLines(`[out:json];\n(\n  nwr["shop"](around:150,1,2);\n);\nout center tags;`, 35.8, 139.68, 150);
assert.match(q, /nwr\["name"\]\["opening_hours"\]\(around:150,35.8,139.68\);/);
assert.match(q, /\);\nout center tags;$/);
// 読める表記は曜日ごと、読めない表記はそのまま
assert.equal(hoursOfTags({ opening_hours: "Mo-Su 10:00-20:00" }).split("\n")[0], "月：10:00〜20:00");
assert.equal(hoursOfTags({ opening_hours: "平日 10時から19時" }), "平日 10時から19時");
assert.equal(hoursOfTags({}), "");
// 店の一覧に無い種類（例：shop=florist）でも、名前が合えば使う。名前が違う近くの場所は使わない
const els = [
  { type: "node", id: 1, lat: 35.80001, lon: 139.68001, tags: { name: "となりの店", opening_hours: "Mo-Su 09:00-17:00" } },
  { type: "node", id: 2, lat: 35.8003, lon: 139.6803, tags: { name: "花屋 ルピナス", shop: "florist", opening_hours: "Tu-Su 10:00-19:00" } },
];
assert.equal(findNamedPlace(els, "花屋 ルピナス 蕨店", 35.8, 139.68)?.el.id, 2);
assert.equal(findNamedPlace(els, "まったく別の店", 35.8, 139.68), null);
// Nominatim（偽の fetch）：extratags の営業時間・サイト
const fake = async (url) => {
  assert.match(url, /bounded=1/); assert.match(url, /extratags=1/);
  return { ok: true, json: async () => [{ lat: "35.8002", lon: "139.6801", name: "ルピナス", namedetails: { name: "ルピナス" }, extratags: { opening_hours: "Mo-Fr 10:00-18:00", website: "https://lupinus.example.jp" } }] };
};
const n = await nominatimNamedPlace("ルピナス", 35.8, 139.68, fake);
assert.equal(n.hours.split("\n")[0], "月：10:00〜18:00");
assert.equal(n.website, "https://lupinus.example.jp");
console.log("hours-finder ok");
