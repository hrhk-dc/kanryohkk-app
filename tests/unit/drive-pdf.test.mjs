import test from "node:test";
import assert from "node:assert/strict";
import { onRequestGet } from "../../functions/api/drive-pdf.js";

const ID = "1t79Ys1FuXe_qRZyz93PMsK_pU79M5yPD";
const pdf = () => new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 1, 2, 3]));
const html = () => new Response("<html>confirm</html>");
const req = (id) => new Request(`https://x.test/api/drive-pdf?id=${id}`);
const memCache = () => { const m = new Map(); return { put: async (k, v) => { m.set(k.url, v); }, match: async (k) => m.get(k.url)?.clone() }; };

test("許可していないIDは400", async () => {
  const r = await onRequestGet({ request: req("zzz"), fetchFn: async () => pdf(), cache: null });
  assert.equal(r.status, 400);
});
test("PDFが取れたら返し、CORSは開けない", async () => {
  const r = await onRequestGet({ request: req(ID), fetchFn: async () => pdf(), cache: memCache() });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), null);
});
test("1回目が確認ページでも、やり直して取れれば返す", async () => {
  let n = 0;
  const r = await onRequestGet({ request: req(ID), fetchFn: async () => (n++ ? pdf() : html()), cache: null });
  assert.equal(r.status, 200);
});
test("ずっと取れない時は、直前の写しを返す", async () => {
  const cache = memCache();
  await onRequestGet({ request: req(ID), fetchFn: async () => pdf(), cache });
  const r = await onRequestGet({ request: req(ID), fetchFn: async () => html(), cache });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("X-Stale"), "1");
});
test("写しもない時は502", async () => {
  const r = await onRequestGet({ request: req(ID), fetchFn: async () => html(), cache: memCache() });
  assert.equal(r.status, 502);
});
