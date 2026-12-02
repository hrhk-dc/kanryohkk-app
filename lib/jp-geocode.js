// 日本の住所 → 座標。本体は public/jp-geocode.js（ブラウザとサーバーで同じものを使う）
// サーバーでは、国土地理院のあとに OpenStreetMap（Nominatim）でも探す
import { geocodeJpAddress as base } from "../public/jp-geocode.js";
import { geocodeOsm } from "./nominatim.js";

export * from "../public/jp-geocode.js";

const UA = { "User-Agent": "dc-report/1.0 (kanryohkk-app)" };
export const geocodeJpAddress = (addr, opts = {}) => base(addr, { osm: geocodeOsm, gsiHeaders: UA, ...opts });
