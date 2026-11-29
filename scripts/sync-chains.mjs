// lib/chain-list.js から、画面用の public/maplist/chain-list.js を作り直す（node scripts/sync-chains.mjs）
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { chainClientSource } from "../lib/chain-sync.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
writeFileSync(path.join(root, "public/maplist/chain-list.js"), chainClientSource());
console.log("public/maplist/chain-list.js を作り直しました");
