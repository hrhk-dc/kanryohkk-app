// KVの list（キーの一覧）を使わないこと：目次が出来たあとは、list を呼ぶと失敗する KV でも、依頼・掃除・預かりが動く
import test from "node:test";
import assert from "node:assert/strict";
import { readIds, addId, dropId } from "../../lib/kv-index.js";
import { sweepQueue, onRequestGet as queueGet } from "../../functions/api/demo-queue.js";

const kv = () => { const m = new Map(); const o = { m, lists: 0, noList: false,
  put: async (k, v) => m.set(k, v), delete: async (k) => m.delete(k),
  get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null),
  list: async ({ prefix }) => { if (o.noList) throw new Error("list は使わない"); o.lists++; return { keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; } }; return o; };

test("目次：最初の1回だけ list で作り、そのあとは list を呼ばない", async () => {
  const K = kv();
  K.m.set("queue:A001", "{}"); K.m.set("queue:A002", "{}"); K.m.set("site:x|1,2", "{}");
  assert.deepEqual((await readIds(K, "queue", "queue:")).sort(), ["A001", "A002"]);
  assert.equal(K.lists, 1);
  K.noList = true;
  await addId(K, "queue", "queue:", "A003"); await dropId(K, "queue", "queue:", "A001");
  assert.deepEqual((await readIds(K, "queue", "queue:")).sort(), ["A002", "A003"]);
  assert.equal(K.lists, 1);
});
test("依頼の受け取りと掃除は、目次のあと list を使わない。site: など関係のないキーは読まない", async () => {
  const K = kv();
  K.m.set("idx:queue", JSON.stringify(["A010"]));
  K.m.set("queue:A010", JSON.stringify({ caseNo: "A010", mapsUrl: "https://maps.app.goo.gl/x", at: "2026-10-01T00:00:00Z" }));
  K.m.set("site:abc|1,2", JSON.stringify({ s: "own" }));
  K.noList = true;
  const reads = []; const g = K.get; K.get = async (k, t) => { reads.push(k); return g(k, t); };
  const res = await queueGet({ request: new Request("https://x/api/demo-queue", { headers: { "x-integration-token": "tok" } }), env: { DEMO_URLS: K, INTEGRATION_TOKEN: "tok" } });
  const j = await res.json();
  assert.equal(j.items.length, 1);
  const r = await sweepQueue({ DEMO_URLS: K }, async () => { throw new Error("呼ばれない"); }, Date.parse("2026-12-10T00:00:00Z"));
  assert.equal(r.cleaned, 1);
  assert.equal(K.m.has("queue:A010"), false);
  assert.deepEqual(JSON.parse(K.m.get("idx:queue")), []);
  assert.equal(reads.some((k) => k.startsWith("site:")), false);
});
