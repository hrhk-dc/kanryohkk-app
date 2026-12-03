// NSI（OSM 公式のブランド索引）の取り込みが、チェーンを外し、個人店を巻き込まないか
import { test } from "node:test";
import assert from "node:assert/strict";
import { isKnownChainName } from "./vla-core.js";
import { NSI_META, NSI_NAMES, NSI_WORLD } from "./nsi-chains.js";

test("NSI の取り込み：出典・版・件数が入っている", () => {
  assert.match(NSI_META.version, /^\d+\.\d+\.\d+$/);
  assert.ok(NSI_NAMES.length > 2000 && NSI_WORLD.length > 10000);
});

test("NSI のブランド（日本・世界）を、店名の完全一致や支店名つきで外す", () => {
  for (const n of ["LACOSTE", "Rapha", "HOKA", "Oakley", "Hermes", "Blenz Coffee", "Hermes 渋谷店", "ロピア 渋谷店", "ニトリ"]) {
    assert.equal(isKnownChainName(n), true, n);
  }
});

test("個人店・一般的な名前は外さない（部分一致で巻き込まない）", () => {
  for (const n of ["PARK", "Beacon", "glitter", "Next Door", "suzuki", "さと", "ひとりの寿司店", "鳥ぎん", "Smoky", "ロピアの隣の八百屋"]) {
    assert.equal(isKnownChainName(n), false, n);
  }
});
