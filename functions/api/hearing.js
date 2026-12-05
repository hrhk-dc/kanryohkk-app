// 制作ヒアリングシートの回答を預かる（Cloudflare Pages Functions：/api/hearing）
//
// 回答を送る（お客様・営業どちらも。ログイン不要。回数制限つき）：
//   POST /api/hearing  { "answers": { "caseNo": "A012", "shop": "…", … } }  → { ok:true, id }
// 回答を見る・消す（ログイン中のメンバーだけ）：
//   GET    /api/hearing   （Authorization: Bearer <FirebaseのIDトークン>）
//   DELETE /api/hearing?id=<id>  （同上。管理者に限らず、メンバーなら消せる）
//
// 保存先は /api/demo-url と同じ Cloudflare KV（DEMO_URLS）。キーは "hearing:<id>"。
// Firestore のルールの公開（Firebaseコンソールでの手作業）が要らないよう、ここに置いている。
import { checkMember } from "./demo-url.js";
import { readIds, addId, dropId } from "../../lib/kv-index.js";
import { hitLimit, clientIp, tooMany } from "../../lib/rate-limit.js";

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});
const MAX_BODY = 40000;     // 文字数の上限（長すぎる送信は受けない）
const MAX_VALUE = 3000;     // 1項目の文字数の上限
const MAX_KEYS = 60;

// 回答を整える：キーは英数字だけ、値は文字列だけ（チェックボックスは「、」でつないだ文字列）
export function cleanAnswers(a) {
  const out = {};
  if (!a || typeof a !== "object" || Array.isArray(a)) return out;
  for (const [k, v] of Object.entries(a).slice(0, MAX_KEYS)) {
    if (!/^[A-Za-z0-9_]{1,30}$/.test(k)) continue;
    if (typeof v !== "string") continue;
    out[k] = v.trim().slice(0, MAX_VALUE);
  }
  return out;
}

// 項目名（画面に出す見出し）も同じ形で整える
export function cleanLabels(a, answers) {
  const out = {};
  if (!a || typeof a !== "object" || Array.isArray(a)) return out;
  for (const k of Object.keys(answers)) if (typeof a[k] === "string") out[k] = a[k].trim().slice(0, 200);
  return out;
}

export async function onRequestPost({ request, env }) {
  try {
    if (!env.DEMO_URLS) return json(503, { ok: false, error: "保存場所（KV：DEMO_URLS）が紐付けられていません" });
    const lim = hitLimit(`hearing:${clientIp(request)}`, 8, 60_000);
    if (!lim.ok) return tooMany(lim.retryAfter);
    const text = await request.text();
    if (text.length > MAX_BODY) return json(413, { ok: false, error: "送信内容が大きすぎます" });
    let body;
    try { body = JSON.parse(text); } catch { return json(400, { ok: false, error: "JSONの形式が正しくありません" }); }
    const answers = cleanAnswers(body.answers);
    if (!Object.values(answers).some(Boolean)) return json(400, { ok: false, error: "回答が空です" });
    const caseNo = (answers.caseNo || "").toUpperCase().replace(/[－ー−]/g, "-");
    const id = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
    const rec = { id, caseNo, shop: answers.shop || "", answers, labels: cleanLabels(body.labels, answers), submittedAt: new Date().toISOString() };
    await env.DEMO_URLS.put("hearing:" + id, JSON.stringify(rec));
    await addId(env.DEMO_URLS, "hearing", "hearing:", id);
    return json(200, { ok: true, id });
  } catch (e) {
    return json(500, { ok: false, error: "処理中にエラーが起きました：" + e.message });
  }
}

async function memberOnly(request, env) {
  if (!env.DEMO_URLS) return json(503, { ok: false, error: "保存場所（KV：DEMO_URLS）が紐付けられていません" });
  const idToken = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!idToken || !(await checkMember(idToken, env))) return json(401, { ok: false, error: "ログインしたメンバーだけが見られます" });
  return null;
}

export async function onRequestGet({ request, env }) {
  try {
    const denied = await memberOnly(request, env);
    if (denied) return denied;
    const items = [];
    await Promise.all((await readIds(env.DEMO_URLS, "hearing", "hearing:")).map(async (id) => { const v = await env.DEMO_URLS.get("hearing:" + id, "json"); if (v) items.push(v); }));
    items.sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
    return json(200, { ok: true, items });
  } catch (e) {
    return json(500, { ok: false, error: "処理中にエラーが起きました：" + e.message });
  }
}

export async function onRequestDelete({ request, env }) {
  try {
    const denied = await memberOnly(request, env);
    if (denied) return denied;
    const id = new URL(request.url).searchParams.get("id") || "";
    if (!/^[a-z0-9-]{6,40}$/.test(id)) return json(400, { ok: false, error: "idの形式が正しくありません" });
    await env.DEMO_URLS.delete("hearing:" + id);
    await dropId(env.DEMO_URLS, "hearing", "hearing:", id);
    return json(200, { ok: true, id, deleted: true });
  } catch (e) {
    return json(500, { ok: false, error: "処理中にエラーが起きました：" + e.message });
  }
}
