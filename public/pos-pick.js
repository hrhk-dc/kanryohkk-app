// ピンの位置を、複数の調べ方の結果から選ぶ決まり（画面に依存しない）
// 候補：{ lat, lng, level: addr|town|view|city, src: "link-exact"|"link-guess"|"addr", approx }
//  - link-exact：リンクに書かれた店そのものの座標（!3d!4d / q=緯度,経度）
//  - link-guess：リンクの店名・住所から推し量った位置（同じ市内の別の店に当たることがある）
//  - addr：登録された住所（番地まで）から国土地理院などで求めた位置
// 決まり：
//  1) 店そのものの座標があれば、それ
//  2) 番地まで分かる住所の位置があれば、リンクの推し量りより優先（離れていれば住所を採る）
//  3) 住所が町名までしか分からないとき、リンクの推し量りがその町の近くにあれば（より細かいので）それを採る。遠ければ使わない
//  4) 市区町村までしか分からない位置では確定しない（null）
const RANK = { city: 1, view: 2, town: 2, addr: 3 };
export const rankOf = (p) => (p ? RANK[p.level] || 0 : 0);
export const FAR_M = 300; // 番地まで分かる位置どうしがこれ以上離れていたら「食い違い」
export const TOWN_M = 1000; // 町名までの位置から、これ以上離れた推し量りは、その町の外とみなす

const R = 6371000, rad = (d) => (d * Math.PI) / 180;
export function distMeters(a, b) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** 候補から1つ選ぶ → { pos, why } 。pos が null のとき why に理由（rough＝市区町村までしか分からない） */
export function pickPos(cands) {
  const list = (cands || []).filter((c) => c && Number.isFinite(c.lat) && Number.isFinite(c.lng) && rankOf(c) >= 1);
  const by = (src) => list.filter((c) => c.src === src);
  const exact = by("link-exact")[0];
  if (exact) return { pos: exact, why: "" };
  const byAddr = by("addr").sort((a, b) => rankOf(b) - rankOf(a))[0] || null;
  const guess = by("link-guess").sort((a, b) => rankOf(b) - rankOf(a))[0] || null;
  const view = list.find((c) => c.level === "view") || null;
  let best = null, note = "";
  if (byAddr && rankOf(byAddr) >= 3) {
    best = byAddr;
    if (guess && rankOf(guess) >= 3 && distMeters(guess, byAddr) > FAR_M) note = "リンクからの推し量りは、住所の位置と離れていたので使いませんでした";
  } else if (byAddr && guess) {
    // 住所は町名まで。推し量りがその町の近くなら、より細かいのでそれを採る
    best = distMeters(guess, byAddr) <= TOWN_M && rankOf(guess) >= rankOf(byAddr) ? guess : byAddr;
    if (best === byAddr && rankOf(guess) >= 3) note = "リンクからの推し量りは、住所の町から離れていたので使いませんでした";
  } else {
    best = byAddr || guess || view;
  }
  if (!best && view) best = view;
  if (!best || rankOf(best) < 2) return { pos: null, why: "rough" }; // 市区町村までの位置では確定しない
  return { pos: best, why: "", note };
}
