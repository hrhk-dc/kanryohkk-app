import test from "node:test";
import assert from "node:assert/strict";
import { elementOfPlace, nominatimElements, bboxOfArea } from "./osm-fallback.js";
import { shopsOfElements } from "./osm.js";

const place = { osm_type: "node", osm_id: 5, lat: "35.91", lon: "139.65", category: "amenity", type: "cafe", name: "喫茶ルポーズ", extratags: { opening_hours: "Mo-Fr 09:00-18:00" } };
test("Nominatimの1件をOverpassの要素の形にする", () => {
  const el = elementOfPlace(place);
  assert.equal(el.type, "node"); assert.equal(el.tags.amenity, "cafe"); assert.equal(el.tags.name, "喫茶ルポーズ");
  const shops = shopsOfElements([el]);
  assert.equal(shops.length, 1); assert.equal(shops[0].name, "喫茶ルポーズ");
});
test("範囲の中の店だけ・重複は1件にする。全部失敗なら例外", async () => {
  const area = { center: { lat: 35.91, lng: 139.65 }, radius: 1000 };
  const fetchImpl = async () => ({ ok: true, json: async () => [place, { ...place, osm_id: 6, lat: "36.5" }] });
  const els = await nominatimElements(area, fetchImpl, { gapMs: 0, terms: ["cafe", "bar"] });
  assert.equal(els.length, 2);   // 範囲内の1件が2語ぶん（重複は shopsOfElements で1件に）
  assert.equal(shopsOfElements(els).length, 1);
  await assert.rejects(nominatimElements(area, async () => ({ ok: false }), { gapMs: 0, terms: ["cafe"] }));
  const b = bboxOfArea(area); assert.ok(b.north > b.south && b.east > b.west);
});
