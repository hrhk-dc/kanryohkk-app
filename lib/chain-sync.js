// 画面（public/maplist/chain-list.js）用のチェーン一覧を、lib/chain-list.js から作る。
// 画面の候補も、サーバーと同じ一覧・同じ比べ方で「チェーン」を外す（どの経路から来ても外すため）。
import { CHAIN_LIST, normChainName } from "./chain-list.js";

export function chainClientSource() {
  const data = JSON.stringify(CHAIN_LIST);
  return `// 自動生成（lib/chain-list.js から）。直すときは lib 側を直して \`node scripts/sync-chains.mjs\` を実行する。
(function () {
  'use strict';
  var norm = ${normChainName.toString()};
  var LIST = ${data};
  var ALIASES = [];
  LIST.forEach(function (x) { x[1].forEach(function (n) { var k = norm(n); if (k) ALIASES.push(k); }); });
  window.VLA_CHAIN_LIST = LIST;
  // 店の名前がチェーンか（表記のゆれ込み）
  window.VLA_IS_CHAIN = function (name) {
    var n = norm(name);
    return !!n && ALIASES.some(function (a) { return n.indexOf(a) >= 0; });
  };
})();
`;
}
