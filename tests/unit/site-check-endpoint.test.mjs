// サイト確認の窓口：保存済みは即返す／未確認は Actions を1回だけ起動／Actionsからの保存は合言葉つき・最終結果だけ
import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost, dispatchSiteCheck, cleanPlace } from "../../functions/api/ml-site-check.js";
import { siteKey } from "../../lib/google-site.js";

const mkKV = (init = {}) => { const m = new Map(Object.entries(init)); const puts = []; return { m, puts, get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null), put: async (k, v, o) => { puts.push([k, o]); m.set(k, v); } }; };
const req = (body, h = {}) => new Request("https://x/api/ml-site-check", { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": "9.9.9." + Math.floor(Math.random() * 250), ...h }, body: JSON.stringify(body) });
const A = { id: "n1", name: "魚屋路 西台駅南店", lat: 35.7855, lng: 139.6745 };
const B = { id: "n2", name: "salt moon", lat: 35.8175, lng: 139.6772 };

test("保存済み：own/none をそのまま返し、未確認は pending", async () => {
  const kv = mkKV({ [siteKey(A)]: JSON.stringify({ s: "own" }), [siteKey(B)]: JSON.stringify({ s: "none" }) });
  const r = await (await onRequestPost({ request: req({ shops: [A, B, { id: "n3", name: "新店", lat: 35.1, lng: 139.1 }], poll: true }), env: { DEMO_URLS: kv } })).json();
  assert.deepEqual(r.results, { n1: { s: "own" }, n2: { s: "none" } }); assert.deepEqual(r.pending, ["n3"]);
});
test("Actions の起動：入力は [key,name,address,lat,lng]、トークンなしなら何もしない", async () => {
  let call;
  const st = await dispatchSiteCheck({ GITHUB_DISPATCH_TOKEN: "t" }, [A], async (u, o) => { call = [u, JSON.parse(o.body)]; return { status: 204 }; });
  assert.equal(st, "sent"); assert.match(call[0], /dc-demo-lp\/actions\/workflows\/site-check\.yml/);
  assert.deepEqual(JSON.parse(call[1].inputs.shops)[0].slice(0, 2), [siteKey(A), A.name]);
  assert.equal(await dispatchSiteCheck({}, [A]), "no-token");
});
test("poll は読むだけ（Actions を起動しない・KV に書かない）", async () => {
  const kv = mkKV();
  const r = await (await onRequestPost({ request: req({ shops: [A], poll: true }), env: { DEMO_URLS: kv } })).json();
  assert.deepEqual(r.pending, ["n1"]); assert.equal(kv.puts.length, 0);
});
test("Actions からの保存：合言葉が要る／own・none だけ書く（unknownは書かない）／180日", async () => {
  const kv = mkKV(); const env = { DEMO_URLS: kv, INTEGRATION_TOKEN: "secret" };
  const rows = [{ key: siteKey(A), status: "own", url: "https://www.skylark.co.jp/" }, { key: siteKey(B), status: "unknown" }, { key: "evil", status: "own" }];
  assert.equal((await onRequestPost({ request: req({ results: rows }, { "X-Integration-Token": "bad" }), env })).status, 401);
  const r = await (await onRequestPost({ request: req({ results: rows }, { "X-Integration-Token": "secret" }), env })).json();
  assert.equal(r.written, 1); assert.equal(kv.puts.length, 1); assert.equal(kv.puts[0][1].expirationTtl, 180 * 24 * 3600);
});

test("確認で分かった住所・座標・業種・営業時間は、none の保存に付く（own には付けない）。形が違うものは捨てる", async () => {
  const kv = mkKV(); const env = { DEMO_URLS: kv, INTEGRATION_TOKEN: "secret" };
  const p = { a: "東京都板橋区高島平1丁目62-6", la: 35.78, ln: 139.67, c: "飲食店", d: "韓国料理店", h: { mon: null, tue: "10:30-20:00" }, junk: "x" };
  await onRequestPost({ request: req({ results: [{ key: siteKey(A), status: "none", p }, { key: siteKey(B), status: "own", p }] }, { "X-Integration-Token": "secret" }), env });
  const a = JSON.parse(kv.m.get(siteKey(A))), b = JSON.parse(kv.m.get(siteKey(B)));
  assert.equal(a.p.a, "東京都板橋区高島平1丁目62-6"); assert.equal(a.p.h.mon, null); assert.equal(a.p.h.tue, "10:30-20:00"); assert.equal(a.p.junk, undefined); assert.equal(b.p, undefined);
  assert.equal(cleanPlace("x"), null); assert.equal(cleanPlace({ la: "a" }), null);
  const r = await (await onRequestPost({ request: req({ shops: [A], poll: true }), env })).json();
  assert.equal(r.results.n1.p.c, "飲食店");
});
test("起動は4件ずつに分けて別の実行にする（結果が早く出る）", async () => {
  const calls = []; const old = globalThis.fetch;
  globalThis.fetch = async (u, o) => { calls.push(JSON.parse(JSON.parse(o.body).inputs.shops).length); return { status: 204 }; };
  try {
    const shops = Array.from({ length: 10 }, (_, i) => ({ id: "s" + i, name: "店" + i, lat: 35 + i / 100, lng: 139 }));
    await onRequestPost({ request: req({ shops }), env: { DEMO_URLS: mkKV(), GITHUB_DISPATCH_TOKEN: "t" } });
  } finally { globalThis.fetch = old; }
  assert.deepEqual(calls.sort(), [2, 4, 4]);
});
