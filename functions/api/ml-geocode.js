// 住所・町名 → 座標（Cloudflare Pages Functions：POST /api/ml-geocode）
// データは OpenStreetMap（Nominatim）。Google は呼ばない。
// ログイン不要。1つのIPからの連続した大量リクエストは回数制限で止める（1分に30回まで）。
// 同じ住所・同じ場所は、その日（JST）のあいだ使い回す（Nominatim を呼び直さない）。
import { geocodeOsm, reverseLabelOsm } from "../../lib/nominatim.js";
import { hitLimit, clientIp, tooMany } from "../../lib/rate-limit.js";
import { cachedSearch } from "../../lib/search-cache.js";
import { geocodeJpAddress, withArea, osmLevel } from "../../lib/jp-geocode.js";

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

const NOT_FOUND = new Error("not found");

// 同じ条件の保存の鍵（住所・座標ごと）
const keyOf = (kind, parts) => `https://cache.local/nominatim/v1?kind=${kind}&k=${encodeURIComponent(JSON.stringify(parts))}`;

export async function onRequestPost({ request }) {
  const lim = hitLimit(`geocode:${clientIp(request)}`, 30, 60_000);
  if (!lim.ok) return tooMany(lim.retryAfter);

  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "住所が正しくありません" }, 400); }

  const cache = typeof caches !== "undefined" ? caches.default : null;

  // 座標 → 付近の地名（現在地の表示に使う）
  if (body?.reverse) {
    const lat = Number(body.reverse.lat), lng = Number(body.reverse.lng);
    if (!(lat >= 20 && lat <= 46 && lng >= 122 && lng <= 154)) return json({ ok: false, error: "現在地が正しくありません" }, 400);
    try {
      const { data: label } = await cachedSearch({ cache, key: keyOf("reverse", [lat.toFixed(4), lng.toFixed(4)]), run: () => reverseLabelOsm(lat, lng) });
      if (!label) return json({ ok: false, error: "付近の地名が見つかりませんでした" }, 404);
      return json({ ok: true, label });
    } catch (e) {
      return json({ ok: false, error: "付近の地名を取得できませんでした。時間をおいてもう一度お試しください" }, 502);
    }
  }

  // 予定の地図のピン：登録された住所 → 座標と細かさ（level：addr＝番地まで / town＝町名まで / city＝市まで）
  //  国土地理院の住所検索 → 見つからなければ OpenStreetMap（Nominatim）で丁目・町名まで。どちらも無料
  if (body?.addr) {
    const addr = String(body.addr).slice(0, 200), area = String(body.area || "").slice(0, 60);
    const q = withArea(addr, area);
    if (!q) return json({ ok: false, error: "住所が正しくありません" }, 400);
    let lastMiss = false;
    const cached = async (k, run) => {
      const hits = [];
      const r = await cachedSearch({ cache, key: keyOf("jp2", [k]), run }, hits);
      lastMiss = hits[0] === "MISS" && k.startsWith("osm:");
      return r.data;
    };
    const pause = (ms) => (lastMiss ? new Promise((res) => setTimeout(res, ms)) : Promise.resolve());
    try {
      // 見つかったときだけ、その日のあいだ覚える（見つからなかったことは覚えない。直したらすぐ探し直せるように）
      const { data: hit } = await cachedSearch({ cache, key: keyOf("addr-v3", [q]), run: async () => {
        const h = await geocodeJpAddress(q, { cached, pause });
        if (!h) throw NOT_FOUND;
        return h;
      } });
      return json({ ok: true, lat: hit.lat, lng: hit.lng, level: hit.level, label: hit.label, src: hit.src });
    } catch (e) {
      if (e === NOT_FOUND) return json({ ok: false, level: "", error: "住所から場所が見つかりませんでした" }, 404);
      return json({ ok: false, error: "場所の検索に失敗しました。時間をおいてもう一度お試しください" }, 502);
    }
  }

  const q = String(body?.q || "").trim().slice(0, 200);
  if (!q) return json({ ok: false, error: "住所か町名を入力してください" }, 400);

  try {
    const { data: hit } = await cachedSearch({ cache, key: keyOf("search", [q]), run: () => geocodeOsm(q) });
    if (!hit) return json({ ok: false, error: "場所が見つかりませんでした" }, 404);
    return json({ ok: true, ...hit, level: osmLevel(hit.kind) });
  } catch (e) {
    return json({ ok: false, error: "場所の検索に失敗しました。時間をおいてもう一度お試しください" }, 502);
  }
}
