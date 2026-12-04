// 翌日訪問リストに保存されたGoogleマップのリンクを「デモサイト作成の依頼」として預かる（/api/demo-queue）
//
// 依頼を積む（アプリから・ログイン中のメンバーだけ）：
//   POST /api/demo-queue  Authorization: Bearer <FirebaseのIDトークン>
//   { "items": [ { "caseNo": "A020", "visitDate": "2026-11-06", "mapsUrl": "https://maps.app.goo.gl/...", "shopName": "…", ... } ] }
// 依頼を受け取る（Claude Codeから・合言葉が必要）：
//   GET  /api/demo-queue  X-Integration-Token: <合言葉>
// 作り終えたら /api/demo-url にURLを登録すると、その案件の依頼は自動で消える。
// 取り消し：DELETE /api/demo-queue?caseNo=A020  X-Integration-Token: <合言葉>
//
// 保存先は /api/demo-url と同じ Cloudflare KV（DEMO_URLS）。キーは "queue:<案件番号>"。

import { checkMember, sameText } from "./demo-url.js";

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});
const CASE = /^[A-Z]{1,3}\d{3}$|^DC-?\d+$/;
const MAPS = /^https:\/\/(maps\.app\.goo\.gl|goo\.gl|(www\.)?google\.[a-z.]+|maps\.google\.[a-z.]+)\/[^\s"'<>]*$/i;
const KEEP = ["shopName", "area", "prefecture", "city", "ward", "category", "hours", "address", "phone", "rating", "website", "visitTime", "personName"];

// 依頼を預けたら、GitHub（hrhk-dc/dc-demo-lp の demo-dispatch）にも合図を送り、デモの自動作成を起動する。
// トークン（Actionsの起動だけができる細かい権限のもの）は、Cloudflareのシークレット GITHUB_DISPATCH_TOKEN に置く。ブラウザには出さない。
// 同じ案件・同じマップのリンクへの重複起動は、KVの送信済み印（"sent:<案件番号>"）で防ぐ。起動に失敗した時は印を付けない（次の保存でやり直す）。
const DISPATCH_URL = "https://api.github.com/repos/hrhk-dc/dc-demo-lp/actions/workflows/demo-dispatch.yml/dispatches";
const RETRY_MS = 30 * 60 * 1000;          // 送信済みでも、30分たってもデモが登録されなければ、もう一度送れる（取り消されたり失敗した分の再送）
const KEEP_MS = 30 * 24 * 3600 * 1000;    // 古い印・依頼は30日で掃除する
export async function dispatchDemo(env, { caseNo, mapsUrl, visitDate }, fetchFn = fetch, now = Date.now()) {
  const token = String(env.GITHUB_DISPATCH_TOKEN || "").trim();
  if (!token) return "no-token";                                   // 未設定の間は、何もしない（従来どおり依頼だけ預かる）
  const sent = await env.DEMO_URLS.get("sent:" + caseNo, "json");
  if (sent?.mapsUrl === mapsUrl && now - Date.parse(sent.at || 0) < RETRY_MS) return "already";   // 送信済み（直近）
  const inputs = { caseNo, mapsUrl };
  if (/^\d{4}-\d{2}-\d{2}$/.test(visitDate || "")) inputs.visitDate = visitDate;
  const r = await fetchFn(DISPATCH_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "dc-report-app", "Content-Type": "application/json"
    },
    body: JSON.stringify({ ref: "main", inputs })
  });
  if (r.status !== 204) return "failed:" + r.status;
  await env.DEMO_URLS.put("sent:" + caseNo, JSON.stringify({ mapsUrl, at: new Date(now).toISOString() }));
  return "sent";
}

// 依頼ファイル：合図と一緒に、dc-demo-lp の queue/<案件番号>.json にも依頼を残す。
// 同じ案件を別の保存と同時に起動して待機中の実行が取り消されても、ファイルが残るので、次の実行（queue を処理する回）が拾える。
// ファイルが置けなくても（権限・通信）、合図と依頼の保存は成功のまま。結果は "written" / "exists" / "no-token" / "failed:<状態>"。
const FILE_API = "https://api.github.com/repos/hrhk-dc/dc-demo-lp/contents/queue/";
const b64 = (text) => { const bytes = new TextEncoder().encode(text); let bin = ""; for (const b of bytes) bin += String.fromCharCode(b); return btoa(bin); };
export async function putRequestFile(env, { caseNo, mapsUrl, visitDate, info = {} }, fetchFn = fetch) {
  const token = String(env.GITHUB_DISPATCH_TOKEN || "").trim();
  if (!token) return "no-token";
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "dc-report-app", "Content-Type": "application/json" };
  const url = `${FILE_API}${encodeURIComponent(caseNo)}.json`;
  let sha;
  const cur = await fetchFn(url + "?ref=main", { headers });
  if (cur.status === 200) {
    const j = await cur.json();
    try { if (JSON.parse(atob(String(j.content || "").replace(/\n/g, ""))).mapsUrl === mapsUrl) return "exists"; } catch { /* 読めなければ上書き */ }
    sha = j.sha;
  } else if (cur.status !== 404) return "failed:" + cur.status;
  // 地域：フォームの「地域」欄（マップ読み取りが入れる area）を優先。無ければ 都道府県＋市＋区 から組み立てる
  const area = info.area || [info.prefecture, info.city, info.ward].filter(Boolean).join("");
  const body = { caseNo, mapsUrl, visitDate: visitDate || "", shopName: info.shopName || "", area, category: info.category || "" };
  const put = await fetchFn(url, {
    method: "PUT", headers,
    body: JSON.stringify({ message: `デモ依頼 ${caseNo}`, content: b64(JSON.stringify(body, null, 1) + "\n"), branch: "main", ...(sha ? { sha } : {}) })
  });
  return put.status === 200 || put.status === 201 ? "written" : "failed:" + put.status;
}

// 未送信・取りこぼしの依頼をもう一度送り、古い印・依頼を掃除する（アプリを開いた時に呼ばれる）
export async function sweepQueue(env, fetchFn = fetch, now = Date.now()) {
  const out = { redispatched: [], cleaned: 0, failed: 0 };
  let cursor;
  const queued = [];
  do {
    const page = await env.DEMO_URLS.list({ prefix: "queue:", cursor });
    for (const { name } of page.keys) { const v = await env.DEMO_URLS.get(name, "json"); if (v) queued.push([name, v]); }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  queued.sort((a, b) => String(a[1].at).localeCompare(String(b[1].at)));
  for (const [name, q] of queued) {
    const done = await env.DEMO_URLS.get(q.caseNo, "json");
    if (done?.url) { await env.DEMO_URLS.delete(name); await env.DEMO_URLS.delete("sent:" + q.caseNo); out.cleaned++; continue; }
    if (now - Date.parse(q.at || 0) > KEEP_MS) { await env.DEMO_URLS.delete(name); await env.DEMO_URLS.delete("sent:" + q.caseNo); out.cleaned++; continue; }
    if (out.redispatched.length >= 5) continue;                      // 1回に再送するのは5件まで
    try {
      const r = await dispatchDemo(env, { caseNo: q.caseNo, mapsUrl: q.mapsUrl, visitDate: q.visitDate }, fetchFn, now);
      if (r === "sent") out.redispatched.push(q.caseNo); else if (r.startsWith("failed")) out.failed++;
    } catch (e) { out.failed++; }
  }
  // 依頼がもう無いのに残っている「送信済み印」を掃除
  cursor = undefined;
  do {
    const page = await env.DEMO_URLS.list({ prefix: "sent:", cursor });
    for (const { name } of page.keys) {
      const v = await env.DEMO_URLS.get(name, "json");
      const hasQueue = queued.some(([qn]) => qn === "queue:" + name.slice(5));
      if (!hasQueue && (!v || now - Date.parse(v.at || 0) > KEEP_MS)) { await env.DEMO_URLS.delete(name); out.cleaned++; }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out;
}

function tokenOk(request, env) {
  const TOKEN = String(env.INTEGRATION_TOKEN || "").trim();
  const got = String(request.headers.get("x-integration-token") || "").trim();
  return TOKEN && got && sameText(got, TOKEN);
}

export async function onRequestPost({ request, env }) {
  try {
    if (!env.DEMO_URLS) return json(503, { ok: false, error: "保存場所（KV：DEMO_URLS）が紐付けられていません" });
    const idToken = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!idToken || !(await checkMember(idToken, env))) return json(401, { ok: false, error: "ログインしたメンバーだけが依頼できます" });
    let body;
    try { body = await request.json(); } catch { return json(400, { ok: false, error: "JSONの形式が正しくありません" }); }
    if (body.resend === true) return json(200, { ok: true, ...(await sweepQueue(env)) });
    const list = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
    const queued = [], dispatched = {}, files = {};
    for (const it of list) {
      const caseNo = String(it.caseNo || "").trim().toUpperCase();
      const mapsUrl = String(it.mapsUrl || "").trim();
      if (!CASE.test(caseNo) || !MAPS.test(mapsUrl)) continue;
      // 同じマップのリンクでデモが作成済みなら、依頼し直さない
      const done = await env.DEMO_URLS.get(caseNo, "json");
      if (done?.url && done.mapsUrl === mapsUrl) continue;
      const info = {};
      for (const k of KEEP) if (it[k]) info[k] = String(it[k]).slice(0, 2000);
      await env.DEMO_URLS.put("queue:" + caseNo, JSON.stringify({
        caseNo, mapsUrl, visitDate: String(it.visitDate || "").slice(0, 10), info, at: new Date().toISOString()
      }));
      queued.push(caseNo);
      try {
        try { files[caseNo] = await putRequestFile(env, { caseNo, mapsUrl, visitDate: String(it.visitDate || "").slice(0, 10), info }); } catch (e) { files[caseNo] = "error"; }
        const res = await dispatchDemo(env, { caseNo, mapsUrl, visitDate: String(it.visitDate || "").slice(0, 10) });
        dispatched[caseNo] = res;
      } catch (e) { dispatched[caseNo] = "error"; }   // 合図が失敗しても、依頼の保存は成功のまま
    }
    return json(200, { ok: true, queued, dispatched, files });
  } catch (e) {
    return json(500, { ok: false, error: "処理中にエラーが起きました：" + e.message });
  }
}

export async function onRequestGet({ request, env }) {
  try {
    if (!env.DEMO_URLS) return json(503, { ok: false, error: "保存場所（KV：DEMO_URLS）が紐付けられていません" });
    if (!tokenOk(request, env)) return json(401, { ok: false, error: "合言葉が違います" });
    const items = [];
    let cursor;
    do {
      const page = await env.DEMO_URLS.list({ prefix: "queue:", cursor });
      for (const { name } of page.keys) {
        const v = await env.DEMO_URLS.get(name, "json");
        if (v) items.push(v);
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    items.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    return json(200, { ok: true, items });
  } catch (e) {
    return json(500, { ok: false, error: "処理中にエラーが起きました：" + e.message });
  }
}

export async function onRequestDelete({ request, env }) {
  if (!env.DEMO_URLS) return json(503, { ok: false, error: "保存場所（KV：DEMO_URLS）が紐付けられていません" });
  if (!tokenOk(request, env)) return json(401, { ok: false, error: "合言葉が違います" });
  const caseNo = String(new URL(request.url).searchParams.get("caseNo") || "").trim().toUpperCase();
  if (!CASE.test(caseNo)) return json(400, { ok: false, error: "案件番号の形式が正しくありません" });
  await env.DEMO_URLS.delete("queue:" + caseNo);
  return json(200, { ok: true, caseNo, deleted: true });
}
