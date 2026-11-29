// 画面用のチェーン一覧が、lib の一覧と食い違っていないか（作り直しを忘れたら落ちる）
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import vm from "node:vm";
import { chainClientSource } from "./chain-sync.js";
import { CHAIN_LIST } from "./chain-list.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("画面用のチェーン一覧は、lib の一覧と同じ（public/maplist/chain-list.js を作り直したか）", () => {
  const onDisk = readFileSync(path.join(root, "public/maplist/chain-list.js"), "utf8");
  assert.equal(onDisk, chainClientSource(), "node scripts/sync-chains.mjs を実行してください");
});

test("画面用の判定は、一覧の名前（表記のゆれ込み）をチェーンと判定する", () => {
  const win = {};
  vm.runInNewContext(readFileSync(path.join(root, "public/maplist/chain-list.js"), "utf8"), { window: win });
  assert.equal(win.VLA_CHAIN_LIST.length, CHAIN_LIST.length);
  assert.equal(win.VLA_IS_CHAIN("紳士服のアオキ 新宿店"), true);
  assert.equal(win.VLA_IS_CHAIN("ＡＯＫＩ 渋谷店"), true);
  assert.equal(win.VLA_IS_CHAIN("セブン-イレブン 上野店"), true);
  assert.equal(win.VLA_IS_CHAIN("ひとりの寿司店"), false);
});
