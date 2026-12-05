// デモ作成中に調べた店舗情報を、案件番号ごとに「未反映」で預かる受け口（Cloudflare Pages Functions：/api/demo-store-info）
//
// 預ける（Claude Codeから）：
//   POST /api/demo-store-info
//     { "caseNo": "A123", "token": "合言葉",
//       "fields": { "hours": "…", "regularHoliday": "…", "address": "…", "features": "…" },
//       "addressVerified": true, "sourceUrl": "https://…" }
//   電話番号は受け取らない（送られても捨てる）。確かな項目だけ入れる。addressVerified が true の住所だけ扱う。
// 取り出す（アプリから・ログイン中のメンバーだけ）：
//   GET  /api/demo-store-info   （Authorization: Bearer <FirebaseのIDトークン>）→ 未反映のものだけ
// 反映したと知らせる（アプリから）：
//   POST /api/demo-store-info  { "caseNo": "A123", "applied": true }   （Authorization: Bearer …）
//
// ここでは保存するだけ。訪問の項目への反映は、ログイン中のアプリが読み込みの時に行う（サーバーにFirebaseの秘密鍵は置かない）。
// 保存先：KV（DEMO_URLS）の storeinfo:<案件番号>

import { sameText, checkMember } from "./demo-url.js";
import { readIds, addId, dropId } from "../../lib/kv-index.js";
import { sanitizePayload } from "../../public/store-info.js";

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});
const CASE_RE = /^[A-Z]{1,3}\d{3}$|^DC-?\d+$/;
export const PREFIX = "storeinfo:";

export async function onRequestGet({ request, env }) {
  try {
    if (!env.DEMO_URLS) return json(503, { ok: false, error: "保存場所（KV：DEMO_URLS）が紐付けられていません" });
    const idToken = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!idToken || !(await checkMember(idToken, env))) return json(401, { ok: false, error: "ログインしたメンバーだけが見られます" });
    const items = {};
    // 一覧（list）は使わない：目次（idx:storeinfo）にある案件だけを get で読む
    await Promise.all((await readIds(env.DEMO_URLS, "storeinfo", PREFIX)).map(async (id) => {
      const v = await env.DEMO_URLS.get(PREFIX + id, "json");
      if (v && v.status === "pending") items[id] = v;
    }));
    return json(200, { ok: true, items });
  } catch (e) {
    return json(500, { ok: false, error: "処理中にエラーが起きました：" + e.message });
  }
}

export async function onRequestPost({ request, env }) {
  try {
    if (!env.DEMO_URLS) return json(503, { ok: false, error: "保存場所（KV：DEMO_URLS）が紐付けられていません" });
    let body;
    try { body = await request.json(); } catch { return json(400, { ok: false, error: "JSONの形式が正しくありません" }); }
    const caseNo = String(body.caseNo || "").trim().toUpperCase();
    if (!CASE_RE.test(caseNo)) return json(400, { ok: false, error: "案件番号の形式が正しくありません（例：A012）" });
    const key = PREFIX + caseNo;

    // アプリから：反映済みの印を付ける（二度取り込まない）
    if (body.applied === true) {
      const idToken = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      if (!idToken || !(await checkMember(idToken, env))) return json(401, { ok: false, error: "ログインしたメンバーだけが操作できます" });
      const cur = await env.DEMO_URLS.get(key, "json");
      if (!cur) return json(200, { ok: true, caseNo, applied: false });
      // 反映を知らせる間に新しい内容が預けられていたら、新しい方は未反映のまま残す
      if (body.at && cur.at !== body.at) return json(200, { ok: true, caseNo, applied: false, newer: true });
      await env.DEMO_URLS.put(key, JSON.stringify({ ...cur, status: "applied", appliedAt: new Date().toISOString() }));
      await dropId(env.DEMO_URLS, "storeinfo", PREFIX, caseNo); // 反映済みは目次から外す
      return json(200, { ok: true, caseNo, applied: true });
    }

    // Claude Codeから：合言葉で預ける
    const TOKEN = String(env.INTEGRATION_TOKEN || "").trim();
    if (!TOKEN) return json(503, { ok: false, error: "連携の設定がまだです（Cloudflareの環境変数 INTEGRATION_TOKEN が必要）" });
    if (!sameText(String(body.token || "").trim(), TOKEN)) return json(401, { ok: false, error: "合言葉（token）が違います" });
    const p = sanitizePayload(body);
    if (!Object.keys(p.fields).length) return json(400, { ok: false, error: "預ける項目がありません（hours・regularHoliday・address・features のどれか。住所は addressVerified:true のときだけ）" });
    const at = new Date().toISOString();
    await env.DEMO_URLS.put(key, JSON.stringify({ caseNo, ...p, status: "pending", at }));
    await addId(env.DEMO_URLS, "storeinfo", PREFIX, caseNo);
    return json(200, { ok: true, caseNo, saved: Object.keys(p.fields), message: `案件 ${caseNo} の店舗情報を預かりました（アプリが次に読み込む時に反映されます）` });
  } catch (e) {
    return json(500, { ok: false, error: "処理中にエラーが起きました：" + e.message });
  }
}
