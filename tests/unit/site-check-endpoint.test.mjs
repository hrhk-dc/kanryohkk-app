// サイト確認の窓口：保存済みは即返す／未確認は Actions を1回だけ起動／Actionsからの保存は合言葉つき・最終結果だけ
import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost, dispatchSiteCheck } from "../../functions/api/ml-site-check.js";
import { siteKey } from "../../lib/google-site.js";

const mkKV = (init = {}) => { const m = new Map(Object.entries(init)); const puts = []; return { m, puts, get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null), put: async (k, v, o) => { puts.push([k, o]); m.set(k, v); } }; };
const req = (body, h = {}) => new Request("https://x/api/ml-site-check", { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": "9.9.9." + Math.floor(Math.random() * 250), ...h }, body: JSON.stringify(body) });
const A = { id: "n1", name: "魚屋路 西台駅南店", lat: 35.7855, lng: 139.6745 };
const B = { id: "n2", name: "salt moon", lat: 35.8175, lng: 139.6772 };

test("保存済み：own/none をそのまま返し、未確認は pending", async () => {
  const kv = mkKV({ [siteKey(A)]: JSON.stringify({ s: "own" }), [siteKey(B)]: JSON.stringify({ s: "none" }) });
  const r = await (await onRequestPost({ request: req({ shops: [A, B, { id: "n3", name: "新店", lat: 35.1, lng: 139.1 }], poll: true }), env: { DEMO_URLS: kv } })).json();
  assert.deepEqual(r.results, { n1: "own", n2: "none" }); assert.deepEqual(r.pending, ["n3"]);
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
