// お店の公式サイトから営業時間を読む（無料。Google の API は使わない）
//  - OpenStreetMap に営業時間が無い店でも、OSM にお店のサイト（website）があれば、そのページを1回だけ開いて読む
//  - 1) ページに埋め込まれた構造化データ（JSON-LD の openingHoursSpecification / openingHours）を、曜日ごとの形にする
//  - 2) 無ければ、本文の「営業時間」の後ろの文字（時刻が入っているものだけ）と「定休日」を、そのまま入れる
//  - SNS・口コミサイト・Google などは開かない（中身が読めない／読んではいけない）
import { parseOpeningHours, hoursText } from "./osm.js";

const SKIP_HOST = /(^|\.)(instagram\.com|facebook\.com|fb\.com|twitter\.com|x\.com|tiktok\.com|youtube\.com|line\.me|lin\.ee|google\.[a-z.]+|goo\.gl|tabelog\.com|retty\.me|gnavi\.co\.jp|hotpepper\.jp|beauty\.hotpepper\.jp|ekiten\.jp|yelp\.[a-z.]+|tripadvisor\.[a-z.]+)$/i;
const MAX_BYTES = 600000;

// 開いてよいお店のサイトか（http/https で、SNS・口コミサイトでない）
export function siteUrlForHours(website) {
  let u;
  try { u = new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`); } catch { return ""; }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes(".") || SKIP_HOST.test(u.hostname)) return "";
  return u.href;
}

const DOW = { monday: "Mo", tuesday: "Tu", wednesday: "We", thursday: "Th", friday: "Fr", saturday: "Sa", sunday: "Su" };
const hhmm = (t) => { const m = String(t || "").match(/(\d{1,2}):(\d{2})/); return m ? `${m[1].padStart(2, "0")}:${m[2]}` : ""; };

// JSON-LD の中から、営業時間の決まりを OSM の書き方（「Mo-Fr 11:00-22:00; Sa 10:00-20:00」）に集める
function rulesOfLd(node, out) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) { node.forEach((n) => rulesOfLd(n, out)); return; }
  const spec = node.openingHoursSpecification;
  for (const s of [].concat(spec || [])) {
    if (!s || typeof s !== "object") continue;
    const opens = hhmm(s.opens), closes = hhmm(s.closes);
    const days = [].concat(s.dayOfWeek || []).map((d) => DOW[String(d).replace(/^.*[/#]/, "").toLowerCase()]).filter(Boolean);
    if (!days.length || !opens || !closes) continue;
    out.push(`${days.join(",")} ${opens}-${closes}`);
  }
  for (const h of [].concat(node.openingHours || [])) if (typeof h === "string" && h.trim()) out.push(h.trim());
  for (const v of Object.values(node)) if (v && typeof v === "object") rulesOfLd(v, out);
}

// 同じ曜日に時間が2つ（昼・夜）あるときは、1つの決まりにまとめる（「Mo 11:00-14:00」「Mo 17:00-22:00」→「Mo 11:00-14:00,17:00-22:00」）
function mergeRules(rules) {
  const byDays = new Map();
  for (const r of rules) {
    const m = r.match(/^(\S+)\s+(\d{1,2}:\d{2}-\d{1,2}:\d{2})$/);
    if (!m) return rules.join("; ");
    byDays.set(m[1], [...(byDays.get(m[1]) || []), m[2]]);
  }
  return [...byDays].map(([d, t]) => `${d} ${[...new Set(t)].join(",")}`).join("; ");
}

export function hoursFromJsonLd(html) {
  const rules = [];
  for (const m of String(html).matchAll(/<script[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { rulesOfLd(JSON.parse(m[1].trim()), rules); } catch { /* 壊れたデータは飛ばす */ }
  }
  if (!rules.length) return "";
  const h = parseOpeningHours(mergeRules(rules));
  if (!h || Object.values(h).every((v) => v === "時間不明")) return "";
  return hoursText(h);
}

// 本文の文字だけにする（スクリプト・スタイルを除き、タグを空白に）
function plainText(html) {
  return String(html)
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#0*58;|&colon;/g, ":").replace(/&#0*12316;/g, "〜")
    .replace(/[ \t\r\n　]+/g, " ");
}

const TIME = /\d{1,2}\s*[:：時]\s*\d{0,2}/;
const STOP = /(定休日|休業日|お休み|TEL|Tel|tel|電話|住所|所在地|アクセス|〒|駐車場|席数|予算|カード|お問い?合わせ|ご予約|MAP|Map|地図)/;

// 本文の「営業時間」の後ろ（時刻が入っているもの）と「定休日」を拾う。見つからなければ空
export function hoursFromPageText(html) {
  const text = plainText(html);
  let hours = "";
  for (const m of text.matchAll(/(?:営業時間|営業日時|OPEN(?:ING)?\s*HOURS?|Business\s*hours)\s*[：:／/｜|]?\s*(.{4,90})/gi)) {
    let s = m[1];
    const stop = s.search(STOP);
    if (stop >= 0) s = s.slice(0, stop);
    s = s.replace(/[\s。、,／/｜|]+$/, "").trim();
    if (TIME.test(s) && s.length >= 4) { hours = s; break; }
  }
  if (!hours) return "";
  const off = text.match(/(?:定休日|休業日)\s*[：:]?\s*(.{1,30}?)(?=\s|TEL|電話|住所|〒|$)/);
  const offText = off ? off[1].replace(/[。、,]+$/, "").trim() : "";
  return offText && !TIME.test(offText) ? `${hours}\n定休日：${offText}` : hours;
}

// お店のサイトを開いて営業時間を読む。読めなければ空の文字
export async function hoursFromWebsite(website, fetchImpl = fetch) {
  const url = siteUrlForHours(website);
  if (!url) return { hours: "", source: "" };
  const res = await fetchImpl(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; DC-report/1.0)", "Accept-Language": "ja,en;q=0.8", Accept: "text/html" }, redirect: "follow" });
  if (!res.ok) return { hours: "", source: "" };
  const type = (res.headers && res.headers.get && res.headers.get("content-type")) || "text/html";
  if (!/html/i.test(type)) return { hours: "", source: "" };
  const html = (await res.text()).slice(0, MAX_BYTES);
  const ld = hoursFromJsonLd(html);
  if (ld) return { hours: ld, source: "お店のサイトから" };
  const t = hoursFromPageText(html);
  return t ? { hours: t, source: "お店のサイトの文字から（目安）" } : { hours: "", source: "" };
}
