import test from "node:test";
import assert from "node:assert/strict";
import { cleanAnswers, onRequestPost } from "../../functions/api/hearing.js";

const kv = () => { const m = new Map(); return { m, put: async (k, v) => m.set(k, v), list: async ({ prefix }) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }), get: async (k, t) => (m.has(k) ? JSON.parse(m.get(k)) : null) }; };
const req = (body, ip = "1.1.1.1") => new Request("https://x/api/hearing", { method: "POST", headers: { "CF-Connecting-IP": ip }, body: typeof body === "string" ? body : JSON.stringify(body) });

test("cleanAnswers: 文字列だけ・キーは英数字だけ・長さを切る", () => {
  const o = cleanAnswers({ caseNo: " a001 ", bad: 5, "x y": "no", long: "あ".repeat(5000), arr: ["a"] });
  assert.deepEqual(Object.keys(o).sort(), ["caseNo", "long"]);
  assert.equal(o.caseNo, "a001");
  assert.equal(o.long.length, 3000);
});
test("POST: 保存できて、案件番号が大文字で紐付く", async () => {
  const DEMO_URLS = kv();
  const r = await onRequestPost({ request: req({ answers: { caseNo: "a012", shop: "テスト店", tel: "03" }, labels: { shop: "店舗名" } }, "2.2.2.2"), env: { DEMO_URLS } });
  const j = await r.json();
  assert.equal(r.status, 200); assert.ok(j.ok);
  const rec = JSON.parse(DEMO_URLS.m.get("hearing:" + j.id));
  assert.equal(rec.caseNo, "A012"); assert.equal(rec.shop, "テスト店"); assert.equal(rec.labels.shop, "店舗名");
});
test("POST: 空・壊れたJSON・大きすぎるものは保存しない", async () => {
  const DEMO_URLS = kv();
  assert.equal((await onRequestPost({ request: req({ answers: {} }, "3.3.3.3"), env: { DEMO_URLS } })).status, 400);
  assert.equal((await onRequestPost({ request: req("{", "3.3.3.3"), env: { DEMO_URLS } })).status, 400);
  assert.equal((await onRequestPost({ request: req("x".repeat(50000), "3.3.3.3"), env: { DEMO_URLS } })).status, 413);
  assert.equal(DEMO_URLS.m.size, 0);
});
test("POST: 回数制限（同じIPから1分に8回まで）", async () => {
  const DEMO_URLS = kv(); let last;
  for (let i = 0; i < 9; i++) last = await onRequestPost({ request: req({ answers: { shop: "a" } }, "4.4.4.4"), env: { DEMO_URLS } });
  assert.equal(last.status, 429);
});
