// NSI（lib/nsi-chains.js）のブランド名と、店名を照らし合わせる。
// 画面側（public/maplist/chain-list.js）にも toString() でそのまま入れるため、この関数は外の変数を使わない
// （使うものは引数で渡す：norm＝normChainName、SET＝名前の集合、PRE＝前方一致に使う名前の配列）。
// 照合のしかた（部分一致で「名前の一部が入っている」だけでは外さない。個人店を巻き込まないため）：
//  1. 店名が、ブランド名と同じ（支店名・「店」などを除いた形も見る）
//  2. 店名の最初の語（空白区切り）が、ブランド名と同じ
//  3. 店名がブランド名で始まり、残りが「渋谷店」のような支店名だけ（3文字以上の日本語／5文字以上の英字のブランドのみ）
export function nsiIsChain(name, norm, SET, PRE) {
  const raw = String(name || "").normalize("NFKC").trim();
  const n = norm(raw);
  if (n.length < 2) return false;
  const cands = [n, n.replace(/(本店|支店|店舗|店|館|[0-9]+号店)+$/, ""), norm(raw.replace(/[\s　]+\S*店(舗)?$/, ""))];
  const first = norm(raw.split(/[\s　]+/)[0]);
  if (first.length >= 5 || (first.length >= 3 && /[^\x00-\x7f]/.test(first))) cands.push(first);
  if (cands.some((c) => c.length >= 2 && SET.has(c))) return true;
  for (const a of PRE) {
    if (n.length > a.length && n.startsWith(a) && /^.{1,12}(店|支店|本店|館|号店)$/.test(n.slice(a.length))) return true;
  }
  return false;
}

// 前方一致に使うブランド名（短すぎる名前は、個人店の名前と重なりやすいので使わない）
export function nsiPrefixNames(names) {
  return names.filter((a) => (/[^\x00-\x7f]/.test(a) ? a.length >= 3 : a.length >= 5));
}
