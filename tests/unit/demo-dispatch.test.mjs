// デモ自動作成の合図（GitHub workflow_dispatch）：トークン未設定・重複抑止・失敗時の再試行
import test from "node:test";
import assert from "node:assert/strict";
import { dispatchDemo } from "../../functions/api/demo-queue.js";

const kv = () => { const m = new Map(); return {
  get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null),
  put: async (k, v) => { m.set(k, v); }, m };
};
const item = { caseNo: "A100", mapsUrl: "https://maps.app.goo.gl/abc", visitDate: "2026-12-05" };

test("トークン未設定なら何も送らない", async () => {
  let called = 0;
  const res = await dispatchDemo({ DEMO_URLS: kv() }, item, async () => { called++; return { status: 204 }; });
  assert.equal(res, "no-token"); assert.equal(called, 0);
});

test("送信：案件番号・マップURL・訪問日を渡し、送信済み印を付ける。2回目は送らない", async () => {
  const env = { DEMO_URLS: kv(), GITHUB_DISPATCH_TOKEN: "t" };
  const calls = [];
  const f = async (url, init) => { calls.push({ url, init }); return { status: 204 }; };
  assert.equal(await dispatchDemo(env, item, f), "sent");
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /repos\/hrhk-dc\/dc-demo-lp\/actions\/workflows\/demo-dispatch\.yml\/dispatches$/);
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body, { ref: "main", inputs: { caseNo: "A100", mapsUrl: item.mapsUrl, visitDate: "2026-12-05" } });
  assert.equal(calls[0].init.headers.Authorization, "Bearer t");
  assert.equal(await dispatchDemo(env, item, f), "already");
  assert.equal(calls.length, 1);
  // マップのリンクが変わったら、もう一度送る
  assert.equal(await dispatchDemo(env, { ...item, mapsUrl: "https://maps.app.goo.gl/xyz" }, f), "sent");
  assert.equal(calls.length, 2);
});

test("失敗した時は送信済み印を付けない（起動時の再送でやり直す）", async () => {
  const env = { DEMO_URLS: kv(), GITHUB_DISPATCH_TOKEN: "t" };
  assert.equal(await dispatchDemo(env, item, async () => ({ status: 403 })), "failed:403");
  assert.equal(env.DEMO_URLS.m.size, 0);
  assert.equal(await dispatchDemo(env, item, async () => ({ status: 204 })), "sent");
});

test("訪問日が無い・形式違いなら、visitDate を渡さない", async () => {
  const env = { DEMO_URLS: kv(), GITHUB_DISPATCH_TOKEN: "t" };
  let body;
  await dispatchDemo(env, { ...item, visitDate: "" }, async (u, init) => { body = JSON.parse(init.body); return { status: 204 }; });
  assert.deepEqual(body.inputs, { caseNo: "A100", mapsUrl: item.mapsUrl });
});

// ---- 再送と掃除（#2 #3 #21） ----
import { sweepQueue } from "../../functions/api/demo-queue.js";
const kv2 = () => { const m = new Map(); return {
  m,
  get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null),
  put: async (k, v) => { m.set(k, v); },
  delete: async (k) => { m.delete(k); },
  list: async ({ prefix }) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
}; };
const NOW = Date.parse("2026-12-10T00:00:00Z");
const q = (caseNo, at) => JSON.stringify({ caseNo, mapsUrl: "https://maps.app.goo.gl/" + caseNo, visitDate: "2026-12-11", at });

test("再送：送信済みでも30分たってデモが無ければ送り直す。直近の送信・登録済みは送らない", async () => {
  const DEMO_URLS = kv2();
  DEMO_URLS.m.set("queue:A001", q("A001", "2026-12-09T23:00:00Z"));
  DEMO_URLS.m.set("sent:A001", JSON.stringify({ mapsUrl: "https://maps.app.goo.gl/A001", at: "2026-12-09T23:00:00Z" })); // 古い→再送
  DEMO_URLS.m.set("queue:A002", q("A002", "2026-12-09T23:50:00Z"));
  DEMO_URLS.m.set("sent:A002", JSON.stringify({ mapsUrl: "https://maps.app.goo.gl/A002", at: "2026-12-09T23:50:00Z" })); // 10分前→送らない
  DEMO_URLS.m.set("queue:A003", q("A003", "2026-12-09T23:00:00Z"));            // 未送信→送る
  DEMO_URLS.m.set("queue:A004", q("A004", "2026-12-09T23:00:00Z"));
  DEMO_URLS.m.set("A004", JSON.stringify({ url: "https://x.pages.dev" }));       // 登録済み→掃除
  DEMO_URLS.m.set("sent:A004", JSON.stringify({ mapsUrl: "x", at: "2026-12-09T23:00:00Z" }));
  const sentTo = [];
  const r = await sweepQueue({ DEMO_URLS, GITHUB_DISPATCH_TOKEN: "t" }, async (u, init) => { sentTo.push(JSON.parse(init.body).inputs.caseNo); return { status: 204 }; }, NOW);
  assert.deepEqual(sentTo.sort(), ["A001", "A003"]);
  assert.deepEqual(r.redispatched.sort(), ["A001", "A003"]);
  assert.equal(DEMO_URLS.m.has("queue:A004"), false); assert.equal(DEMO_URLS.m.has("sent:A004"), false);
});
test("掃除：30日たった依頼と印を消す。トークン未設定なら送らない", async () => {
  const DEMO_URLS = kv2();
  DEMO_URLS.m.set("queue:A010", q("A010", "2026-10-01T00:00:00Z"));
  DEMO_URLS.m.set("sent:A011", JSON.stringify({ mapsUrl: "x", at: "2026-10-01T00:00:00Z" }));
  DEMO_URLS.m.set("queue:A012", q("A012", "2026-12-09T23:00:00Z"));
  const r = await sweepQueue({ DEMO_URLS }, async () => { throw new Error("呼ばれない"); }, NOW);
  assert.equal(DEMO_URLS.m.has("queue:A010"), false); assert.equal(DEMO_URLS.m.has("sent:A011"), false);
  assert.equal(DEMO_URLS.m.has("queue:A012"), true); assert.equal(r.redispatched.length, 0);
});

// ---- 依頼ファイル（dc-demo-lp の queue/<案件番号>.json） ----
import { putRequestFile } from "../../functions/api/demo-queue.js";
test("依頼ファイル：無ければ作る・同じ内容なら作らない・マップが変われば上書き", async () => {
  const env = { GITHUB_DISPATCH_TOKEN: "t" };
  const store = new Map();
  const f = async (url, init = {}) => {
    const key = url.split("?")[0];
    if (!init.method) return store.has(key) ? { status: 200, json: async () => store.get(key) } : { status: 404 };
    const b = JSON.parse(init.body);
    store.set(key, { content: b.content, sha: "s" + store.size });
    return { status: store.has(key) ? 201 : 200 };
  };
  const it = { caseNo: "A100", mapsUrl: "https://maps.app.goo.gl/abc", visitDate: "2026-12-05", info: { shopName: "テスト店", prefecture: "埼玉県", city: "戸田市", category: "整体" } };
  assert.equal(await putRequestFile(env, it, f), "written");
  const saved = JSON.parse(Buffer.from(store.values().next().value.content, "base64").toString("utf8"));
  assert.deepEqual(saved, { caseNo: "A100", mapsUrl: it.mapsUrl, visitDate: "2026-12-05", shopName: "テスト店", area: "埼玉県戸田市", category: "整体" });
  assert.equal(await putRequestFile(env, it, f), "exists");
  assert.equal(await putRequestFile(env, { ...it, mapsUrl: "https://maps.app.goo.gl/new" }, f), "written");
});
test("依頼ファイル：トークンなし・失敗は結果に出る", async () => {
  assert.equal(await putRequestFile({}, item, async () => ({ status: 200 })), "no-token");
  assert.equal(await putRequestFile({ GITHUB_DISPATCH_TOKEN: "t" }, item, async () => ({ status: 403 })), "failed:403");
});

test("依頼ファイルの area：フォームの地域欄を優先し、無ければ 都道府県＋市＋区", async () => {
  const bodies = [];
  const f = async (url, init = {}) => { if (!init.method) return { status: 404 }; bodies.push(JSON.parse(Buffer.from(JSON.parse(init.body).content, "base64").toString("utf8"))); return { status: 201 }; };
  const env = { GITHUB_DISPATCH_TOKEN: "t" };
  await putRequestFile(env, { ...item, info: { area: "埼玉県戸田市", prefecture: "東京都" } }, f);
  await putRequestFile(env, { ...item, caseNo: "A101", info: { prefecture: "東京都", city: "千代田区", ward: "神田" } }, f);
  assert.equal(bodies[0].area, "埼玉県戸田市");
  assert.equal(bodies[1].area, "東京都千代田区神田");
});
