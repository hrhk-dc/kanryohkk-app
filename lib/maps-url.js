// Googleマップの短縮URL（maps.app.goo.gl・goo.gl/maps）を、リダイレクトをたどって長いURLにする。
// 通信先は Google のドメインだけ（途中で別のドメインに飛ばされたら止める）。長いURLは通信せずそのまま返す。

export const SHORT_HOST = /^(maps\.app\.goo\.gl|goo\.gl)$/i;
export const GOOGLE_HOST = /^((www\.)?google\.[a-z.]+|maps\.google\.[a-z.]+)$/i;
const CONSENT_HOST = /^consent\.google\.[a-z.]+$/i;
const UA = "Mozilla/5.0 (compatible; kanryohkk-app)";
const MAX_HOPS = 6;

export const isShortUrl = (u) => { try { return SHORT_HOST.test(new URL(u).hostname); } catch { return false; } };
export const isMapsUrl = (u) => { try { const h = new URL(u).hostname; return SHORT_HOST.test(h) || GOOGLE_HOST.test(h); } catch { return false; } };

// 同意画面（consent.google.com/m?continue=…）に飛ばされたときは、continue の先を使う
function unwrapConsent(u) {
  try {
    const url = new URL(u);
    if (CONSENT_HOST.test(url.hostname)) {
      const next = url.searchParams.get("continue");
      if (next) return next;
    }
  } catch { /* そのまま返す */ }
  return u;
}

// 本文（リダイレクトせず 200 で返ってきたとき）から、長いURLを探す（canonical・og:url・meta refresh・本文中のGoogleマップのURL）
export function longUrlFromHtml(html) {
  const s = String(html || "");
  const pats = [
    /<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i,
    /<meta[^>]+property=["']og:url["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+http-equiv=["']refresh["'][^>]*content=["'][^"']*url=([^"']+)["']/i,
    // 本文の中のURLは、店のURLらしいもの（/maps/place/・q=・ftid=）だけ。無関係な Google マップのURLを拾わない
    /(https?:\/\/(?:www\.)?google\.[a-z.]+\/maps\/place\/[^\s"'<>\\]+)/i,
    /(https?:\/\/(?:www\.|maps\.)?google\.[a-z.]+\/maps\?[^\s"'<>\\]*(?:q|ftid)=[^\s"'<>\\]+)/i,
  ];
  for (const re of pats) {
    const m = s.match(re);
    if (!m) continue;
    const u = m[1].replace(/&amp;/g, "&");
    if (!isShortUrl(u) && isMapsUrl(u)) return u;
  }
  return "";
}

// 短縮URL → 長いURL。短縮でなければそのまま返す。展開できなければ Error（message は画面に出せる文）
export async function expandMapsUrl(link, fetchImpl = fetch) {
  if (!isShortUrl(link)) return { url: link, expanded: false, hops: 0 };
  let cur = link;
  for (let hop = 1; hop <= MAX_HOPS; hop++) {
    let res;
    try {
      res = await fetchImpl(cur, { method: "GET", redirect: "manual", headers: { "User-Agent": UA, "Accept-Language": "ja,en;q=0.8" } });
    } catch {
      throw new Error("短縮URLを開けませんでした。時間をおいてもう一度お試しください");
    }
    const loc = res.headers && res.headers.get && res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      let next;
      try { next = unwrapConsent(new URL(loc, cur).href); } catch { throw new Error("短縮URLの移動先が正しくありません"); }
      if (!isMapsUrl(next)) throw new Error("短縮URLの移動先がGoogleマップではありませんでした");
      if (!isShortUrl(next)) return { url: next, expanded: true, hops: hop };
      cur = next;
      continue;
    }
    if (res.status === 200 && res.text) {
      const found = longUrlFromHtml(await res.text());
      if (found) return { url: unwrapConsent(found), expanded: true, hops: hop };
    }
    throw new Error("短縮URLから場所を取り出せませんでした。Googleマップで開いたときの長いURLを貼ってください");
  }
  throw new Error("短縮URLの移動が多すぎて、場所を取り出せませんでした");
}
