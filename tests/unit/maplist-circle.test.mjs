// 地図から探す：指でなぞった軌跡から円（中心・半径）を作る処理のテスト（public/maplist/draw-map.js の circleFromTrace）
// circleFromTrace は画面用の即時関数の中にあるため、そのファイルから関数の本体だけを取り出して調べる。
// 距離は Leaflet と同じ（地球の半径 6371km の大円距離）。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, "../../public/maplist/draw-map.js"), "utf8");
const m = src.match(/  function circleFromTrace\(map, pts\) \{[\s\S]*?\n  \}\n/);
assert.ok(m, "circleFromTrace が draw-map.js に見つからない");
const circleFromTrace = new Function(`return (${m[0].trim().replace(/^function circleFromTrace/, "function")});`)();

// Leaflet の map.distance と同じ（大円距離・半径 6371000m）
const map = {
  distance([la1, ln1], [la2, ln2]) {
    const R = 6371000, t = (d) => (d * Math.PI) / 180;
    const a = Math.sin(t(la2 - la1) / 2) ** 2 + Math.cos(t(la1)) * Math.cos(t(la2)) * Math.sin(t(ln2 - ln1) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  },
};
const CENTER = { lat: 35.68, lng: 139.76 };
// 中心から距離 r（m）・方位 θ の点（東西は cos で補正）
function pointAt(c, r, deg) {
  const t = (deg * Math.PI) / 180;
  const dLat = (r * Math.cos(t)) / 111320;
  const dLng = (r * Math.sin(t)) / (111320 * Math.cos((c.lat * Math.PI) / 180));
  return { lat: c.lat + dLat, lng: c.lng + dLng };
}
const ring = (c, r, n = 24) => Array.from({ length: n }, (_, i) => pointAt(c, r, (360 * i) / n));
const dist = (a, b) => map.distance([a.lat, a.lng], [b.lat, b.lng]);

test("ぐるっとなぞった円：中心と半径が元の円に近い", () => {
  const c = circleFromTrace(map, ring(CENTER, 500));
  assert.ok(c, "円ができる");
  assert.ok(dist(c, CENTER) < 1, `中心のずれ ${dist(c, CENTER).toFixed(2)}m`);
  assert.ok(Math.abs(c.radiusM - 500) <= 5, `半径 ${c.radiusM}m`);
  assert.equal(Number.isInteger(c.radiusM), true, "半径は整数（m）");
  assert.deepEqual(Object.keys(c).sort(), ["lat", "lng", "radiusM"]);
});

test("半径の大きさ：2km・ふつうの指の円（80m）でも、それぞれ近い値になる", () => {
  for (const r of [80, 2000]) {
    const c = circleFromTrace(map, ring(CENTER, r, 40));
    assert.ok(Math.abs(c.radiusM - r) / r < 0.01, `${r}m → ${c.radiusM}m`);
  }
});

test("点が少なすぎるとき（8点未満）は円にしない（ただのタップ）", () => {
  assert.equal(circleFromTrace(map, ring(CENTER, 500, 7)), null);
  assert.equal(circleFromTrace(map, []), null);
  assert.notEqual(circleFromTrace(map, ring(CENTER, 500, 8)), null);
});

test("小さすぎる円（半径30m未満）は円にしない", () => {
  assert.equal(circleFromTrace(map, ring(CENTER, 20)), null);
  assert.equal(circleFromTrace(map, ring(CENTER, 10, 30)), null);
  assert.notEqual(circleFromTrace(map, ring(CENTER, 40)), null);
});

// 現状の動き（仕様は未決）：なぞりの途中で止めた弧（半円）は、中心が弧の側へずれ、半径は元より小さくなる。
// 点の平均で中心を求めるため。直すなら、ここの期待値も一緒に変える。
test("現状：途中で止めた弧（約半円・半径1km）は、中心が弧の側へ約600m以上ずれ、半径は約750m", () => {
  const half = ring(CENTER, 1000, 48).slice(0, 25);
  const c = circleFromTrace(map, half);
  assert.ok(c, "円になる");
  const off = dist(c, CENTER);
  assert.ok(off > 550 && off < 700, `中心のずれ ${off.toFixed(0)}m`);
  assert.ok(c.radiusM > 650 && c.radiusM < 850, `半径 ${c.radiusM}m`);
});

test("同じ軌跡なら何度作っても同じ円（順番を入れ替えても同じ）", () => {
  const pts = ring(CENTER, 300, 16);
  const a = circleFromTrace(map, pts);
  const b = circleFromTrace(map, pts.slice().reverse());
  assert.equal(a.radiusM, b.radiusM);
  assert.ok(dist(a, b) < 0.001, "中心は浮動小数の丸めの差だけ");
});

test("元の軌跡を変えない（呼び出し側の配列は書き換えられない）", () => {
  const pts = ring(CENTER, 300, 12);
  const copy = JSON.stringify(pts);
  circleFromTrace(map, pts);
  assert.equal(JSON.stringify(pts), copy);
});

console.log("maplist-circle.test: done");
