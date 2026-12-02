// 日本の住所 → 座標（予定の地図のピン用）。無料のものだけ使う（Google は呼ばない）
//  1) 国土地理院の住所検索（番地・街区まで分かることが多い。登録不要・無料）
//  2) 見つからない・市までしか分からないとき：OpenStreetMap（Nominatim）で、住所 → 丁目まで → 町名まで の順に探す
// 結果の細かさ（level）：addr＝番地・街区まで / town＝町名・丁目まで / city＝市区町村まで（ピンを立てるには粗すぎる）
import { geocodeOsm } from "./nominatim.js";

const GSI = "https://msearch.gsi.go.jp/address-search/AddressSearch";
const RANK = { city: 1, town: 2, addr: 3 };
export const levelRank = (l) => RANK[l] || 0;

const KANJI_NUM = { 〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
// 「二十一」「十」→ 21・10（丁目の数字用。百以上は使わない）
function kanjiToNum(s) {
  if (!/^[〇一二三四五六七八九十]+$/.test(s)) return null;
  if (!s.includes("十")) return Number([...s].map((c) => KANJI_NUM[c]).join(""));
  const [a, b] = s.split("十");
  return (a ? KANJI_NUM[a] : 1) * 10 + (b ? KANJI_NUM[b] : 0);
}
const NUM_KANJI = (n) => {
  const d = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
  if (n < 10) return d[n];
  return (n >= 20 ? d[Math.floor(n / 10)] : "") + "十" + d[n % 10];
};

/** 住所の表記をそろえる：全角→半角、郵便番号・「日本、」・空白を除く、数字の間の長音やダッシュ→「-」、建物名を除く */
export function normAddr(s) {
  let a = String(s || "").normalize("NFKC")
    .replace(/^\s*日本[、,]?\s*/, "")
    .replace(/〒?\s*\d{3}\s*-\s*\d{4}\s*/, "")
    .replace(/\s+/g, " ").trim();
  a = a.replace(/(\d)\s*[‐‑‒–—―−ーｰ-]\s*(?=\d)/g, "$1-");
  // 最初の数字のかたまり（番地・号まで）の後ろは、建物名・階なので除く
  const m = /^(.*?\d(?:\d|丁目|番地|番|号|条|線|地割|東|西|南|北|-)*)/.exec(a);
  if (m) a = m[1].replace(/-$/, "");
  return a.replace(/\s+/g, "");
}

/** 都道府県＋市区町村（政令市の区・郡の町村も含む）。見つからなければ "" */
export function muniOf(s) {
  const a = String(s || "").replace(/\s+/g, "");
  // いちばん早く出てくる「郡◯町村・市（区）・区・町・村」で区切る（「新宿区市谷」を「新宿区市」にしない）
  const m = /^(東京都|北海道|京都府|大阪府|[^都道府県\d]{2,3}県)?([^\d]+?(?:郡[^\d]+?[町村]|市(?:[^\d]+?区)?|区|町|村))/.exec(a);
  return m ? (m[2] || "") : "";
}

/** 地理院の結果の名前から、どこまで細かいか */
export function gsiLevel(title) {
  const t = String(title || "").replace(/\s+/g, "");
  if (/\d/.test(t)) return "addr";
  const mu = muniOf(t);
  if (!mu) return "town";
  const rest = t.slice(t.indexOf(mu) + mu.length);
  return rest ? "town" : "city";
}

/** Nominatim の結果の種類から、どこまで細かいか */
export function osmLevel(kind) {
  const k = String(kind || "");
  if (/^(house|house_number|building|amenity|shop|office|tourism|leisure|craft|healthcare|place|plot)$/.test(k)) return "addr";
  if (/^(quarter|neighbourhood|suburb|city_block|hamlet|isolated_dwelling|locality|square|road|residential|industrial|commercial|retail|allotments|farm)$/.test(k)) return "town";
  return "city"; // city・town（町）・village・municipality・county・state など
}

/** 名前（地名の並び）に、探した住所の市区町村が入っているか（政令市は「市」と「区」を別々に見る） */
export function sameMuni(label, q) {
  const mu = muniOf(q);
  if (!mu) return true;
  const parts = mu.match(/[^\d]+?(?:郡|市|区|町|村)/g) || [mu];
  const l = String(label || "").replace(/\s+/g, "");
  return parts.every((p) => l.includes(p));
}

/** Nominatim で探す順：住所そのまま → 「◯丁目」まで（漢数字も）→ 町名まで */
export function osmTries(addr) {
  const a = normAddr(addr);
  if (!a) return [];
  const out = [a];
  const m = /^(.*?[^\d-])(\d{1,2})(?:丁目|-|番|$)/.exec(a);
  if (m) out.push(`${m[1]}${NUM_KANJI(Number(m[2]))}丁目`, `${m[1]}${m[2]}丁目`);
  const town = a.replace(/\d.*$/, "");
  if (town.length > muniOf(a).length) out.push(town);
  return [...new Set(out)].slice(0, 3);
}

const PREF = /^(東京都|北海道|京都府|大阪府|[^都道府県\d]{2,3}県)/;
/** 住所に都道府県・市区町村が無いとき、エリア（県・市・区）から補う */
export function withArea(addr, area) {
  const a = normAddr(addr), ar = String(area || "").normalize("NFKC").replace(/\s+/g, "");
  if (!a) return "";
  if (!ar || PREF.test(a) || a.startsWith(ar)) return a;
  const mu = muniOf(a);
  if (!mu) return ar + a; // 町名から書いてある住所
  const i = ar.indexOf(mu);
  return i > 0 ? ar.slice(0, i) + a : PREF.test(ar) && !muniOf(ar.replace(PREF, "")) ? ar + a : a; // 県だけ前に付ける
}

async function gsiSearch(q, fetchImpl) {
  const r = await fetchImpl(`${GSI}?q=${encodeURIComponent(q)}`, { headers: { "User-Agent": "dc-report/1.0 (kanryohkk-app)" } });
  if (!r.ok) throw Object.assign(new Error(`GSI ${r.status}`), { status: r.status });
  const j = await r.json();
  return Array.isArray(j) ? j : [];
}

// 地理院の候補から、探した住所と同じ市区町村で、いちばん細かいものを選ぶ
export function pickGsi(list, q) {
  const want = muniOf(q).replace(/^.*?郡/, "");
  let best = null;
  for (const f of list) {
    const c = f?.geometry?.coordinates;
    const title = f?.properties?.title || "";
    if (!Array.isArray(c) || !Number.isFinite(+c[0]) || !Number.isFinite(+c[1])) continue;
    if (!sameMuni(title, q)) continue; // 別の市町村の同じ町名は使わない
    const level = gsiLevel(title);
    const cand = { lat: +c[1], lng: +c[0], level, label: title, src: "gsi" };
    if (!best || levelRank(level) > levelRank(best.level)) best = cand;
    if (level === "addr") break;
  }
  return best;
}

/**
 * 住所 → { lat, lng, level, label, src }（見つからなければ null）
 * opts.fetchImpl：通信（テスト用）、opts.pause：Nominatim を呼ぶ間の待ち（1秒に1回まで）、opts.cached：保存つきで実行する関数
 */
export async function geocodeJpAddress(addr, { area = "", fetchImpl = fetch, pause = (ms) => new Promise((r) => setTimeout(r, ms)), cached = (_k, run) => run() } = {}) {
  const q = withArea(addr, area);
  if (!q) return null;
  let best = null, failed = 0;
  try {
    const list = await cached(`gsi:${q}`, () => gsiSearch(q, fetchImpl));
    best = pickGsi(list || [], q);
  } catch { failed++; /* Nominatim で探す */ }
  if (best && best.level === "addr") return best;
  let first = true;
  for (const t of osmTries(q)) {
    if (best && levelRank(best.level) >= levelRank("town") && t !== q) break; // 町名まで分かっていれば、粗い探し方はしない
    try {
      if (!first) await pause(1100);
      first = false;
      const hit = await cached(`osm:${t}`, () => geocodeOsm(t, fetchImpl));
      if (hit && Number.isFinite(hit.lat) && sameMuni(hit.label, q)) {
        const level = t === q ? osmLevel(hit.kind) : levelRank(osmLevel(hit.kind)) >= 2 ? "town" : "city";
        const cand = { lat: hit.lat, lng: hit.lng, level, label: hit.label || t, src: "osm" };
        if (!best || levelRank(level) > levelRank(best.level)) best = cand;
        if (levelRank(best.level) >= levelRank("town")) break;
      }
    } catch { failed++; /* 次の探し方へ */ }
  }
  // 通信の失敗で見つからなかったときは、見つからなかったことにしない（保存させない）
  if (!best && failed) throw new Error("住所の検索に失敗しました");
  return best;
}
