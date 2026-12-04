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

test("失敗した時は送信済み印を付けない（次の保存でやり直せる）", async () => {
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
