// Claude Codeで作ったデモサイトのURLを、案件番号ごとに保存・取得する（Cloudflare Pages Functions：/api/demo-url）
//
// 保存（Claude Codeから）：
//   POST /api/demo-url  { "caseNo": "A012", "url": "https://xxx.pages.dev", "token": "合言葉" }
// 登録の解除（その案件のデモURLを消す。アプリの訪問リストから「デモサイトを開く」が消える）：
//   POST /api/demo-url  { "caseNo": "A012", "delete": true, "token": "合言葉" }   ※DELETEメソッドではなく、同じPOSTで delete:true を付ける
// 取得（アプリから・ログイン中のメンバーだけ）：
//   GET  /api/demo-url  （Authorization: Bearer <FirebaseのIDトークン>）
//
// 保存先は Cloudflare KV（名前空間を DEMO_URLS として紐付ける）。Firebaseの秘密鍵は使わない。
// 必要な設定：KVの紐付け DEMO_URLS と、環境変数 INTEGRATION_TOKEN（合言葉）だけ。

import { dropId } from "../../lib/kv-index.js";
const FIREBASE_API_KEY = "AIzaSyC7DblMiGT1f5bM9eIVka4xjndbi1cKpOc"; // 公開して問題ないウェブ用の値
const PROJECT_ID = "dc-report-8e1d1";
const OWNER = "hrhk@dc-hm.com";

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});

// 文字列を比べるのにかかる時間から合言葉を推測されないよう、常に全文字を比べる
export function sameText(a, b) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

// ログイン中のメンバーかどうかを、本人のIDトークンで確かめる
export async function checkMember(idToken, env = {}) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_API_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken })
  });
  const u = (await r.json())?.users?.[0];
  if (!u?.email || !u.emailVerified) return false;
  const email = u.email.toLowerCase();
  if (email === String(env.OWNER_EMAIL || OWNER).toLowerCase()) return true; // 環境変数 OWNER_EMAIL があればそちらを優先
  const m = await fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/settings/members`, {
    headers: { Authorization: `Bearer ${idToken}` }
  });
  if (!m.ok) return false;
  const f = (await m.json())?.fields || {};
  const list = (k) => (f[k]?.arrayValue?.values || []).map((v) => String(v.stringValue || "").toLowerCase());
  return list("emails").includes(email) || list("admins").includes(email);
}

// 全件の読み出し（KVの一覧＋1件ずつの取得）は重いので、同じ実行環境の中で20秒だけ使い回す。登録・削除があれば捨てる
const LIST_TTL_MS = 20_000;
let listMemo = { at: 0, items: null };
export function resetListMemo() { listMemo = { at: 0, items: null }; }
const CASE_OK = /^[A-Z]{1,3}\d{3}$|^DC-?\d+$/;
const MAX_CASES = 400;

export async function onRequestGet({ request, env }) {
  try {
    if (!env.DEMO_URLS) return json(503, { ok: false, error: "保存場所（KV：DEMO_URLS）が紐付けられていません" });
    const idToken = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!idToken || !(await checkMember(idToken, env))) return json(401, { ok: false, error: "ログインしたメンバーだけが見られます" });
    // KVの一覧（list）は使わない：アプリが知りたい案件番号（?cases=A001,A002,…）だけを、1件ずつ get で読む。site: など関係のないキーは読まない
    const want = [...new Set(String(new URL(request.url).searchParams.get("cases") || "").toUpperCase().split(",").map((c) => c.trim()).filter((c) => CASE_OK.test(c)))].slice(0, MAX_CASES);
    const memoKey = want.join(",");
    if (listMemo.items && listMemo.key === memoKey && Date.now() - listMemo.at < LIST_TTL_MS) return json(200, { ok: true, items: listMemo.items });
    const items = {};
    await Promise.all(want.map(async (name) => {
      const v = await env.DEMO_URLS.get(name, "json");
      if (v?.url) items[name] = v;
    }));
    listMemo = { at: Date.now(), items, key: memoKey };
    return json(200, { ok: true, items });
  } catch (e) {
    return json(500, { ok: false, error: "処理中にエラーが起きました：" + e.message });
  }
}

export async function onRequestPost({ request, env }) {
  try {
    if (!env.DEMO_URLS) return json(503, { ok: false, error: "保存場所（KV：DEMO_URLS）が紐付けられていません" });
    const TOKEN = String(env.INTEGRATION_TOKEN || "").trim();
    if (!TOKEN) return json(503, { ok: false, error: "連携の設定がまだです（Cloudflareの環境変数 INTEGRATION_TOKEN が必要）" });
    let body;
    try { body = await request.json(); } catch { return json(400, { ok: false, error: "JSONの形式が正しくありません" }); }
    if (!sameText(String(body.token || "").trim(), TOKEN)) return json(401, { ok: false, error: "合言葉（token）が違います" });

    const caseNo = String(body.caseNo || "").trim().toUpperCase();
    const url = String(body.url || "").trim();
    if (!/^[A-Z]{1,3}\d{3}$|^DC-?\d+$/.test(caseNo)) return json(400, { ok: false, error: "案件番号の形式が正しくありません（例：A012）" });
    resetListMemo();
    if (body.delete === true) { await env.DEMO_URLS.delete(caseNo); await env.DEMO_URLS.delete("sent:" + caseNo); await dropId(env.DEMO_URLS, "queue", "queue:", caseNo); return json(200, { ok: true, caseNo, deleted: true }); }
    if (!/^https:\/\/[^\s"'<>]+$/.test(url)) return json(400, { ok: false, error: "URLは https:// から始めてください" });

    const mapsUrl = /^https:\/\/[^\s"'<>]+$/.test(String(body.mapsUrl || "")) ? String(body.mapsUrl) : undefined;
    await env.DEMO_URLS.put(caseNo, JSON.stringify({ url, mapsUrl, at: new Date().toISOString() }));
    await env.DEMO_URLS.delete("queue:" + caseNo); // 依頼の待ち行列から外す
    await dropId(env.DEMO_URLS, "queue", "queue:", caseNo);
    await env.DEMO_URLS.delete("sent:" + caseNo);  // 送信済み印も不要になる（掃除）
    return json(200, { ok: true, caseNo, url, message: `案件 ${caseNo} にデモサイトURLを登録しました` });
  } catch (e) {
    return json(500, { ok: false, error: "処理中にエラーが起きました：" + e.message });
  }
}
