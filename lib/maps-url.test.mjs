// 短縮URLの展開のテスト（実行：node lib/maps-url.test.mjs）。通信は偽物の fetch で行う
import assert from "node:assert/strict";
import { expandMapsUrl, isShortUrl, isMapsUrl, longUrlFromHtml } from "./maps-url.js";
import { onRequestGet } from "../functions/api/maps-info.js";

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log("PASS  " + name); };

const LONG = "https://www.google.com/maps/place/%E3%83%86%E3%82%B9%E3%83%88%E5%AF%BF%E5%8F%B8/@35.6595,139.7005,17z/data=!4m2!3m1!1s0x0:0x0";
const res = (status, { location, body } = {}) => ({
  status,
  headers: { get: (k) => (k.toLowerCase() === "location" ? location || null : null) },
  text: async () => body || "",
});
const seq = (...rs) => { const calls = []; const f = async (u, init) => { calls.push({ u, init }); const r = rs.shift(); if (r instanceof Error) throw r; return r; }; f.calls = calls; return f; };

await t("判定：短縮URLと長いURL", () => {
  assert.equal(isShortUrl("https://maps.app.goo.gl/abc123"), true);
  assert.equal(isShortUrl("https://goo.gl/maps/abc123"), true);
  assert.equal(isShortUrl(LONG), false);
  assert.equal(isMapsUrl("https://maps.app.goo.gl/abc123"), true);
  assert.equal(isMapsUrl(LONG), true);
  assert.equal(isMapsUrl("https://example.com/maps/x"), false);
  assert.equal(isMapsUrl("not a url"), false);
});

await t("長いURLは通信せず、そのまま返す（回帰）", async () => {
  const f = seq();
  const r = await expandMapsUrl(LONG, f);
  assert.equal(r.url, LONG);
  assert.equal(r.expanded, false);
  assert.equal(f.calls.length, 0);
});

await t("短縮URL → 302 で長いURLに展開する（リダイレクトは手動でたどる）", async () => {
  const f = seq(res(302, { location: LONG }));
  const r = await expandMapsUrl("https://maps.app.goo.gl/abc123", f);
  assert.equal(r.url, LONG);
  assert.equal(r.expanded, true);
  assert.equal(f.calls[0].init.redirect, "manual");
});

await t("短縮URL → 短縮URL → 長いURL（2回の移動）", async () => {
  const f = seq(res(301, { location: "https://goo.gl/maps/xyz" }), res(302, { location: LONG }));
  const r = await expandMapsUrl("https://maps.app.goo.gl/abc123", f);
  assert.equal(r.url, LONG);
  assert.equal(r.hops, 2);
});

await t("同意画面（consent.google.com）に飛ばされたら、continue の先を使う", async () => {
  const consent = "https://consent.google.com/m?continue=" + encodeURIComponent(LONG) + "&gl=JP";
  const f = seq(res(302, { location: consent }));
  const r = await expandMapsUrl("https://maps.app.goo.gl/abc123", f);
  assert.equal(r.url, LONG);
});

await t("リダイレクトせず 200 のとき、本文の canonical から長いURLを取る", async () => {
  const html = `<html><head><link rel="canonical" href="${LONG.replace(/&/g, "&amp;")}"></head></html>`;
  const f = seq(res(200, { body: html }));
  const r = await expandMapsUrl("https://maps.app.goo.gl/abc123", f);
  assert.equal(r.url, LONG);
});

await t("本文の og:url・meta refresh・本文中のURLからも取れる", () => {
  assert.equal(longUrlFromHtml(`<meta property="og:url" content="${LONG}">`), LONG);
  assert.equal(longUrlFromHtml(`<meta http-equiv="refresh" content="0;url=${LONG}">`), LONG);
  assert.equal(longUrlFromHtml(`<a href="${LONG}">x</a>`), LONG);
  assert.equal(longUrlFromHtml(`<html>何もない</html>`), "");
});

await t("Google以外への移動は止める（安全のため通信しない）", async () => {
  const f = seq(res(302, { location: "https://evil.example.com/x" }));
  await assert.rejects(() => expandMapsUrl("https://maps.app.goo.gl/abc123", f), /Googleマップではありません/);
  assert.equal(f.calls.length, 1);
});

await t("通信に失敗したら、画面に出せる文のエラー", async () => {
  const f = seq(new Error("network"));
  await assert.rejects(() => expandMapsUrl("https://maps.app.goo.gl/abc123", f), /短縮URLを開けませんでした/);
});

await t("移動先が無い・本文にも無いときは、長いURLを貼るよう案内する", async () => {
  const f = seq(res(404));
  await assert.rejects(() => expandMapsUrl("https://maps.app.goo.gl/abc123", f), /長いURL/);
});

await t("移動が多すぎるときは止める", async () => {
  const loop = Array.from({ length: 10 }, () => res(302, { location: "https://goo.gl/maps/loop" }));
  const f = seq(...loop);
  await assert.rejects(() => expandMapsUrl("https://maps.app.goo.gl/abc123", f), /移動が多すぎ/);
  assert.ok(f.calls.length <= 6);
});

// ---- /api/maps-info（サーバー関数）：短縮URLと長いURLの両方で読める ----
const realFetch = globalThis.fetch;
const reqUrls = [];
globalThis.fetch = async (u, init) => {
  const url = String(u);
  reqUrls.push(url);
  const host = new URL(url).hostname;
  if (host === "maps.app.goo.gl") return res(302, { location: LONG });
  if (/nominatim/.test(host)) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ display_name: "日本, 東京都, 渋谷区", address: { state: "東京都", city: "渋谷区", suburb: "道玄坂", country: "日本" } }), text: async () => "" };
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ elements: [] }), text: async () => "" };
};
const call = async (link) => {
  const r = await onRequestGet({ request: new Request("https://app.example/api/maps-info?url=" + encodeURIComponent(link)) });
  return { status: r.status, body: await r.json() };
};

await t("maps-info：短縮URLを渡すと、長いURLに展開して読む（店名・座標が取れる）", async () => {
  const { status, body } = await call("https://maps.app.goo.gl/abc123");
  assert.equal(status, 200);
  assert.equal(body.ok, true, JSON.stringify(body));
  assert.equal(body.name, "テスト寿司");
  assert.equal(body.lat, 35.6595);
  assert.equal(body.lng, 139.7005);
  assert.equal(body.finalUrl, LONG);
  assert.ok(reqUrls.some((u) => u.startsWith("https://maps.app.goo.gl/")), "短縮URLにアクセスした");
});

await t("maps-info：長いURLは、短縮URLへの通信なしで今までどおり読める（回帰）", async () => {
  reqUrls.length = 0;
  const { status, body } = await call(LONG);
  assert.equal(status, 200);
  assert.equal(body.ok, true, JSON.stringify(body));
  assert.equal(body.name, "テスト寿司");
  assert.equal(body.lat, 35.6595);
  assert.ok(!reqUrls.some((u) => /goo\.gl/.test(u)), "短縮URLの通信はしない");
});

await t("maps-info：Googleマップ以外のURLは400（今までどおり）", async () => {
  const { status, body } = await call("https://example.com/maps/place/x");
  assert.equal(status, 400);
  assert.equal(body.ok, false);
});

await t("maps-info：短縮URLを展開できないときは、理由つきで ok:false", async () => {
  globalThis.fetch = async () => res(404);
  const { status, body } = await call("https://maps.app.goo.gl/zzz");
  assert.equal(status, 200);
  assert.equal(body.ok, false);
  assert.match(body.error, /長いURL/);
});
globalThis.fetch = realFetch;

console.log(`\n${n}/${n} 通過`);
