// 資料ビューア用：GoogleドライブのPDFをこのアプリ経由で返す
// （ドライブのダウンロードURLはブラウザから直接fetchできないため）
// ドライブが一時的に確認ページ等を返して取れない時は、直前にうまく取れた写し（エッジのキャッシュ）を返す。
const ALLOWED = new Set([
  "1t79Ys1FuXe_qRZyz93PMsK_pU79M5yPD", // オプション単価表
  "1xhL2EfgWop6gLELzcML5P1jusFOl-zmb", // パンフレット
]);
const isPdf = (buf) => {
  const h = new Uint8Array(buf.slice(0, 4));
  return h[0] === 0x25 && h[1] === 0x50 && h[2] === 0x44 && h[3] === 0x46;
};
const pdfResponse = (buf, stale) => new Response(buf, {
  headers: {
    "Content-Type": "application/pdf",
    // 同じ画面（同じ配信元）からしか使わないので、CORS は開けない。ブラウザの保存は短めにして、差し替えが早く届くようにする
    "Cache-Control": "public, max-age=600",
    ...(stale ? { "X-Stale": "1" } : {}),
  },
});

async function fetchFromDrive(id, fetchFn) {
  // 一時的な失敗に備え、1回だけやり直す
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetchFn(`https://drive.usercontent.google.com/download?id=${id}&export=download`);
      if (!r.ok) continue;
      const buf = await r.arrayBuffer();
      if (isPdf(buf)) return buf;
    } catch { /* 次の試行へ */ }
  }
  return null;
}

export async function onRequestGet({ request, fetchFn = fetch, cache = typeof caches !== "undefined" ? caches.default : null }) {
  const id = new URL(request.url).searchParams.get("id");
  if (!id || !ALLOWED.has(id)) return new Response("bad id", { status: 400 });
  const key = new Request(`https://drive-pdf.invalid/${id}`);
  const buf = await fetchFromDrive(id, fetchFn);
  if (buf) {
    if (cache) { try { await cache.put(key, new Response(buf.slice(0), { headers: { "Content-Type": "application/pdf", "Cache-Control": "public, max-age=2592000" } })); } catch { /* 保存できなくても返す */ } }
    return pdfResponse(buf, false);
  }
  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) return pdfResponse(await hit.arrayBuffer(), true);
    } catch { /* 写しが読めない */ }
  }
  return new Response("drive error", { status: 502 });
}
