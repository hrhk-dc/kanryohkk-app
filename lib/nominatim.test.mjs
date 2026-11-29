// 座標 → 住所（Nominatim の応答は本物の形。通信は偽物）（実行：node lib/nominatim.test.mjs）
import assert from "node:assert/strict";
import { reverseAddressOsm, prefOfIso } from "./nominatim.js";

const fake = (address) => async () => ({ ok: true, json: async () => ({ address, display_name: "x" }) });
const join = (a) => [a.prefecture, a.city, a.ward, a.town].filter(Boolean).join("");

// 東京都：state が無く、コード（JP-13）だけ。区が city に入る（渋谷・宇田川町の本物の応答）
const tokyo = await reverseAddressOsm(35.662, 139.697, fake({ road: "井ノ頭通り", neighbourhood: "宇田川町", city: "渋谷区", "ISO3166-2-lvl4": "JP-13", postcode: "150-0042", country: "日本" }));
assert.equal(join(tokyo), "東京都渋谷区宇田川町");
// 大阪市北区：suburb が区。町名は administrative（梅田・角田町の本物の応答）
const osaka = await reverseAddressOsm(34.70, 135.50, fake({ amenity: "店", house_number: "1", administrative: "角田町", suburb: "北区", city: "大阪市", province: "大阪府", "ISO3166-2-lvl4": "JP-27" }));
assert.equal(join(osaka), "大阪府大阪市北区角田町");
// 市町村（区なし）：suburb が町名
const town = await reverseAddressOsm(0, 0, fake({ suburb: "本町", town: "小田町", state: "愛媛県" }));
assert.equal(join(town), "愛媛県小田町本町");
assert.equal(prefOfIso("JP-01"), "北海道"); assert.equal(prefOfIso("JP-47"), "沖縄県"); assert.equal(prefOfIso("US-CA"), "");
console.log("nominatim.test: 4/4 通過");
