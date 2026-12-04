// 候補の店ごとの「ウェブサイト欄（Googleマップの地球儀マーク）」の確認結果（POST /api/ml-site-check）。Googleの有料APIは使わない。
// Cloudflare から Google を直接呼ぶと429で断られるため、調べるのは GitHub Actions（dc-demo-lp の site-check）。ここは「結果の置き場」と「Actions を起動する窓口」。
//
// ① 画面から：{ shops: [{ id, name, address, lat, lng }], poll?: true }（最大20件）
//    → { ok, results: { <id>: "own" | "none" }, pending: [<id>] }
//    own＝独自ドメインの専用サイトあり（候補から外す）／none＝なし・SNSのみ・ポータルのみ（残す）／pending＝確認中（まだ残す）
//    結果が未確認の店があり、poll でなければ、Actions に確認を頼む（同じ店は10分間、重ねて頼まない）。poll は読むだけ。
// ② Actions から：X-Integration-Token つき { results: [{ key, status: "own"|"none", url }] } → KV に保存（最終結果だけ。180日）
//    「調べられず」は保存しない（次の検索でまた頼む）。KV の書き込みは最終結果の分だけ。
import { hitLimit, clientIp, tooMany } from "../../lib/rate-limit.js";
import { siteKey } from "../../lib/google-site.js";
import { sameText } from "./demo-url.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const MAX_SHOPS = 20;
const TTL = 180 * 24 * 3600;
const PENDING_S = 600;
const DISPATCH_URL = "https://api.github.com/repos/hrhk-dc/dc-demo-lp/actions/workflows/site-check.yml/dispatches";

export async function dispatchSiteCheck(env, shops, fetchFn = fetch) {
  const token = String(env.GITHUB_DISPATCH_TOKEN || "").trim();
  if (!token || !shops.length) return "no-token";
  const payload = JSON.stringify(shops.map((s) => [siteKey(s), s.name, s.address || "", s.lat, s.lng]));
  const r = await fetchFn(DISPATCH_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "dc-report-app", "Content-Type": "application/json" },
    body: JSON.stringify({ ref: "main", inputs: { shops: payload } })
  });
  return r.status === 204 ? "sent" : "failed:" + r.status;
}

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "条件が正しくありません" }, 400); }

  // ② Actions からの結果の保存
  if (Array.isArray(body?.results)) {
    if (!sameText(request.headers.get("X-Integration-Token") || "", String(env.INTEGRATION_TOKEN || ""))) return json({ ok: false, error: "権限がありません" }, 401);
    const rows = body.results.slice(0, 100).filter((r) => r && /^site:/.test(r.key || "") && (r.status === "own" || r.status === "none"));
    await Promise.all(rows.map((r) => env.DEMO_URLS.put(r.key, JSON.stringify({ s: r.status, u: String(r.url || "").slice(0, 300) }), { expirationTtl: TTL })));
    return json({ ok: true, written: rows.length });
  }

  // ① 画面から
  const lim = hitLimit(`site:${clientIp(request)}`, 30, 60_000);
  if (!lim.ok) return tooMany(lim.retryAfter);
  const shops = (Array.isArray(body?.shops) ? body.shops : []).slice(0, MAX_SHOPS)
    .filter((s) => s && typeof s.id === "string" && typeof s.name === "string" && Number.isFinite(s.lat) && Number.isFinite(s.lng));
  if (!shops.length) return json({ ok: false, error: "店がありません" }, 400);
  const results = {}, missing = [];
  await Promise.all(shops.map(async (s) => {
    let v = null;
    try { v = await env.DEMO_URLS.get(siteKey(s), body.poll ? "json" : { type: "json", cacheTtl: 60 }); } catch { /* 読めない＝未確認 */ }
    if (v && (v.s === "own" || v.s === "none")) results[s.id] = v.s; else missing.push(s);
  }));
  let todo = [];
  if (missing.length && !body.poll) {
    const cache = typeof caches !== "undefined" ? caches.default : null;   // 重ねて頼まない印（Cache API。KVを使わない）
    for (const s of missing) {
      const mk = new Request(`https://cache.local/site-pending?k=${encodeURIComponent(siteKey(s))}`);
      let hit = false;
      try { hit = !!(cache && await cache.match(mk)); } catch { /* 印が読めなければ頼む */ }
      if (!hit) todo.push({ s, mk });
    }
    if (todo.length) {
      const st = await dispatchSiteCheck(env, todo.map((t) => t.s));
      if (st === "sent" && cache) await Promise.all(todo.map((t) => cache.put(t.mk, new Response("1", { headers: { "Cache-Control": `public, max-age=${PENDING_S}` } })).catch(() => {})));
    }
  }
  return json({ ok: true, results, pending: missing.map((s) => s.id) });
}
