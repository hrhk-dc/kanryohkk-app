// OpenStreetMap 公式のブランド索引 name-suggestion-index（NSI）から、日本で営業しているブランド名の一覧を作る。
// 使い方：
//   npm pack name-suggestion-index@<版> && tar xzf name-suggestion-index-*.tgz
//   node scripts/build-nsi-chains.mjs package/dist/json/nsi.min.json <版> <取得日 YYYY-MM-DD>
// → lib/nsi-chains.js を作り直す（実行時に外へ取りに行かない。静的ファイルとして置く）
// 対象：brands/* のうち、日本（jp）、または全世界（001・jp を除外していない）、アジアで営業しているもの。
// 取り込む名前：displayName・name・brand・brand:ja・brand:en・name:ja・name:en・short_name・official_name・matchNames
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { normChainName } from "../lib/chain-list.js";

const [src, version, fetched] = process.argv.slice(2);
if (!src || !version || !fetched) {
  console.error("使い方: node scripts/build-nsi-chains.mjs <nsi.min.json> <版> <取得日>");
  process.exit(1);
}
const nsi = JSON.parse(readFileSync(src, "utf8")).nsi;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const inJapan = (l = {}) => {
  const inc = l.include || [], exc = l.exclude || [];
  if (exc.includes("jp")) return false;
  return inc.includes("jp") || inc.includes("001") || inc.includes("asia") || inc.includes("eastasia") || inc.length === 0;
};
// 個人店と紛れやすい短い・一般的な名前は取り込まない（人が足す。足したら理由を残す）
const DENY = new Set(["さと", "大塚", "明治", "ボス", "青木", "三喜", "山久", "宝くじ", "ポニー", "ドール", "ティア", "ライゼ", "ジザイ", "park", "beacon", "glitter", "suzuki", "cafe cafe", "next", "mono", "smile", "muse", "kura"].map(normChainName));
const KEYS = ["name", "brand", "brand:ja", "brand:en", "name:ja", "name:en", "short_name", "official_name"];

let brands = 0, worldBrands = 0;
const names = new Set();
const world = new Set();   // 日本の指定が無い世界のブランド。店名が完全に同じときだけ使う（前方一致はしない）
for (const [key, v] of Object.entries(nsi)) {
  if (!key.startsWith("brands/")) continue;
  for (const it of v.items) {
    const jp = inJapan(it.locationSet);
    if (jp) brands++; else worldBrands++;
    const raw = [it.displayName, ...KEYS.map((k) => it.tags?.[k]), ...(it.matchNames || [])];
    for (const r of raw) {
      const n = normChainName(r);
      // 1文字や記号だけの名前は誤判定のもと。取り込まない
      if (n.length < 2 || /^[0-9]+$/.test(n)) continue;
      if (n.length <= 3 && !/[^\x00-\x7f]/.test(n)) continue;   // 3文字までの英字（gap・max など）は取り込まない（CHAIN_WORDS が担当）
      if (DENY.has(n)) continue;
      if (jp) { names.add(n); continue; }
      // 世界のブランドは、長めの名前だけ（日本語3文字以上／英字6文字以上）。短い名前は個人店と重なりやすい
      if (/[^\x00-\x7f]/.test(n) ? n.length >= 3 : n.length >= 6) world.add(n);
    }
  }
}
const list = [...names].sort();
const worldList = [...world].filter((n) => !names.has(n)).sort();
const out = `// 自動生成：OpenStreetMap の name-suggestion-index（NSI）から、日本で営業しているブランド名（brands/*）を静的に取り込んだもの。
// 作り直すときは scripts/build-nsi-chains.mjs（手順はそのファイルの先頭）。直接は編集しない。
// 出典：https://github.com/osmlab/name-suggestion-index（BSD 3-Clause）
export const NSI_META = { version: ${JSON.stringify(version)}, fetched: ${JSON.stringify(fetched)}, brands: ${brands}, names: ${list.length}, worldBrands: ${worldBrands}, worldNames: ${worldList.length} };
// normChainName 済みの名前（重複なし）
export const NSI_NAMES = ${JSON.stringify(list)};
// 日本の指定が無い世界のブランド名（店名が完全に同じときだけ使う。サーバー側のみ。画面側は日本のブランドだけ）
export const NSI_WORLD = ${JSON.stringify(worldList)};
`;
writeFileSync(path.join(root, "lib/nsi-chains.js"), out);
console.log(`日本のブランド ${brands} 件 / 名前 ${list.length} 件、世界のブランド ${worldBrands} 件 / 名前 ${worldList.length} 件 → lib/nsi-chains.js (${out.length} bytes)`);
