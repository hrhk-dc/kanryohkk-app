// 資料ビューア用：GoogleドライブのPDFをこのアプリ経由で返す
// （ドライブのダウンロードURLはブラウザから直接fetchできないため）
const ALLOWED = new Set([
  "1t79Ys1FuXe_qRZyz93PMsK_pU79M5yPD", // オプション単価表
  "1xhL2EfgWop6gLELzcML5P1jusFOl-zmb", // パンフレット
]);
export async function onRequestGet({ request }) {
  const id = new URL(request.url).searchParams.get("id");
  if (!id || !ALLOWED.has(id)) return new Response("bad id", { status: 400 });
  const r = await fetch(`https://drive.usercontent.google.com/download?id=${id}&export=download`);
  if (!r.ok) return new Response("drive error", { status: 502 });
  const buf = await r.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 4));
  if (!(head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46)) {
    return new Response("not pdf", { status: 502 });
  }
  return new Response(buf, {
    headers: {
      "Content-Type": "application/pdf",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
