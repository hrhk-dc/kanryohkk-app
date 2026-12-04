// 候補の店ごとに、Google マップのウェブサイト欄（地球儀マークのリンク先）を調べる（POST /api/ml-site-check）。Google の API は使わない。
// 入力：{ shops: [{ id, name, address, lat, lng, altNames }] }（最大20件。検索の1ページぶん）
// 出力：{ ok, results: { <id>: { status: "own" | "none" | "unknown", url } } }
//   own＝独自ドメインの専用サイトがある（候補から外す）／none＝なし・SNSのみ・ポータルのみ（残す）／unknown＝調べられなかった（残す）
// 結果は店ごとに3日間、使い回す（Google を呼び直さない）。1分に10回まで。
import { hitLimit, clientIp, tooMany } from "../../lib/rate-limit.js";
import { checkShopSite } from "../../lib/google-site.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const TTL = 3 * 24 * 3600;
const MAX_SHOPS = 20;

export async function onRequestPost({ request }) {
  const lim = hitLimit(`site:${clientIp(request)}`, 10, 60_000);
  if (!lim.ok) return tooMany(lim.retryAfter);
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "条件が正しくありません" }, 400); }
  const shops = (Array.isArray(body?.shops) ? body.shops : []).slice(0, MAX_SHOPS)
    .filter((s) => s && typeof s.id === "string" && typeof s.name === "string" && Number.isFinite(s.lat) && Number.isFinite(s.lng));
  if (!shops.length) return json({ ok: false, error: "店がありません" }, 400);
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const results = {};
  let next = 0;
  const worker = async () => {
    while (next < shops.length) {
      const s = shops[next++];
      const key = new Request(`https://cache.local/site-check/v1?id=${encodeURIComponent(s.id)}&n=${encodeURIComponent(s.name)}`);
      let r = null;
      try { const hit = cache && await cache.match(key); if (hit) r = await hit.json(); } catch { /* 使い回せなくても調べる */ }
      if (!r) {
        r = await checkShopSite({ name: s.name, address: s.address || "", lat: s.lat, lng: s.lng, altNames: Array.isArray(s.altNames) ? s.altNames.slice(0, 4) : [] }, (u, o) => fetch(u, { ...o, signal: AbortSignal.timeout(6000) }));
        if (cache && r.status !== "unknown") { try { await cache.put(key, new Response(JSON.stringify(r), { headers: { "Cache-Control": `public, max-age=${TTL}` } })); } catch { /* 覚えられなくても動く */ } }
      }
      results[s.id] = r;
    }
  };
  await Promise.all(Array.from({ length: 5 }, worker));
  return json({ ok: true, results });
}
