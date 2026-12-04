// Googleマップの店ページ（リンクの展開先）が持つ情報を、Google の API を使わずに読む（店名・住所・座標・カテゴリ・営業時間）。
// リンクを展開した URL の「q=（住所＋店名）」と「ftid=（店のID）」で地図検索のデータを引き、ftid が同じ場所を選ぶ。
// 読めない（Googleに断られた・形式が変わった・店が特定できない）ときは null を返し、呼び出し側は従来の読み取りに戻る。
import { parsePlaces } from "./google-site.js";
import { industryOfLookup } from "./maps-lookup.js";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const DAY_JP = ["月", "火", "水", "木", "金", "土", "日"];

// 展開後のURLから、検索に使う文字（q）と店のID（ftid）を取り出す
export function placeRef(url) {
  let u; try { u = new URL(url); } catch { return null; }
  const q = (u.searchParams.get("q") || "").replace(/\s+/g, " ").trim();
  const ftid = u.searchParams.get("ftid") || "";
  if (!q || /^-?\d+\.\d+\s*,\s*-?\d+\.\d+$/.test(q)) return null;
  return { q, ftid };
}

export function mapQueryUrl(q) {
  return "https://www.google.com/search?tbm=map&authuser=0&hl=ja&gl=jp&tch=1&ech=1&q=" + encodeURIComponent(q);
}

// Googleの曜日ごとの営業時間 → { mon: "10:30-20:00", …, 月曜が定休なら null }。読めない曜日は "時間不明"
export function parseHours(list) {
  if (!Array.isArray(list)) return null;
  const out = Object.fromEntries(DAYS.map((d) => [d, "時間不明"]));
  let n = 0;
  for (const e of list) {
    if (!Array.isArray(e) || !Number.isInteger(e[1]) || e[1] < 1 || e[1] > 7) continue;
    const ranges = Array.isArray(e[3]) ? e[3] : [];
    const day = DAYS[e[1] - 1];
    if (ranges.length === 1 && Array.isArray(ranges[0]) && /^定休日$/.test(String(ranges[0][0] || ""))) { out[day] = null; n++; continue; }
    const parts = [];
    for (const r of ranges) {
      const s = r && r[1] && r[1][0], f = r && r[1] && r[1][1];
      const t = (a) => `${String(a[0]).padStart(2, "0")}:${String(a[1] || 0).padStart(2, "0")}`;
      if (Array.isArray(s) && Array.isArray(f)) parts.push(`${t(s)}-${t(f)}`);
      else if (r && /24\s*時間/.test(String(r[0]))) parts.push("00:00-24:00");
      else if (r && r[0]) parts.push(String(r[0]).replace(/～/g, "-"));
    }
    if (parts.length) { out[day] = parts.join(","); n++; }
  }
  return n ? out : null;
}
export const hoursToText = (h) => DAYS.map((d, i) => `${DAY_JP[i]}：${h[d] || "定休日"}`).join("\n");

// 店の場所をひとつ選ぶ：ftid が同じ場所（なければ、名前と座標が合う場所は使わず null）
export function pickByFtid(places, ftid) {
  if (!ftid) return null;
  return (places || []).find((p) => p.id === ftid) || null;
}

// 地図の検索データの場所から、使う項目を整える
export function shapePlace(p) {
  const name = String(p.name || "");
  const primary = name.split("/")[0].trim() || name;
  const alt = name.includes("/") ? name.split("/").slice(1).join("/").trim() : "";
  const address = String(p.address || "").replace(/^〒?\s*\d{3}-?\d{4}\s*/, "").normalize("NFKC").replace(/(?<=\d)[−―‐ー](?=\d)/g, "-").replace(/\s+/g, " ").trim();
  let industry = null;
  for (const c of p.categories || []) {
    const r = industryOfLookup({ industry: c, name: primary }, primary);
    if (r.category !== "その他") { industry = { category: r.category, detail: c }; break; }
  }
  if (!industry && (p.categories || []).length) industry = { category: "その他", detail: p.categories[0] };
  const hours = parseHours(p.hoursList);
  return { name: primary, alt, address, lat: p.lat, lng: p.lng, industry, categories: p.categories || [], hours, hoursText: hours ? hoursToText(hours) : "", phone: p.phone || "", website: p.website || "" };
}

export async function lookupGooglePlace(url, fetchImpl = fetch) {
  const ref = placeRef(url);
  if (!ref) return null;
  let text;
  try {
    const r = await fetchImpl(mapQueryUrl(ref.q), { headers: { "User-Agent": UA, "Accept-Language": "ja" } });
    if (!r.ok) return { error: `http ${r.status}` };
    text = await r.text();
  } catch { return { error: "通信できず" }; }
  const places = parsePlaces(text);
  if (!places) return { error: "読めない応答" };
  const p = pickByFtid(places, ref.ftid);
  if (!p) return { error: "同じ店が見つからない" };
  return { place: shapePlace(p) };
}
