// 画面（public/maplist/chain-list.js）用のチェーン一覧を、lib/chain-list.js から作る。
// 画面の候補も、サーバーと同じ一覧・同じ比べ方で「チェーン」を外す（どの経路から来ても外すため）。
import { CHAIN_LIST, CHAIN_WORDS, normChainName } from "./chain-list.js";
import { NSI_NAMES, NSI_META } from "./nsi-chains.js";
import { nsiIsChain, nsiPrefixNames } from "./nsi-match.js";

export function chainClientSource() {
  const aliases = [...new Set(CHAIN_LIST.flatMap(([, names]) => names).map(normChainName))].filter((n) => n.length > 3 || /[^\x00-\x7f]/.test(n));
  return `// 自動生成（lib/chain-list.js から）。直すときは lib 側を直して \`node scripts/sync-chains.mjs\` を実行する。
(function () {
  'use strict';
  var norm = ${normChainName.toString()};
  var ALIASES = ${JSON.stringify(aliases)};
  var WORDS = ${JSON.stringify(CHAIN_WORDS)};
  var WORD_RE = new RegExp("(^|[^a-z0-9])(" + WORDS.join("|") + ")([^a-z0-9]|$)");
  var NSI_SET = {};
  ${JSON.stringify(NSI_NAMES)}.forEach(function (n) { NSI_SET[n] = 1; });
  var NSI_PRE = ${JSON.stringify(nsiPrefixNames(NSI_NAMES))};
  var nsiIsChain = ${nsiIsChain.toString()};
  window.VLA_NSI_META = ${JSON.stringify(NSI_META)};
  window.VLA_CHAIN_LIST = ${JSON.stringify(CHAIN_LIST)};
  // 店の名前がチェーンか（表記のゆれ込み。単語の一覧は単語として出てきたときだけ）
  window.VLA_IS_CHAIN = function (name) {
    var n = norm(name);
    if (!n) return false;
    if (ALIASES.some(function (a) { return n.indexOf(a) >= 0; })) return true;
    if (nsiIsChain(name, norm, { has: function (k) { return NSI_SET[k] === 1; } }, NSI_PRE)) return true;
    return WORD_RE.test(String(name || '').normalize('NFKC').toLowerCase());
  };
})();
`;
}
