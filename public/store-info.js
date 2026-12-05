// 店舗情報の書き戻し：デモ作成中に調べた店舗情報（営業時間・定休日・住所・特徴）を、訪問の項目に反映する規則。
// 画面にも通信にも触らない（テストしやすいように、規則だけをここに置く）。
//
// 項目の印（item.src）：
//   "auto"   自動取得（出典URL item.srcUrl つき）。人が直すと "manual" になる
//   "manual" 手入力（上書きしない）
//   "check"  要確認（元の値は残し、調べた住所を item.suggest に持つ）。人が直すと "manual"
//   印なし   既存の値。住所は番地まであれば手入力として守り（食い違えば「要確認」）、番地まで無い大まかな住所は置き換える
// item.prev：置き換える前の住所の控え [{ value, src, srcUrl }]（消さずに残す）
// item.pin：書き戻した住所から求めたピンの位置 { lat, lng }（住所が自動取得のあいだだけ有効）

export const STORE_FIELDS = ["hours", "regularHoliday", "address", "features"];
export const STORE_META = {
  hours: { label: "営業時間", type: "textarea" },
  regularHoliday: { label: "定休日", type: "text" },
  address: { label: "住所", type: "text" },
  features: { label: "特徴", type: "textarea" },
};
const MAX_LEN = 600;

/** 受け口に届いた中身を整える。電話番号など決めた項目以外は捨てる。確かな項目だけ残す */
export function sanitizePayload(body = {}) {
  const raw = body && typeof body.fields === "object" && body.fields ? body.fields : {};
  const fields = {};
  for (const k of STORE_FIELDS) {
    const v = typeof raw[k] === "string" ? raw[k].replace(/\r\n?/g, "\n").trim().slice(0, MAX_LEN) : "";
    if (v) fields[k] = v;
  }
  const addressVerified = body.addressVerified === true;
  if (!addressVerified) delete fields.address; // 確認済みでない住所は扱わない
  const src = String(body.sourceUrl || "").trim();
  return { fields, addressVerified, sourceUrl: /^https:\/\/[^\s"'<>]+$/.test(src) ? src : "" };
}

/** 住所の比べ用の形（全角半角・空白・郵便番号・ハイフンの種類を揃える） */
export function normAddr(s) {
  return String(s || "").normalize("NFKC")
    .replace(/〒?\s*\d{3}-?\d{4}/, "")
    .replace(/[\s　]/g, "")
    .replace(/[‐‑‒–—―−ー－]/g, "-")
    .replace(/丁目|番地|番|号/g, "-").replace(/-+/g, "-").replace(/-$/, "");
}

/** 番地（番号）まで入っている住所か。郵便番号と「○丁目」だけでは番地とは見なさない（町名までの大まかな住所） */
export const hasHouseNumber = (s) => /[0-9０-９]/.test(String(s || "").replace(/^〒?\s*\d{3}-?\d{4}/, "").replace(/[0-9０-９一二三四五六七八九十〇]+丁目/, ""));

const find = (items, id) => items.find((i) => i.id === id);

/**
 * 訪問の項目に、調べた店舗情報を反映する。
 * 営業時間・定休日・特徴：空欄だけ埋める（入っている値は触らない）
 * 住所：空欄→入れる／同じ→何もしない／自動取得の住所→置き換える／手入力・印なし→元の値を残して「要確認」
 * 戻り値 { items, changed, repinAddress }（repinAddress：ピンを立て直す住所。なければ ""）
 */
export function applyStoreInfo(items, payload) {
  const out = (items || []).map((i) => ({ ...i }));
  const p = sanitizePayload({ ...payload, fields: payload?.fields });
  const srcUrl = p.sourceUrl || undefined;
  let changed = false, repinAddress = "";
  const put = (k, value) => {
    const m = STORE_META[k];
    let it = find(out, k);
    if (!it) { it = { id: k, label: m.label, type: m.type, value: "" }; out.push(it); }
    const old = (it.value || "").trim();
    if (old && k === "address") it.prev = [...(it.prev || []), { value: old, src: it.src || "unmarked", ...(it.srcUrl ? { srcUrl: it.srcUrl } : {}) }]; // 置き換える前の値は、出典つきで残す
    it.value = value; it.src = "auto";
    if (srcUrl) it.srcUrl = srcUrl; else delete it.srcUrl;
    delete it.suggest; delete it.suggestUrl; delete it.pin;
    changed = true;
    return it;
  };
  for (const k of ["hours", "regularHoliday", "features"]) {
    const v = p.fields[k];
    if (v && !(find(out, k)?.value || "").trim()) put(k, v);
  }
  const addr = p.fields.address;
  if (addr) {
    const it = find(out, "address");
    const cur = (it?.value || "").trim();
    if (!cur) { put("address", addr); repinAddress = addr; }
    else if (normAddr(cur) === normAddr(addr)) { /* 同じ住所：そのまま */ }
    else if (it.src === "auto" || (!it.src && !hasHouseNumber(cur))) { put("address", addr); repinAddress = addr; } // 自動取得、または印がなく番地まで無い大まかな住所は、確かな住所に置き換える
    else if (!(it.src === "check" && it.suggest === addr)) {
      it.src = "check"; it.suggest = addr;
      if (srcUrl) it.suggestUrl = srcUrl; else delete it.suggestUrl;
      changed = true;
    }
  }
  return { items: out, changed, repinAddress };
}

/** ピンの位置を項目に付ける（自動取得の住所のときだけ） */
export function withPin(items, pos) {
  return (items || []).map((i) => (i.id === "address" && i.src === "auto" && pos ? { ...i, pin: { lat: pos.lat, lng: pos.lng } } : i));
}

/** 地図用：書き戻した住所から求めたピン。住所を人が直した（印が auto でない）ときは使わない */
export function pinOfItems(items) {
  const it = (items || []).find((i) => i.id === "address");
  const p = it?.pin;
  return it?.src === "auto" && p && Number.isFinite(p.lat) && Number.isFinite(p.lng) ? { lat: p.lat, lng: p.lng } : null;
}


/** 手で直したピン位置（地図の「ピン位置修正」で保存。最優先で、自動の位置決め・調べ直しでは上書きしない）。{ lat, lng } か null */
export function pinFixedOfItems(items) {
  const it = (items || []).find((i) => i.id === "ml_pin");
  const m = it && String(it.value || "").match(/^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/);
  return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
}

/** 保存のとき、項目に印を引き継ぐ。値を人が変えたら「手入力」にする。prev：{value, src, srcUrl, suggest, suggestUrl, pin} */
export function carryMark(prev, value) {
  if (!prev || !prev.src) return {};
  if (value === (prev.value || "")) {
    const o = { src: prev.src };
    for (const k of ["srcUrl", "suggest", "suggestUrl", "pin", "prev"]) if (prev[k] != null) o[k] = prev[k];
    return o;
  }
  return prev.prev ? { src: "manual", prev: prev.prev } : { src: "manual" };
}

export const markText = (i) => (i?.src === "auto" ? "自動取得" : i?.src === "check" ? "要確認" : "");

/** 書き戻した住所からピンを立て直す。geocode(住所) は { lat, lng, level } か null（アプリでは国土地理院→OpenStreetMapの無料の検索）。番地まで分かった時だけ位置を付ける */
export async function repinItems(items, addr, geocode) {
  let pos = null;
  try { pos = addr ? await geocode(addr) : null; } catch { pos = null; }
  return pos && pos.level === "addr" ? withPin(items, pos) : items;
}
