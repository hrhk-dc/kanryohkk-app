// デモサイト作成の状態（待機中・作成中・完了・失敗）を案件番号ごとに保存・取得する（/api/demo-status）
//
// 更新（GitHub Actionsから・合言葉が必要）：
//   POST /api/demo-status  { "caseNo": "A012", "state": "running|failed|done", "logUrl": "https://github.com/…/actions/runs/…", "message": "…", "token": "合言葉" }
// 取得（アプリから・ログイン中のメンバーだけ）：
//   GET  /api/demo-status  （Authorization: Bearer <FirebaseのIDトークン>）
// 保存先は /api/demo-url と同じ Cloudflare KV（DEMO_URLS）。キーは "status:<案件番号>"。

import { checkMember, sameText } from "./demo-url.js";

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});
const CASE = /^[A-Z]{1,3}\d{3}$|^DC-?\d+$/;
const STATES = ["waiting", "running", "done", "failed"];

export async function onRequestGet({ request, env }) {
  try {
    if (!env.DEMO_URLS) return json(503, { ok: false, error: "保存場所（KV：DEMO_URLS）が紐付けられていません" });
    const idToken = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!idToken || !(await checkMember(idToken))) return json(401, { ok: false, error: "ログインしたメンバーだけが見られます" });
    const items = {};
    let cursor;
    do {
      const page = await env.DEMO_URLS.list({ prefix: "status:", cursor });
      await Promise.all(page.keys.map(async ({ name }) => {
        const v = await env.DEMO_URLS.get(name, "json");
        if (v?.state) items[name.slice(7)] = v;
      }));
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    return json(200, { ok: true, items });
  } catch (e) {
    return json(500, { ok: false, error: "処理中にエラーが起きました：" + e.message });
  }
}

export async function onRequestPost({ request, env }) {
  try {
    if (!env.DEMO_URLS) return json(503, { ok: false, error: "保存場所（KV：DEMO_URLS）が紐付けられていません" });
    const TOKEN = String(env.INTEGRATION_TOKEN || "").trim();
    if (!TOKEN) return json(503, { ok: false, error: "連携の設定がまだです（INTEGRATION_TOKEN が必要）" });
    let body;
    try { body = await request.json(); } catch { return json(400, { ok: false, error: "JSONの形式が正しくありません" }); }
    if (!sameText(String(body.token || "").trim(), TOKEN)) return json(401, { ok: false, error: "合言葉（token）が違います" });
    const caseNo = String(body.caseNo || "").trim().toUpperCase();
    const state = String(body.state || "");
    if (!CASE.test(caseNo)) return json(400, { ok: false, error: "案件番号の形式が正しくありません" });
    if (!STATES.includes(state)) return json(400, { ok: false, error: "state が正しくありません" });
    const logUrl = /^https:\/\/github\.com\/[^\s"'<>]+$/.test(String(body.logUrl || "")) ? String(body.logUrl) : undefined;
    const prev = await env.DEMO_URLS.get("status:" + caseNo, "json");
    await env.DEMO_URLS.put("status:" + caseNo, JSON.stringify({
      state, logUrl, mapsUrl: prev?.mapsUrl, message: String(body.message || "").slice(0, 300), at: new Date().toISOString()
    }));
    return json(200, { ok: true, caseNo, state });
  } catch (e) {
    return json(500, { ok: false, error: "処理中にエラーが起きました：" + e.message });
  }
}
