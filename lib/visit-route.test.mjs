// public/visit-route.js（予定の地図：並び順の計算）のテスト。通信は使わない
import { test } from "node:test";
import assert from "node:assert/strict";
import { distM, pathLen, nearOrder, routeOrder, fmtDist, coordsFromMapsUrl, oneFingerZoom, navUrl } from "../public/visit-route.js";

// 東京駅の近くに、東西に並んだ点（約1kmおき）
const P = (i) => ({ lat: 35.68, lng: 139.76 + i * 0.011 });

test("直線距離は、だいたい合っている", () => {
  const d = distM(P(0), P(1));
  assert.ok(d > 950 && d < 1050, `約1kmのはず: ${d}`);
  assert.equal(distM(P(2), P(2)), 0);
});

test("近い順：出発点から近い順に並ぶ。出発点がなければ元の順", () => {
  const pts = [P(5), P(1), P(3)];
  assert.deepEqual(nearOrder(pts, P(0)), [1, 2, 0]);
  assert.deepEqual(nearOrder(pts, null), [0, 1, 2]);
});

test("ルートで組む：ばらばらの順でも、一直線に回る順になる", () => {
  const pts = [P(3), P(0), P(4), P(1), P(2)];
  const o = routeOrder(pts, P(-1)); // 西の端から出発
  assert.deepEqual(o.map((i) => pts[i].lng), [0, 1, 2, 3, 4].map((i) => P(i).lng));
});

test("ルートで組む：出発点がなくても、端から回る（行ったり来たりしない）", () => {
  const pts = [P(2), P(4), P(0), P(3), P(1)];
  const o = routeOrder(pts, null);
  const lngs = o.map((i) => pts[i].lng);
  const asc = [...lngs].sort((a, b) => a - b);
  assert.ok(JSON.stringify(lngs) === JSON.stringify(asc) || JSON.stringify(lngs) === JSON.stringify([...asc].reverse()));
});

test("ルートで組む：最近傍法より長くならず、交差をほどく（20か所）", () => {
  // 格子状の20か所
  const pts = [];
  for (let y = 0; y < 4; y++) for (let x = 0; x < 5; x++) pts.push({ lat: 35.6 + y * 0.01, lng: 139.7 + x * 0.01 });
  const shuffled = [7, 19, 3, 0, 12, 15, 8, 1, 18, 4, 10, 6, 14, 2, 17, 9, 16, 5, 13, 11].map((i) => pts[i]);
  const start = { lat: 35.6, lng: 139.69 };
  const o = routeOrder(shuffled, start);
  assert.equal(o.length, 20);
  assert.equal(new Set(o).size, 20);
  // 格子の蛇行（理想）に近い長さ：1区間約0.9〜1.1km×19＋出発の1区間。余裕を見て 25km 以下
  assert.ok(pathLen(shuffled, o, start) < 25000, `長すぎる: ${pathLen(shuffled, o, start)}`);
  // 元の順よりずっと短い
  assert.ok(pathLen(shuffled, o, start) < pathLen(shuffled, shuffled.map((_, i) => i), start) / 2);
});

test("ルートで組む：0〜1か所でも動く", () => {
  assert.deepEqual(routeOrder([], null), []);
  assert.deepEqual(routeOrder([P(1)], P(0)), [0]);
});

test("距離の表示", () => {
  assert.equal(fmtDist(843), "840m");
  assert.equal(fmtDist(1234), "1.2km");
  assert.equal(fmtDist(23456), "23km");
});

test("Googleマップの長いリンクから座標を読む", () => {
  assert.deepEqual(coordsFromMapsUrl("https://www.google.com/maps/place/%E3%81%84%E3%81%84%E3%81%A8%E3%81%93%E9%B6%8F/@35.8461,139.6461,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d35.8462!4d139.6468"), { lat: 35.8462, lng: 139.6468 });
  // @ は地図の表示の中心で店の場所ではない（学校などの上に立ってしまう）ので使わない
  assert.equal(coordsFromMapsUrl("https://www.google.com/maps/@35.1,139.2,15z"), null);
  assert.deepEqual(coordsFromMapsUrl("https://www.google.com/maps/@35.1,139.2,15z", true), { lat: 35.1, lng: 139.2 }); // おおよその位置としては使う
  assert.equal(coordsFromMapsUrl("https://www.google.com/maps/search/%E5%BA%97+%E4%BD%8F%E6%89%80/@35.8461,139.6461,17z"), null);
  assert.equal(coordsFromMapsUrl("https://maps.google.com/maps?q=%E5%BA%97&sll=35.1,139.2"), null);
  assert.deepEqual(coordsFromMapsUrl("https://maps.google.com/maps?q=35.5,139.5"), { lat: 35.5, lng: 139.5 });
  assert.equal(coordsFromMapsUrl("https://maps.app.goo.gl/abcdef"), null); // 短縮リンクは通信が要る
  assert.equal(coordsFromMapsUrl("https://www.google.com/maps/place/%E5%BA%97"), null);
  assert.equal(coordsFromMapsUrl("not a url"), null);
});

test("この順でナビ：最後が目的地、ほかは順に経由地（10か所まで）", () => {
  const u = new URL(navUrl([P(0), P(1), P(2)]));
  assert.equal(u.searchParams.get("destination"), "35.680000,139.782000");
  assert.equal(u.searchParams.get("waypoints"), "35.680000,139.760000|35.680000,139.771000");
  const many = new URL(navUrl(Array.from({ length: 14 }, (_, i) => P(i))));
  assert.equal(many.searchParams.get("waypoints").split("|").length, 9);
  assert.equal(navUrl([]), "");
});

test("片指ズーム：上へ動かすと拡大、下へ動かすと縮小。範囲の外には出ない", () => {
  assert.ok(oneFingerZoom(14, 500, 390) > 14); // 上へ
  assert.ok(oneFingerZoom(14, 500, 610) < 14); // 下へ
  assert.equal(oneFingerZoom(14, 500, 500), 14);
  assert.equal(oneFingerZoom(18.9, 500, 0), 19);
  assert.equal(oneFingerZoom(5.2, 100, 900), 5);
});
