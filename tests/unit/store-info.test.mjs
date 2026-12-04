// 店舗情報の書き戻し：受け口（保存・取り出し・反映済み）と、反映の規則
import test from "node:test";
import assert from "node:assert/strict";
import { onRequestGet, onRequestPost } from "../../functions/api/demo-store-info.js";
import { applyStoreInfo, sanitizePayload, carryMark, pinOfItems, repinItems, markText, normAddr } from "../../public/store-info.js";

const kv = () => { const m = new Map(); return { m,
  get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null),
  put: async (k, v) => { m.set(k, v); },
  delete: async (k) => { m.delete(k); },
  list: async ({ prefix = "" }) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) }; };
const post = (env, body, headers = {}) => onRequestPost({ env, request: new Request("https://x/api/demo-store-info", { method: "POST", headers, body: JSON.stringify(body) }) });
const base = { caseNo: "a123", token: "pw", fields: { hours: "10:00-20:00", regularHoliday: "水曜", address: "東京都渋谷区道玄坂2-1-3", features: "古民家", phone: "03-1234-5678" }, addressVerified: true, sourceUrl: "https://example.com/shop" };

test("受け口：合言葉が違えば預からない", async () => {
  const env = { DEMO_URLS: kv(), INTEGRATION_TOKEN: "pw" };
  assert.equal((await post(env, { ...base, token: "x" })).status, 401);
  assert.equal(env.DEMO_URLS.m.size, 0);
});
test("受け口：未反映で保存し、電話番号は捨てる", async () => {
  const env = { DEMO_URLS: kv(), INTEGRATION_TOKEN: "pw" };
  const r = await post(env, base);
  assert.equal(r.status, 200);
  const s = JSON.parse(env.DEMO_URLS.m.get("storeinfo:A123"));
  assert.equal(s.status, "pending");
  assert.equal(s.fields.phone, undefined);
  assert.deepEqual(Object.keys(s.fields).sort(), ["address", "features", "hours", "regularHoliday"]);
  assert.equal(s.sourceUrl, "https://example.com/shop");
});
test("住所は addressVerified が true の時だけ", () => {
  assert.equal(sanitizePayload({ ...base, addressVerified: false }).fields.address, undefined);
  assert.equal(sanitizePayload({ ...base, addressVerified: "true" }).fields.address, undefined);
  assert.equal((await_ok(sanitizePayload(base))).address, "東京都渋谷区道玄坂2-1-3");
});
function await_ok(p) { return p.fields; }
test("受け口：預ける項目が無ければ400", async () => {
  const env = { DEMO_URLS: kv(), INTEGRATION_TOKEN: "pw" };
  assert.equal((await post(env, { caseNo: "A1", token: "pw", fields: {} })).status, 400);
  assert.equal((await post(env, { caseNo: "A123", token: "pw", fields: { phone: "1" } })).status, 400);
});
test("受け口：ログインなしでは取り出せない／反映済みの印を付けられない", async () => {
  const env = { DEMO_URLS: kv(), INTEGRATION_TOKEN: "pw" };
  assert.equal((await onRequestGet({ env, request: new Request("https://x/api/demo-store-info") })).status, 401);
  assert.equal((await post(env, { caseNo: "A123", applied: true })).status, 401);
});

test("空欄だけ埋め、手入力は上書きしない（営業時間・定休日・特徴）", () => {
  const items = [{ id: "hours", label: "営業時間", type: "textarea", value: "9:00-18:00" }, { id: "features", label: "特徴", type: "textarea", value: "" }];
  const r = applyStoreInfo(items, sanitizePayload(base));
  const g = (id) => r.items.find((i) => i.id === id);
  assert.equal(g("hours").value, "9:00-18:00"); assert.equal(g("hours").src, undefined);
  assert.equal(g("regularHoliday").value, "水曜"); assert.equal(g("regularHoliday").src, "auto"); assert.equal(g("regularHoliday").srcUrl, "https://example.com/shop");
  assert.equal(g("features").value, "古民家"); assert.equal(g("features").src, "auto");
});
test("住所：空欄なら入れる・自動取得なら置き換える（ピン再取得の対象）", () => {
  const p = sanitizePayload(base);
  let r = applyStoreInfo([], p);
  assert.equal(r.items.find((i) => i.id === "address").src, "auto"); assert.equal(r.repinAddress, p.fields.address);
  r = applyStoreInfo([{ id: "address", value: "東京都渋谷区", src: "auto", pin: { lat: 1, lng: 1 } }], p);
  const a = r.items.find((i) => i.id === "address");
  assert.equal(a.value, p.fields.address); assert.equal(a.pin, undefined); assert.equal(r.repinAddress, p.fields.address);
});
test("住所：手入力・印なしで食い違えば、元の値を残して「要確認」", () => {
  const p = sanitizePayload(base);
  for (const src of ["manual", undefined]) {
    const r = applyStoreInfo([{ id: "address", value: "東京都渋谷区道玄坂1-5", ...(src ? { src } : {}) }], p); // 番地まである住所は手入力として守る
    const a = r.items.find((i) => i.id === "address");
    assert.equal(a.value, "東京都渋谷区道玄坂1-5"); assert.equal(a.src, "check"); assert.equal(a.suggest, p.fields.address); assert.equal(markText(a), "要確認"); assert.equal(r.repinAddress, "");
  }
});
test("住所：同じ住所（全角半角・ハイフン違い）は何も変えない", () => {
  const p = sanitizePayload({ ...base, fields: { address: base.fields.address } });
  const r = applyStoreInfo([{ id: "address", value: "東京都渋谷区道玄坂２－１－３" }], p);
  assert.equal(r.changed, false);
  assert.equal(normAddr("東京都渋谷区道玄坂2丁目1番3号"), normAddr("東京都渋谷区道玄坂2-1-3"));
});
test("確認済みでない住所は反映しない／二度反映しても変わらない", () => {
  const items = [{ id: "address", value: "A", src: "auto" }];
  assert.equal(applyStoreInfo(items, { ...base, addressVerified: false, fields: { address: "B" } }).changed, false);
  const once = applyStoreInfo([], sanitizePayload(base)).items;
  assert.equal(applyStoreInfo(once, sanitizePayload(base)).changed, false);
});
test("人が直すと手入力に変わり、以後は置き換えない。直さなければ印は残る", () => {
  assert.deepEqual(carryMark({ value: "x", src: "auto", srcUrl: "u" }, "x"), { src: "auto", srcUrl: "u" });
  assert.deepEqual(carryMark({ value: "x", src: "auto", srcUrl: "u" }, "y"), { src: "manual" });
  assert.deepEqual(carryMark({ value: "x", src: "check", suggest: "s" }, "y"), { src: "manual" });
  assert.deepEqual(carryMark(null, "y"), {});
  const edited = [{ id: "address", value: "東京都新宿区1-1-1", ...carryMark({ value: "旧", src: "auto" }, "東京都新宿区1-1-1") }];
  assert.equal(applyStoreInfo(edited, sanitizePayload(base)).items[0].src, "check");
});

test("ピン：書き戻した住所から正しい位置に立つ（国土地理院の検索を模擬）", async () => {
  const addr = "東京都渋谷区道玄坂2-1-3";
  const shibuya = { lat: 35.6579, lng: 139.6988, level: "addr" };
  const geocode = async (a) => (a === addr ? shibuya : { lat: 35.68, lng: 139.76, level: "city" });
  const r = applyStoreInfo([{ id: "address", value: "東京都渋谷区", src: "auto" }], sanitizePayload(base));
  assert.equal(r.repinAddress, addr);
  const items = await repinItems(r.items, r.repinAddress, geocode);
  assert.deepEqual(pinOfItems(items), { lat: 35.6579, lng: 139.6988 });
  // 住所を人が直したらピンは使わない
  const manual = items.map((i) => (i.id === "address" ? { ...i, ...carryMark(i, "別の住所") } : i));
  assert.equal(pinOfItems(manual), null);
  // 番地まで分からない（市の真ん中）ならピンを付けない／検索に失敗しても落ちない
  assert.equal(pinOfItems(await repinItems(r.items, addr, async () => ({ lat: 35.68, lng: 139.76, level: "city" }))), null);
  assert.equal(pinOfItems(await repinItems(r.items, addr, async () => { throw new Error("x"); })), null);
});

test("案2：印のない大まかな住所（番地なし）は置き換え、元の値を出典つきで残す", () => {
  const p = sanitizePayload(base);
  for (const cur of ["東京都渋谷区", "東京都渋谷区道玄坂", "〒150-0043 東京都渋谷区道玄坂2丁目"]) {
    const r = applyStoreInfo([{ id: "address", value: cur }], p);
    const a = r.items.find((i) => i.id === "address");
    assert.equal(a.value, p.fields.address); assert.equal(a.src, "auto"); assert.equal(r.repinAddress, p.fields.address);
    assert.deepEqual(a.prev, [{ value: cur, src: "unmarked" }]);
  }
  const r2 = applyStoreInfo([{ id: "address", value: "東京都渋谷区", src: "auto", srcUrl: "https://m.example/x" }], p);
  assert.deepEqual(r2.items[0].prev, [{ value: "東京都渋谷区", src: "auto", srcUrl: "https://m.example/x" }]);
  // 控えは、人が直しても残る
  assert.deepEqual(carryMark({ value: "x", src: "auto", prev: [{ value: "旧", src: "unmarked" }] }, "y"), { src: "manual", prev: [{ value: "旧", src: "unmarked" }] });
});
