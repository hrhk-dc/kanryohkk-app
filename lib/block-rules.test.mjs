// 訪問NG（vla_blocks）の書き込みが、本番の firestore.rules の許可した欄だけで行われているか（書き込みの欄 ⊆ ルールの欄）
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rules = readFileSync(path.join(root, "firestore.rules"), "utf8");
const data = readFileSync(path.join(root, "public/maplist/data.js"), "utf8");

// ルールの vla_blocks で、作成・更新を許す欄の一覧（hasOnly([...])）
function allowedFields() {
  const block = rules.slice(rules.indexOf("match /vla_blocks/"));
  const m = block.match(/hasOnly\(\[([^\]]*)\]\)/);
  assert.ok(m, "vla_blocks の hasOnly が見つからない");
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

// data.js で vla_blocks に書く setDoc の欄（オブジェクトのキー）
function writtenFields() {
  const out = new Set();
  const re = /BLOCKS, blockDocId\([^)]*\)\),\s*\{([\s\S]*?)\}\);/g;
  let m;
  while ((m = re.exec(data))) {
    for (const k of m[1].matchAll(/([A-Za-z_]\w*)\s*:/g)) out.add(k[1]);
  }
  return [...out];
}

test("訪問NG：書き込む欄は、本番の firestore.rules が許す欄だけ（shopId のような欄を足すと落ちる）", () => {
  const allowed = new Set(allowedFields());
  const written = writtenFields();
  assert.ok(written.length >= 5, "書き込みの欄が読めていない: " + written.join(","));
  const extra = written.filter((k) => !allowed.has(k));
  assert.deepEqual(extra, [], "ルールが許していない欄への書き込み: " + extra.join(","));
});
