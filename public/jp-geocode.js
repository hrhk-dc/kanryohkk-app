// 日本の住所 → 座標（予定の地図のピン用）。無料のものだけ使う（Google は呼ばない）
//  1) 国土地理院の住所検索（番地・街区まで分かることが多い。登録不要・無料）
//  2) 見つからない・市までしか分からないとき：OpenStreetMap（Nominatim）で、住所 → 丁目まで → 町名まで の順に探す
// 結果の細かさ（level）：addr＝番地・街区まで / town＝町名・丁目まで / city＝市区町村まで（ピンを立てるには粗すぎる）

const GSI = "https://msearch.gsi.go.jp/address-search/AddressSearch";
const RANK = { city: 1, town: 2, addr: 3 };
export const levelRank = (l) => RANK[l] || 0;

const KANJI_NUM = { 〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
// 漢数字 → 数（「二十一」→21、「百二」→102、「一〇五」→105）。読めなければ null
export function kanjiToNum(s) {
  const t = String(s || "");
  if (!/^[〇一二三四五六七八九十百千]+$/.test(t)) return null;
  if (!/[十百千]/.test(t)) return Number([...t].map((c) => KANJI_NUM[c]).join(""));
  let n = 0, cur = 0;
  for (const c of t) {
    if (c in KANJI_NUM) cur = KANJI_NUM[c];
    else { n += (cur || 1) * ({ 十: 10, 百: 100, 千: 1000 }[c]); cur = 0; }
  }
  return n + cur;
}
export const numKanji = (n) => {
  const d = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
  if (n < 10) return d[n] || "〇";
  if (n < 100) return (n >= 20 ? d[Math.floor(n / 10)] : "") + "十" + d[n % 10];
  return String(n).split("").map((c) => d[+c] || "〇").join("");
};

const DASH = "‐‑‒–—―−ーｰ\\-－";
const PREF_RE = "(?:東京都|北海道|京都府|大阪府|[^都道府県\\d\\s]{2,3}県)";

/**
 * 住所の表記をそろえる（地図で番地まで当てるため）
 *  全角→半角 ／ 「住所：」「日本、」・郵便番号（〒・郵便番号・ハイフンなし・いろいろなダッシュ）を除く ／
 *  漢数字の丁目・番地・号 → 数字 ／ 「21番地の1」「21番1号」「21の1」→「21-1」 ／ 数字の間のダッシュ・長音 →「-」 ／
 *  番地の後ろの建物名・階・部屋番号を除く（「2-21-1-301」は「2-21-1」）
 */
export function normAddr(s) {
  let a = String(s || "").normalize("NFKC").replace(/\s+/g, " ").trim();
  a = a.replace(/^(?:住所|所在地)\s*[:：]?\s*/, "").replace(/^日本[、,]?\s*/, "");
  a = a.replace(new RegExp(`(?:〒|郵便番号)\\s*\\d{3}\\s*[${DASH}]?\\s*\\d{4}\\s*`, "g"), "");
  a = a.replace(new RegExp(`^\\d{3}\\s*[${DASH}]?\\s*\\d{4}\\s+`), "");
  a = a.replace(new RegExp(`\\d{3}[${DASH}]\\d{4}\\s*(?=${PREF_RE})`), "");
  a = a.replace(/^日本[、,]?\s*/, "").trim();
  // 漢数字の丁目・番地・号・条・地割 → 数字（「二丁目」→「2丁目」）
  a = a.replace(/([〇一二三四五六七八九十百千]+)(?=丁目|番地|番|号|地割|条|線)/g, (m, k) => { const n = kanjiToNum(k); return n == null ? m : String(n); });
  a = a.replace(new RegExp(`(\\d)\\s*[${DASH}]\\s*(?=\\d)`, "g"), "$1-");
  a = a.replace(/(\d)\s*番地\s*の\s*(?=\d)/g, "$1-").replace(/(\d)\s*番地\s*(?=\d)/g, "$1-")
    .replace(/(\d)\s*番\s*(?=\d)/g, "$1-").replace(/(\d)\s*の\s*(?=\d)/g, "$1-")
    .replace(/(\d)\s*丁目\s*[${DASH}]?\s*(?=\d)/g, "$1丁目");
  a = a.replace(/(\d)\s*(?:番地|番|号)/g, "$1");
  // 最初の数字のかたまり（丁目・番地・号まで）の後ろは、建物名・階なので除く
  const m = /^(.*?\d(?:\d|丁目|条|線|地割|東|西|南|北|-)*)/.exec(a);
  if (m) a = m[1].replace(/-+$/, "");
  a = a.replace(/\s+/g, "");
  // 「2-21-1-301」の4つ目（部屋番号）は除く
  const m2 = /^(.*?[^\d-])(\d+(?:-\d+)*)$/.exec(a);
  if (m2) { const parts = m2[2].split("-"); if (parts.length > 3 && !/丁目/.test(m2[1].slice(-2))) a = m2[1] + parts.slice(0, 3).join("-"); }
  return a;
}

/**
 * 住所を「町名まで」と「丁目・番地・号」に分ける
 *  head：数字より前（県・市・町名）、chome：丁目（分かるときだけ）、nums：丁目の後ろ（または丁目か分からない数字）、sure：丁目が書いてあったか
 */
export function parseAddr(norm) {
  const a = String(norm || "");
  let m = /^(.*?[^\d-])(\d+)丁目(\d+)?(?:-(\d+))?/.exec(a);
  if (m) return { head: m[1], chome: +m[2], nums: [m[3], m[4]].filter(Boolean).map(Number), sure: true };
  m = /^(.*?[^\d-])(\d+)(?:-(\d+))?(?:-(\d+))?$/.exec(a);
  if (!m || /[条線割東西南北]$/.test(m[1])) return { head: a.replace(/\d.*$/, ""), chome: null, nums: [], sure: false, raw: true };
  const n = [m[2], m[3], m[4]].filter(Boolean).map(Number);
  if (n.length === 3) return { head: m[1], chome: n[0], nums: n.slice(1), sure: false }; // 「2-21-1」は 2丁目21番1号
  return { head: m[1], chome: null, nums: n, sure: false }; // 「4-1」「10」は丁目か番地か分からない
}

// 町名の比べ方：大字・字を除き、ヶ・が を ケ にそろえる
const townKey = (s) => String(s || "").normalize("NFKC").replace(/\s+/g, "").replace(/大字|字/g, "").replace(/[ヶヵがケ]/g, "ケ");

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

/** 国土地理院に聞く住所の書き方（そのまま → 漢数字の丁目つき → 番地の書き方を変えたもの。3つまで） */
export function gsiQueries(q) {
  const a = normAddr(q);
  if (!a) return [];
  const p = parseAddr(a), out = [a];
  if (!p.raw) {
    const h = p.head, [x, y] = p.nums;
    if (p.chome != null) {
      out.push(`${h}${numKanji(p.chome)}丁目${x != null ? x : ""}${y != null ? `-${y}` : ""}`);
      if (x != null) out.push(`${h}${numKanji(p.chome)}丁目${x}番${y != null ? `${y}号` : ""}`);
    } else if (x != null) {
      // 丁目か番地か分からない：「4-1」は「四丁目1」と「4番地1」の両方を試す
      if (x < 30) out.push(`${h}${numKanji(x)}丁目${y != null ? y : ""}`); // 30丁目より大きい数は番地
      out.push(`${h}${x}番地${y != null ? y : ""}`);
    }
    if (/大字|字/.test(h)) out.push(a.replace(/大字|字/g, ""));
  }
  return [...new Set(out)].slice(0, 3);
}

/** Nominatim で探す順：住所そのまま → 「◯丁目」まで（漢数字）→ 町名まで */
export function osmTries(addr) {
  const a = normAddr(addr);
  if (!a) return [];
  const p = parseAddr(a), out = [a];
  const ch = p.chome != null ? p.chome : !p.raw && p.nums.length ? p.nums[0] : null;
  if (ch != null && ch < 30) out.push(`${p.head}${numKanji(ch)}丁目`);
  if (p.head.length > muniOf(a).length) out.push(p.head);
  return [...new Set(out)].slice(0, 3);
}

const PREF = /^(東京都|北海道|京都府|大阪府|[^都道府県\d]{2,3}県)/;
/** 住所に都道府県・市区町村が無いとき、エリア（県・市・区）から補う */
export function withArea(addr, area) {
  const a = normAddr(addr), ar = String(area || "").normalize("NFKC").replace(/\s+/g, "");
  if (!a) return "";
  if (!ar || PREF.test(a) || a.startsWith(ar)) return a;
  const arPref = (PREF.exec(ar) || [""])[0], arMu = muniOf(ar);
  if (arMu && a.startsWith(arMu)) return arPref + a; // 「戸田市上戸田…」に県だけ付ける
  const mu = muniOf(a);
  const realMu = mu && (/[市区]$/.test(mu) || /郡/.test(mu)); // 「錦町」のような町名は市町村と見なさない
  if (realMu) return arPref + a; // 別の市が書いてあれば、県だけ補う
  return ar + a; // 町名から書いてある住所
}

// headers：サーバーからは名乗る（User-Agent）。ブラウザからは付けない（付けると事前確認の通信になり、断られる）
export async function gsiSearch(q, fetchImpl = fetch, headers = null) {
  const r = await fetchImpl(`${GSI}?q=${encodeURIComponent(q)}`, headers ? { headers } : undefined);
  if (!r.ok) throw Object.assign(new Error(`GSI ${r.status}`), { status: r.status });
  const j = await r.json();
  return Array.isArray(j) ? j : [];
}

/**
 * 地理院の候補の名前（例「埼玉県戸田市上戸田二丁目21」）を、探した住所と照らして細かさを決める。合わなければ null
 *  市区町村・町名が同じこと、丁目が書いてあれば同じこと、番地が書いてあれば同じこと
 */
export function matchGsi(title, q) {
  const t = String(title || "").normalize("NFKC").replace(/\s+/g, "");
  if (!t || !sameMuni(t, q)) return null;
  const a = normAddr(q), p = parseAddr(a);
  const mu = muniOf(a), town = townKey(p.head.slice(p.head.indexOf(mu) + mu.length));
  const muT = muniOf(t);
  const restT = muT ? t.slice(t.indexOf(muT) + muT.length) : t;
  if (!restT) return "city";
  if (town && !townKey(t).includes(town)) return null; // 別の町
  const cm = /([〇一二三四五六七八九十百]+|\d+)丁目/.exec(restT);
  const tChome = cm ? (/\d/.test(cm[1]) ? +cm[1] : kanjiToNum(cm[1])) : null;
  const tNum = (/(?:丁目)?(\d+)\D*$/.exec(restT.replace(/^.*丁目/, "丁目")) || [])[1];
  const ban = tNum != null && (cm ? /丁目\d/.test(restT) : /\d/.test(restT)) ? +tNum : null;
  if (p.raw) return ban != null ? "addr" : "town";
  // 丁目が分かっているとき
  if (p.chome != null) {
    if (tChome != null && tChome !== p.chome) return null;
    if (ban != null) return p.nums[0] === ban ? "addr" : null;
    return "town";
  }
  // 丁目か番地か分からないとき（「4-1」「10」）
  const [x, y] = p.nums;
  if (tChome != null) {
    if (tChome !== x) return null;
    if (ban != null) return y === ban ? "addr" : null;
    return "town";
  }
  if (ban != null) return x === ban ? "addr" : null;
  return "town";
}

// 地理院の候補から、探した住所と合うもので、いちばん細かいものを選ぶ
export function pickGsi(list, q) {
  let best = null;
  for (const f of list) {
    const c = f?.geometry?.coordinates;
    const title = f?.properties?.title || "";
    if (!Array.isArray(c) || !Number.isFinite(+c[0]) || !Number.isFinite(+c[1])) continue;
    const level = matchGsi(title, q);
    if (!level) continue;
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
export async function geocodeJpAddress(addr, { area = "", fetchImpl = fetch, pause = (ms) => new Promise((r) => setTimeout(r, ms)), cached = (_k, run) => run(), osm = null, gsiHeaders = null } = {}) {
  const q = withArea(addr, area);
  if (!q) return null;
  let best = null, failed = 0;
  for (const g of gsiQueries(q)) {
    try {
      const list = await cached(`gsi:${g}`, () => gsiSearch(g, fetchImpl, gsiHeaders));
      const c = pickGsi(list || [], q);
      if (c && (!best || levelRank(c.level) > levelRank(best.level))) best = c;
      if (best && best.level === "addr") break;
    } catch { failed++; /* 次の書き方・Nominatim で探す */ }
  }
  if (best && best.level === "addr") return best;
  let first = true;
  for (const t of osm ? osmTries(q) : []) {
    if (best && levelRank(best.level) >= levelRank("town") && t !== q) break; // 町名まで分かっていれば、粗い探し方はしない
    try {
      if (!first) await pause(1100);
      first = false;
      const hit = await cached(`osm:${t}`, () => osm(t, fetchImpl));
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
