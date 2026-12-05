import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signInWithRedirect, getRedirectResult, GoogleAuthProvider, signOut, sendEmailVerification, sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, setDoc, collection, addDoc, updateDoc, deleteDoc, deleteField,
  onSnapshot, query, orderBy, serverTimestamp, writeBatch, runTransaction, getDoc, getDocsFromServer, arrayUnion, arrayRemove
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { INDUSTRIES, classifyIndustry } from "./industry.js";
import { openVisitMap, refreshVisitMap, geocodeAddress } from "./visit-map.js";
import { applyStoreInfo, repinItems, carryMark, markText } from "./store-info.js";

/* ---------- 設定 ---------- */
const ADMIN_EMAIL = "hrhk@dc-hm.com";
const MAPS_REGEX = /^https?:\/\/(maps\.app\.goo\.gl\/|goo\.gl\/maps\/|(www\.)?google\.[a-z.]+\/maps|maps\.google\.[a-z.]+)/i;

const TYPE_LABELS = {
  text: "テキスト", textarea: "長文", select: "選択式", url: "URL", maps: "GoogleマップURL",
  date: "日付", datetime: "日時", time: "時刻（10分刻み）", number: "数値", tel: "電話番号",
  caseNo: "案件番号（訪問リストから自動入力）",
  photo: "写真（撮影・アルバムから）"
};
/* 案件番号：A001〜A999 → B001〜B999 → C001… → Z999 → AA001…（連番 n から作る） */
const PER_LETTER = 999;
function letterOf(i) { // 0→A, 25→Z, 26→AA
  let s = "";
  i += 1;
  while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); }
  return s;
}
const fmtCaseNo = (n) => letterOf(Math.floor((n - 1) / PER_LETTER)) + String(((n - 1) % PER_LETTER) + 1).padStart(3, "0");
/* 案件番号 → 並び替え用の通し番号（A001=1, B001=1000 …。以前の DC-0001 形式にも対応） */
function caseSeq(no) {
  const s = String(no || "").trim().toUpperCase();
  const m = s.match(/^([A-Z]+)(\d{1,3})$/);
  if (m) {
    let idx = 0;
    for (const ch of m[1]) idx = idx * 26 + (ch.charCodeAt(0) - 64);
    return (idx - 1) * PER_LETTER + parseInt(m[2], 10);
  }
  const d = s.match(/^DC-?(\d+)$/);
  return d ? parseInt(d[1], 10) : 0;
}

/* 3種類のフォーマット（管理者が項目を自由に編集できる） */
const FORMATS = {
  report: {
    doc: "reportFormat", title: "完了報告",
    hint: "完了報告の入力項目です。「案件番号」に翌日訪問リストの番号を入れると、訪問先・担当者名・マップなどが自動で入ります（案件番号は固定項目です）。",
    fields: [
      { id: "caseNo", label: "案件番号", type: "caseNo", required: false, locked: true },
      { id: "caseName", label: "案件名", type: "text", required: true },
      { id: "visitTo", label: "訪問先", type: "text", required: true },
      { id: "visitDate", label: "訪問日", type: "date", required: false },
      { id: "personName", label: "担当者名", type: "text", required: false },
      { id: "receivedAt", label: "受付日時", type: "datetime", required: false },
      { id: "result", label: "結果", type: "select", required: true, options: ["成約", "検討中", "不在", "断り"] },
      { id: "demoUrl", label: "デモサイトURL", type: "url", required: false },
      { id: "wealth", label: "お客様の資金力（お金のあるなし：1=少ない 〜 10=とても多い）", type: "select", required: false, options: ["1","2","3","4","5","6","7","8","9","10"] },
      { id: "explainTime", label: "説明時間（分）", type: "number", required: false },
      { id: "memo", label: "メモ", type: "textarea", required: false }
    ]
  },
  visit: {
    doc: "visitFormat", title: "翌日訪問リスト",
    hint: "翌日訪問リスト1件分の項目です。訪問日は全件共通で別に入力します。案件番号（A001〜A999、次はB001…）は保存時に自動で付きます。",
    fields: [
      { id: "mapsUrl", label: "GoogleマップのURL", type: "maps", required: false },
      { id: "shopName", label: "店舗名", type: "text", required: true },
      { id: "prefecture", label: "地域（都道府県）", type: "text", required: false, auto: true },
      { id: "city", label: "市（市町村）", type: "text", required: false, auto: true },
      { id: "ward", label: "区", type: "text", required: false, auto: true },
      { id: "category", label: "業種", type: "select", options: INDUSTRIES, required: false, auto: true },
      { id: "hours", label: "営業時間", type: "textarea", required: false, auto: true },
      { id: "address", label: "住所", type: "text", required: false, auto: true },
      { id: "regularHoliday", label: "定休日", type: "text", required: false },
      { id: "features", label: "特徴", type: "textarea", required: false },
      { id: "phone", label: "電話番号", type: "tel", required: false, auto: true },
      { id: "website", label: "ホームページ", type: "url", required: false, auto: true },
      { id: "personName", label: "担当者名", type: "text", required: false },
      { id: "visitTime", label: "訪問予定時刻", type: "time", required: false },
      { id: "specFrom", label: "時間指定（何時から）", type: "timespec", required: false },
      { id: "specTo", label: "時間指定（何時まで）", type: "timespec", required: false },
      { id: "memo", label: "メモ", type: "textarea", required: false }
    ]
  }
};

/* ---------- 小道具 ---------- */
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ---------- アイコン（絵文字は使わない。線のアイコンで統一。DESIGN.md 参照） ---------- */
const ICON_PATHS = {
  undo: '<path d="M8.5 6.5L4.5 10.5l4 4"/><path d="M4.5 10.5h10a5 5 0 010 10H11"/>',
  user: '<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c1.2-3.6 4-5.4 7.5-5.4s6.3 1.8 7.5 5.4"/>',
  users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M2.8 19.5c1-3 3.3-4.6 6.2-4.6s5.2 1.6 6.2 4.6"/><path d="M15.5 5.6a3 3 0 010 5.8M17.6 14.9c1.8.5 3 1.9 3.6 4"/>',
  paste: '<rect x="5" y="4.5" width="14" height="16" rx="3"/><path d="M9 4.5V3.8c0-.7.5-1.3 1.2-1.3h3.6c.7 0 1.2.6 1.2 1.3v.7M8.5 11h7M8.5 15h4.5"/>',
  camera: '<path d="M4 8.5c0-1.1.9-2 2-2h1.8l1.4-2h5.6l1.4 2H18c1.1 0 2 .9 2 2V18c0 1.1-.9 2-2 2H6c-1.1 0-2-.9-2-2z"/><circle cx="12" cy="13" r="3.4"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 01-8 0zM8 6H5v1.5A3 3 0 008 10.5M16 6h3v1.5a3 3 0 01-3 3M12 13v3.5M8.5 20h7M10 16.5h4"/>',
  home: '<path d="M4 10.5L12 4l8 6.5V19a1 1 0 01-1 1h-4.5v-5.5h-5V20H5a1 1 0 01-1-1z"/>',
  pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0113 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  wallet: '<rect x="3.5" y="6" width="17" height="13" rx="3"/><path d="M3.5 10h17M15.5 14.5h1.5"/>',
  timer: '<circle cx="12" cy="13.5" r="7"/><path d="M12 10v3.5l2.2 1.6M10 2.8h4"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  ban: '<circle cx="12" cy="12" r="8.5"/><path d="M6 18L18 6"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 01-13 5.1M4.5 12a7.5 7.5 0 0113-5.1"/><path d="M17.5 3.5v3.6h-3.6M6.5 20.5v-3.6h3.6"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  tag: '<path d="M3.5 12.2V5a1.5 1.5 0 011.5-1.5h7.2l8.3 8.3a1.5 1.5 0 010 2.1l-7.1 7.1a1.5 1.5 0 01-2.1 0z"/><circle cx="8" cy="8" r="1.3"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.3 2.4 3.4 5.2 3.4 8.5s-1.1 6.1-3.4 8.5c-2.3-2.4-3.4-5.2-3.4-8.5s1.1-6.1 3.4-8.5z"/>',
  route: '<circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M8.2 18H16a3 3 0 000-6H8a3 3 0 010-6h7.8"/>',
  alert: '<path d="M12 4l9 15.5H3z"/><path d="M12 10v4M12 17v.01"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0112 0v5.5l1.5 2h-15zM10 20.5a2 2 0 004 0"/>',
  checkCircle: '<circle cx="12" cy="12" r="8.5"/><path d="M8.3 12.2l2.5 2.5 4.9-5"/>',
  left: '<path d="M14.5 6l-6 6 6 6"/>',
  right: '<path d="M9.5 6l6 6-6 6"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  map: '<path d="M9 4.5L3.5 6.5v13L9 17.5l6 2 5.5-2v-13L15 6.5z"/><path d="M9 4.5v13M15 6.5v13"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="3"/><path d="M16 8V6.5A2.5 2.5 0 0013.5 4h-7A2.5 2.5 0 004 6.5v7A2.5 2.5 0 006.5 16H8"/>',
  link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
  logout: '<path d="M14 4.5h3.5a2 2 0 012 2v11a2 2 0 01-2 2H14M10 16l4-4-4-4M14 12H4"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14"/>',
  code: '<path d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5.5l-3 13"/>',
  menu: '<path d="M4.5 7.5h15M4.5 12h15M4.5 16.5h15"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.01"/>'
};
const ic = (name, cls = "") => `<svg class="ic${cls ? " " + cls : ""}" viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[name] || ""}</svg>`;
const clone = (o) => JSON.parse(JSON.stringify(o));
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const tomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); return ymd(d); };
// 訪問フォームの「訪問日」の初期値：18時より前は今日、18時以降は翌日（端末の現在時刻で判定）
const defaultVisitDate = (now = new Date()) => { const d = new Date(now); if (d.getHours() >= 18) d.setDate(d.getDate() + 1); return ymd(d); };
// 時刻はすべて24時間表記（14時30分・09時）。値は "HH:MM"（0〜23時）で保存されている
const fmtHour = (v) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(v || "");
  if (!m) return v || "";
  const h = String(+m[1]).padStart(2, "0");
  return m[2] === "00" ? `${h}時` : `${h}時${m[2]}分`;
};
// 時刻は10分刻み。既存データ（分がずれているもの）は直前の10分に丸めて選択状態にする
const snap10 = (v) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(v || "");
  if (!m) return "";
  return `${String(+m[1]).padStart(2, "0")}:${String(Math.floor(+m[2] / 10) * 10).padStart(2, "0")}`;
};

/* ---------- 時刻ピッカー：スマホのアラーム設定と同じ、上下に回して選ぶ形（時・分は10分刻み） ---------- */
const TS_H = 30; // 1行の高さ(px)。style.css の .ts-item と同じ値
const pad2 = (n) => String(n).padStart(2, "0");
let tsDone = null, tsTouched = false;
function tsEnsure() {
  let el = document.getElementById("timeSheet");
  if (el) return el;
  el = document.createElement("div");
  el.id = "timeSheet";
  el.className = "time-sheet overlay hidden";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.innerHTML = `<div class="ts-backdrop" data-ts="close"></div>
    <div class="ts-panel">
      <b class="ts-title" id="tsTitle">時間を選ぶ</b>
      <div class="ts-wheels"><div class="ts-mark"></div><div class="ts-col" id="tsH" aria-label="時"></div><span class="ts-colon">:</span><div class="ts-col" id="tsM" aria-label="分"></div></div>
      <div class="ts-foot"><button type="button" class="ts-link" data-ts="clear">時間未定にする</button><button type="button" class="ts-link" data-ts="close">閉じる</button></div>
    </div>`;
  document.body.appendChild(el);
  // 何周でも回せるように、同じ並びを奇数回くり返して並べ、真ん中のかたまりに戻しながら使う
  const fill = (col, vals) => {
    const copies = Math.ceil(144 / vals.length) | 1;
    col._n = vals.length; col._copies = copies; col._r = null;
    col.innerHTML = Array.from({ length: copies }, () => vals.map((v) => `<div class="ts-item" data-v="${v}">${v}</div>`).join("")).join("");
  };
  fill(el.querySelector("#tsH"), Array.from({ length: 24 }, (_, i) => pad2(i)));
  fill(el.querySelector("#tsM"), Array.from({ length: 6 }, (_, i) => pad2(i * 10)));
  el.querySelectorAll(".ts-col").forEach((col) => {
    let tick = false, idle = 0;
    // 指で触ったときだけ「変更あり」にする（開いた直後の自動スクロールは変更にしない）
    ["pointerdown", "wheel", "touchstart"].forEach((ev) => col.addEventListener(ev, () => { tsTouched = true; }, { passive: true }));
    col.addEventListener("scroll", () => {
      if (!tick) { tick = true; requestAnimationFrame(() => { tsMark(col); tick = false; }); }
      // 止まったら、見た目が同じ真ん中のかたまりに静かに戻す（端に着かないように）
      clearTimeout(idle);
      idle = setTimeout(() => {
        const n = col._n, mid = (col._copies - 1) / 2, i = tsIndex(col);
        if (i < (mid - 1) * n || i >= (mid + 2) * n) { col.scrollTop = (mid * n + (((i % n) + n) % n)) * TS_H; tsMark(col); }
      }, 160);
    }, { passive: true });
    col.addEventListener("click", (e) => {
      const it = e.target.closest(".ts-item");
      if (it) col.scrollTo({ top: [...col.children].indexOf(it) * TS_H, behavior: "smooth" });
    });
  });
  el.addEventListener("click", (e) => {
    const act = e.target.closest("[data-ts]")?.dataset.ts;
    if (!act) return;
    // 「完了」は不要：閉じたとき（外側をタップ／閉じる）に、回した時刻が自動で入る
    const done = tsDone, touched = tsTouched;
    const val = `${tsValue(el.querySelector("#tsH"))}:${tsValue(el.querySelector("#tsM"))}`;
    tsClose();
    if (act === "close" && done && touched) done(val);
    if (act === "clear" && done) done("");
  });
  return el;
}
const tsIndex = (col) => Math.max(0, Math.min(col.children.length - 1, Math.round(col.scrollTop / TS_H)));
const tsValue = (col) => col.children[tsIndex(col)].dataset.v;
// 選ばれていない数字ほど、小さく・薄く・奥に倒れて見えるようにする
function tsMark(col) {
  const pos = col.scrollTop / TS_H, last = col.children.length - 1;
  if (col._r) for (let i = col._r[0]; i <= col._r[1]; i++) col.children[i].style.opacity = "0"; // 前に見えていた行を一度消す
  const lo = Math.max(0, Math.floor(pos) - 4), hi = Math.min(last, Math.ceil(pos) + 4);
  for (let i = lo; i <= hi; i++) {
    const c = col.children[i], d = i - pos, k = Math.abs(d);
    if (k > 3.5) continue;
    c.style.opacity = String(1 / (1 + 0.9 * k * k));
    c.style.transform = `rotateX(${Math.max(-50, Math.min(50, -d * 14))}deg) scale(${Math.max(0.37, 1 - 0.4 * k)})`;
  }
  col._r = [lo, hi];
}
function tsSet(col, v) {
  const n = col._n, mid = (col._copies - 1) / 2;
  const i = Math.max(0, [...col.children].slice(0, n).findIndex((c) => c.dataset.v === v));
  col.scrollTop = (mid * n + i) * TS_H;
  tsMark(col);
}
function tsClose() {
  document.getElementById("timeSheet")?.classList.add("hidden");
  document.body.style.overflow = "";
  tsDone = null;
}
function openTimePicker({ value, title, onDone }) {
  const el = tsEnsure();
  tsDone = onDone; tsTouched = false;
  el.querySelector("#tsTitle").textContent = title || "時間を選ぶ";
  el.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  const [h, m] = (snap10(value) || "09:00").split(":");
  requestAnimationFrame(() => { tsSet(el.querySelector("#tsH"), h); tsSet(el.querySelector("#tsM"), m); });
}
document.addEventListener("click", (e) => {
  const fb = e.target.closest("[data-timepick]");
  if (fb) {
    const input = fb.parentElement.querySelector("input[data-field-id]");
    if (!input) return;
    openTimePicker({
      value: input.value, title: fb.dataset.timepick || "時間を選ぶ",
      onDone: (val) => {
        input.value = val;
        fb.textContent = val ? fmtHour(val) : "時間を選ぶ";
        fb.classList.toggle("empty-val", !val);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    return;
  }
  const vb = e.target.closest("[data-vtime-pick]");
  if (vb) {
    const v = visits.find((x) => x.id === vb.dataset.vtimePick);
    if (!v || !canModify(v)) return;
    openTimePicker({ value: (v.items || []).find((i) => i.type === "time")?.value || "", title: "訪問予定時刻", onDone: (val) => saveVisitTime(v, val) });
  }
});
const fmtTs = (ts) => (ts && ts.toDate ? ts.toDate().toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "short" }) : "保存中…");
const fmtDateJa = (s) => {
  if (!s) return "日付なし";
  const [y, m, d] = s.split("-").map(Number);
  const w = "日月火水木金土"[new Date(y, m - 1, d).getDay()];
  return `${y}年${m}月${d}日（${w}）`;
};
// 短い日付（報告カードの1行に入る形）：2026/11/25（水）
const dateShortJa = (s) => {
  if (!s) return "";
  const [y, m, d] = s.split("-").map(Number);
  return `${y}/${m}/${d}（${"日月火水木金土"[new Date(y, m - 1, d).getDay()]}）`;
};

let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.classList.remove("with-undo");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 1600);
}
// アプリ内の確認ダイアログ（ブラウザ標準の confirm の代わり。PWAで出ない・見た目が違う問題を避ける）。true＝OK
function askConfirm(message, { okText = "OK", cancelText = "やめる", danger = false } = {}) {
  return new Promise((resolve) => {
    const wrap = document.createElement("div");
    wrap.className = "dc-dialog";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.innerHTML = `<div class="dc-dialog-box"><p class="dc-dialog-msg"></p><div class="dc-dialog-btns"><button type="button" class="btn ghost" data-no></button><button type="button" class="btn ${danger ? "danger" : "primary"}" data-yes></button></div></div>`;
    wrap.querySelector(".dc-dialog-msg").textContent = message;
    wrap.querySelector("[data-no]").textContent = cancelText;
    wrap.querySelector("[data-yes]").textContent = okText;
    const done = (v) => { document.removeEventListener("keydown", onKey, true); wrap.remove(); resolve(v); };
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); done(false); } };
    wrap.addEventListener("click", (e) => { if (e.target === wrap) done(false); });
    wrap.querySelector("[data-no]").addEventListener("click", () => done(false));
    wrap.querySelector("[data-yes]").addEventListener("click", () => done(true));
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(wrap);
    wrap.querySelector("[data-no]").focus();
  });
}
window.dcConfirm = askConfirm;
// 「元に戻す」つきのメッセージ（変更の取り消し）。7秒のあいだ押せる
function toastUndo(msg, undo) {
  const t = $("#toast");
  t.innerHTML = `<span>${esc(msg)}</span><button type="button" class="toast-undo">元に戻す</button>`;
  t.classList.add("show", "with-undo");
  clearTimeout(toastTimer);
  t.querySelector("button").onclick = async () => {
    t.classList.remove("show", "with-undo");
    try { await undo(); toast("元に戻しました"); } catch (err) { showBanner(err, "元に戻す"); }
  };
  toastTimer = setTimeout(() => t.classList.remove("show", "with-undo"), 7000);
}

async function copyText(text) {
  if (!text) { toast("コピーする内容がありません"); return; }
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  toast("コピーしました");
}

/* コピー用ボタンはどの画面でも data-copy で動く */
document.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-copy]");
  if (btn) copyText(btn.dataset.copy);
});

$("#copyAppLink").addEventListener("click", () => { setMenu(false); copyText(window.location.origin + "/"); });

/* ---------- ホーム画面アプリ（PWA） ---------- */
if ("serviceWorker" in navigator) {
  // 新しい版が公開されたら、開いている画面も自動で最新に切り替える
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  let reloadPending = false;
  const doReload = () => {
    if (reloaded) return;
    reloaded = true;
    try { sessionStorage.setItem("dcReopenTab", curTabName); if (typeof pull !== "undefined" && pull.busy) sessionStorage.setItem("dcReopenToast", "1"); } catch { /* 覚えられなくても続ける */ } // 切り替えの再読み込み後も、いま開いているタブに戻す（ホームへ飛ばさない）
    location.reload();
  };
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloaded) return;
    // 「下に引っ張って更新」を自分で押した時だけ、すぐ切り替える
    if (typeof pull !== "undefined" && pull.busy) { doReload(); return; }
    // 使用中（地図・入力中も）は画面を飛ばさない。アプリを離れた時（別のアプリへ・画面を消した時）か、次の起動時に新しい版へ切り替える
    if (reloadPending) return;
    reloadPending = true;
    try { toast("新しい版があります。アプリを閉じると切り替わります"); } catch { /* 知らせられなくても続ける */ }
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") doReload(); });
  });
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").then((reg) => reg.update()).catch(() => {}));
}
let installPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  $("#installBtn").classList.remove("hidden");
});
$("#installBtn").addEventListener("click", async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  $("#installBtn").classList.add("hidden");
});
window.addEventListener("appinstalled", () => $("#installBtn").classList.add("hidden"));

/* ---------- Firebase 初期化 ---------- */
const configured = firebaseConfig.apiKey && !firebaseConfig.apiKey.startsWith("ここに");
if (!configured) {
  $("#configWarning").classList.remove("hidden");
  $("#authView").classList.remove("hidden");
  $("#authForm").querySelectorAll("input, button").forEach((el) => (el.disabled = true));
  $("#googleBtn").disabled = true;
  throw new Error("firebase-config.js が未設定です");
}

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
// 端末にデータの控え（IndexedDB）を持つ：電波が悪くても前回の一覧が出る。保存は、つながった時に自動で送られる。使えない端末では今までどおり
let db;
try { db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
catch (e) { db = getFirestore(app); }
// 電波が無くて保存の返事が来ない時は、一定時間で「端末に保存済み・つながると送信」として先へ進む（ボタンが押せないままにならない）
const SAVE_WAIT_MS = 12000;
const settleOrQueue = (p) => Promise.race([p.then(() => "ok"), new Promise((r) => setTimeout(() => r("queued"), SAVE_WAIT_MS))]);

let currentUser = null;
const formats = Object.fromEntries(Object.entries(FORMATS).map(([k, v]) => [k, clone(v.fields)]));
const drafts = {};
let adminSection = "report";
let reports = [];
let visits = [];
let mlAllVisits = []; // 後で訪問（ml_later）も含む、全部の訪問。完了報告の画面の visits からは後で訪問を外す
let editingId = null;
let editingVisitId = null;
let editingLater = false; // 編集中の訪問が後日訪問リストのものか
let visitRows = [];
let unsubs = [];

/* 利用者の許可制：settings/members に登録されたメールだけが使える（管理者は admins） */
let members = { emails: [], admins: [] };
let membersLoaded = false;
const myEmail = () => (currentUser?.email || "").toLowerCase();
const isOwner = () => !!currentUser && myEmail() === ADMIN_EMAIL && currentUser.emailVerified;
const isAdmin = () => isOwner() || (!!currentUser && currentUser.emailVerified && (members.admins || []).includes(myEmail()));
const isMember = () => isAdmin() || (!!currentUser && currentUser.emailVerified && (members.emails || []).includes(myEmail()));
const canModify = (r) => !!currentUser && (r.authorUid === currentUser.uid || isAdmin());

/* ---------- ログイン ---------- */
let authMode = "login";
document.querySelectorAll(".auth-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    authMode = btn.dataset.mode;
    document.querySelectorAll(".auth-tab").forEach((b) => b.classList.toggle("active", b === btn));
    $("#confirmWrap").classList.toggle("hidden", authMode !== "signup");
    $("#authSubmit").textContent = authMode === "signup" ? "登録する" : "ログイン";
    $("#authPassword").autocomplete = authMode === "signup" ? "new-password" : "current-password";
    clearError($("#authError"));
  });
});

/* ---------- エラーの説明（何が・なぜ・どうすれば） ----------
   エラーコードごとに「原因」と「対処」を日本語で表示し、
   管理者に送れるように「エラー内容をコピー」も付ける */
const ERROR_GUIDE = {
  // ログイン関係
  "auth/invalid-email": ["メールアドレスの形式が正しくありません。", "「@」や「.com」などが抜けていないか、全角文字や空白が入っていないか確認してください。"],
  "auth/missing-password": ["パスワードが入力されていません。", "パスワード欄に入力してから、もう一度押してください。"],
  "auth/invalid-credential": ["メールアドレスかパスワードが違います（または、このメールアドレスは未登録です）。", "入力ミスがないか確認してください。初めての場合は「新規登録」タブから登録します。Googleで登録した人は「Googleでログイン」を使ってください。忘れた場合は「パスワードを忘れた場合」から再設定できます。"],
  "auth/invalid-login-credentials": ["メールアドレスかパスワードが違います。", "入力ミスがないか確認してください。忘れた場合は「パスワードを忘れた場合」から再設定できます。"],
  "auth/wrong-password": ["パスワードが違います。", "大文字・小文字や入力ミスを確認してください。忘れた場合は「パスワードを忘れた場合」から再設定できます。"],
  "auth/user-not-found": ["このメールアドレスはまだ登録されていません。", "「新規登録」タブから登録してください。"],
  "auth/email-already-in-use": ["このメールアドレスはすでに登録されています。", "「ログイン」タブからログインしてください。以前Googleで登録した場合は「Googleでログイン」を使ってください。"],
  "auth/weak-password": ["パスワードが短すぎます。", "6文字以上のパスワードにしてください。"],
  "auth/user-disabled": ["このアカウントは使えないように設定されています。", `管理者（${ADMIN_EMAIL}）に連絡してください。`],
  "auth/operation-not-allowed": ["このログイン方法はアプリ側で有効になっていません。", "管理者がFirebaseの「Authentication」の「ログイン方法」で有効にする必要があります。管理者に連絡してください。"],
  "auth/popup-closed-by-user": ["Googleログインの画面が途中で閉じられました。", "もう一度「Googleでログイン」を押し、アカウントを選ぶところまで進めてください。"],
  "auth/cancelled-popup-request": ["Googleログインが二重に押されたため中断されました。", "少し待ってから、1回だけ「Googleでログイン」を押してください。"],
  "auth/popup-blocked": ["ブラウザがGoogleログインの画面（ポップアップ）をブロックしました。", "ChromeかSafariで開き直してください。または、アドレスバーのブロック表示から「ポップアップを許可」してください。メールアドレスでのログインも使えます。"],
  "auth/operation-not-supported-in-environment": ["このブラウザ（LINEなどのアプリ内ブラウザ）ではGoogleログインが使えません。", "右上のメニューから「ブラウザで開く」を選び、ChromeかSafariで開き直してください。"],
  "auth/web-storage-unsupported": ["このブラウザの設定（シークレットモードやCookie拒否）のせいでログイン情報を保存できません。", "通常モードのChromeかSafariで開き直してください。"],
  "auth/network-request-failed": ["インターネットにつながっていません（電波が弱い・機内モードなど）。", "電波の良い場所やWi-Fiにつないで、もう一度試してください。"],
  "auth/unauthorized-domain": ["このURLのアプリは、ログインの許可リストに入っていません。", "正しいリンク（管理者から届いたもの）で開いているか確認してください。URLが変わった場合は、管理者がFirebaseの「承認済みドメイン」に追加する必要があります。"],
  "auth/too-many-requests": ["短い時間に何度も失敗したため、一時的にロックされています。", "数分〜1時間ほど待ってから試すか、「パスワードを忘れた場合」で再設定してください。"],
  "auth/requires-recent-login": ["ログインしてから時間が経ちすぎています。", "一度ログアウトして、もう一度ログインしてください。"],
  "auth/expired-action-code": ["メールのリンクの有効期限が切れています。", "もう一度、確認メール（またはパスワード再設定メール）を送り直してください。"],
  // データ（保存・読み込み）関係
  "permission-denied": ["この操作をする権限がありません。", "考えられる原因：①ログインが切れている（ログアウトして入り直す）②他の人が作った報告を編集・削除しようとした（本人か管理者だけができます）③フォーマット編集は管理者だけ ④アプリが古い（閉じて開き直す）。それでも出る場合は「エラー内容をコピー」して管理者に送ってください。"],
  "unauthenticated": ["ログインが切れています。", "一度ログアウトして、もう一度ログインしてください。"],
  "unavailable": ["サーバーにつながりません（電波が弱い・オフライン）。", "電波の良い場所で、もう一度保存してください。入力した内容は画面に残っています。"],
  "deadline-exceeded": ["通信に時間がかかりすぎて止まりました。", "電波の良い場所で、もう一度試してください。"],
  "aborted": ["他の人の保存とぶつかったため、やり直しが必要です（案件番号の同時発行など）。", "そのまま、もう一度「保存」を押してください。"],
  "not-found": ["対象のデータが見つかりません（すでに削除された可能性があります）。", "画面を再読み込みして、一覧を確認してください。"],
  "resource-exhausted": ["今日の無料利用枠を使い切ったか、アクセスが多すぎます。", "時間をおいて試してください。続く場合は管理者に連絡してください（Firebaseの料金プランの確認が必要です）。"],
  "failed-precondition": ["データベース側の準備ができていません。", "管理者に「エラー内容をコピー」して送ってください（Firebaseの設定確認が必要です）。"],
  "invalid-argument": ["保存しようとした内容の形式が正しくありません。", "入力内容を確認してください。続く場合は「エラー内容をコピー」して管理者に送ってください。"],
  "cancelled": ["処理が途中でキャンセルされました。", "もう一度試してください。"],
  "internal": ["サーバー側で想定外のエラーが起きました。", "少し待ってから試してください。続く場合は「エラー内容をコピー」して管理者に送ってください。"],
  "unknown": ["原因が特定できないエラーです。", "アプリを閉じて開き直し、もう一度試してください。続く場合は「エラー内容をコピー」して管理者に送ってください。"]
};

function explainError(err) {
  const raw = err?.code || "";
  const code = raw.replace(/^firestore\//, "");
  if (ERROR_GUIDE[code]) return { code: raw, cause: ERROR_GUIDE[code][0], fix: ERROR_GUIDE[code][1] };
  const msg = String(err?.message || err || "");
  if (!navigator.onLine || /network|Failed to fetch|offline/i.test(msg)) {
    return { code: raw || "network", cause: ERROR_GUIDE["unavailable"][0], fix: ERROR_GUIDE["unavailable"][1] };
  }
  if (/Missing or insufficient permissions/i.test(msg)) return { code: "permission-denied", cause: ERROR_GUIDE["permission-denied"][0], fix: ERROR_GUIDE["permission-denied"][1] };
  return { code: raw || "unknown", cause: ERROR_GUIDE.unknown[0], fix: ERROR_GUIDE.unknown[1] };
}

let lastErrorText = "";
function errorReport(err, action) {
  const e = explainError(err);
  return [
    "【DC完了報告 エラー内容】",
    `日時：${new Date().toLocaleString("ja-JP")}`,
    `操作：${action}`,
    `原因：${e.cause}`,
    `エラーコード：${e.code}`,
    `詳細：${String(err?.message || err || "").slice(0, 300)}`,
    `ログイン：${(typeof currentUser !== "undefined" && currentUser?.email) || "未ログイン"}`,
    `画面：${location.href}`,
    `通信：${navigator.onLine ? "オンライン" : "オフライン"}`,
    `端末：${navigator.userAgent}`
  ].join("\n");
}
function errorHtml(err, action) {
  const e = explainError(err);
  lastErrorText = errorReport(err, action);
  return `<div class="err-title">${ic("alert")}${esc(action)}ができませんでした</div>
    <div class="err-row"><b>原因</b>${esc(e.cause)}</div>
    <div class="err-row"><b>対処</b>${esc(e.fix)}</div>
    <div class="err-foot"><span class="err-code">コード：${esc(e.code)}</span>
      <button class="btn small" type="button" data-copy-error>エラー内容をコピー</button></div>`;
}
/* フォームの下にエラーを表示 */
function showError(el, err, action) {
  el.innerHTML = errorHtml(err, action);
  el.classList.add("error-box");
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  console.error(`[${action}]`, err);
}
/* 画面上部にエラーを表示（読み込み・削除など） */
function showBanner(err, action) {
  const b = $("#errorBanner");
  b.innerHTML = errorHtml(err, action) + `<button class="err-close" type="button" aria-label="閉じる">${ic("close")}</button>`;
  b.classList.remove("hidden");
  console.error(`[${action}]`, err);
}
function clearError(el) { el.textContent = ""; el.classList.remove("error-box"); }
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-copy-error]")) copyText(lastErrorText);
  if (e.target.closest(".err-close")) $("#errorBanner").classList.add("hidden");
});
/* 想定外のエラーも見える化する */
window.addEventListener("unhandledrejection", (e) => showBanner(e.reason, "処理"));
window.addEventListener("error", (e) => { if (e.error) showBanner(e.error, "画面の処理"); });
window.addEventListener("offline", () => toast("オフラインになりました。電波が戻るまで保存できません"));
window.addEventListener("online", () => toast("オンラインに戻りました"));

/* ---------- LINEなどアプリ内ブラウザ対策 ----------
   LINE・Instagram・Facebookなどのアプリ内ブラウザでは、Googleの仕様でGoogleログインができない */
const UA = navigator.userAgent || "";
const isLine = / Line\//i.test(UA);
const inAppBrowser = isLine || /FBAN|FBAV|Instagram|Messenger|MicroMessenger|KAKAOTALK|; wv\)/i.test(UA);
if (isLine && !/[?&]openExternalBrowser=1/.test(location.search)) {
  // LINEは openExternalBrowser=1 を付けると標準ブラウザで開き直してくれる
  const u = new URL(location.href);
  u.searchParams.set("openExternalBrowser", "1");
  location.replace(u.toString());
}
if (inAppBrowser) {
  $("#inAppNotice").classList.remove("hidden");
  $("#googleBtn").disabled = true;
  $("#googleBtn").textContent = "Googleでログイン（ChromeかSafariで開くと使えます）";
}
$("#copyLinkForBrowser").addEventListener("click", () => copyText(window.location.origin + "/"));

$("#authForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("#authEmail").value.trim();
  const pw = $("#authPassword").value;
  clearError($("#authError"));
  try {
    if (authMode === "signup") {
      if (pw !== $("#authPassword2").value) { $("#authError").textContent = "確認用パスワードが一致しません。"; return; }
      const cred = await createUserWithEmailAndPassword(auth, email, pw);
      await sendEmailVerification(cred.user);
      toast("登録しました。確認メールを送りました");
    } else {
      await signInWithEmailAndPassword(auth, email, pw);
    }
  } catch (err) {
    showError($("#authError"), err, authMode === "signup" ? "新規登録" : "ログイン");
  }
});

$("#googleBtn").addEventListener("click", async () => {
  clearError($("#authError"));
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    // ポップアップはアカウント選択の前に閉じられてしまうことがあるので、端末を問わず画面を切り替える方式（リダイレクト）で
    await signInWithRedirect(auth, provider);
  } catch (err) {
    showError($("#authError"), err, "Googleログイン");
  }
});
// リダイレクトで戻ってきたときの結果（エラーがあれば表示）
getRedirectResult(auth).catch((err) => showError($("#authError"), err, "Googleログイン"));

$("#resetBtn").addEventListener("click", async () => {
  const email = $("#authEmail").value.trim();
  if (!email) { $("#authError").textContent = "先にメールアドレスを入力してください。"; return; }
  try { await sendPasswordResetEmail(auth, email); toast("再設定メールを送りました。届かない時は迷惑メールも確認してください"); }
  catch (err) { showError($("#authError"), err, "パスワード再設定メールの送信"); }
});

$("#logoutBtn").addEventListener("click", () => { setMenu(false); signOut(auth); });
$("#resendVerify").addEventListener("click", async () => {
  if (!currentUser) return;
  try { await sendEmailVerification(currentUser); toast("確認メールを再送しました"); }
  catch (err) { showBanner(err, "確認メールの再送"); }
});

let membersUnsub = null;
let dataLoaded = false;
function stopData() { unsubs.forEach((u) => u()); unsubs = []; dataUnsubs.forEach((u) => u()); dataUnsubs = []; dataLoaded = false; trashReports = []; trashVisits = []; }

onAuthStateChanged(auth, (user) => {
  currentUser = user;
  window.dispatchEvent(new Event("dc-auth-changed"));
  stopData();
  if (membersUnsub) { membersUnsub(); membersUnsub = null; }
  clearTimeout(membersRetry);
  membersLoaded = false;
  document.body.classList.toggle("logged-in", !!user);
  if (!user) { myName = ""; $("#namePanel").classList.add("hidden"); }

  if (!user) {
    $("#authView").classList.remove("hidden");
    $("#appView").classList.add("hidden");
    $("#pendingView").classList.add("hidden");
    $("#logoutBtn").classList.add("hidden");
    $("#userEmail").textContent = "";
    setMenu(false);
    document.body.classList.remove("member");
    if (curApp === "ml") window.dcSwitchApp("dc"); // ログアウトしたら、完了報告の画面に戻す
    return;
  }

  $("#authView").classList.add("hidden");
  $("#logoutBtn").classList.remove("hidden");
  $("#userEmail").textContent = user.email;

  const usesPassword = user.providerData.some((p) => p.providerId === "password");
  $("#verifyNotice").classList.toggle("hidden", user.emailVerified || !usesPassword);

  // メンバー一覧を見張り、許可されたら中身を読み込む（許可が外れたら閉じる）
  watchMembers(user);
});
let membersRetry = null;
function watchMembers(user) {
  clearTimeout(membersRetry);
  if (membersUnsub) { membersUnsub(); membersUnsub = null; }
  membersUnsub = onSnapshot(doc(db, "settings", "members"), (snap) => {
    const d = snap.exists() ? snap.data() : {};
    members = { emails: (d.emails || []).map((x) => x.toLowerCase()), admins: (d.admins || []).map((x) => x.toLowerCase()), names: d.names || {} };
    membersLoaded = true;
    applyAccess();
  }, (err) => {
    // 名簿は許可された人（メンバー）しか読めない。読めない（permission-denied）＝まだ許可されていない人として、利用申請の画面を出す。
    // 読めなかった時点で見張りは止まるので、許可されたらすぐ切り替わるよう、15秒ごとにもう一度読みにいく
    if (err && err.code === "permission-denied") {
      members = { emails: [], admins: [], names: {} };
      membersLoaded = true;
      applyAccess();
      membersRetry = setTimeout(() => { if (currentUser === user) watchMembers(user); }, 15000);
      return;
    }
    showBanner(err, "利用者の確認");
  });
}

function applyAccess() {
  const ok = isMember();
  $("#appView").classList.toggle("hidden", !ok);
  $("#pendingView").classList.toggle("hidden", ok);
  document.body.classList.toggle("member", ok); // アプリの切り替えは、メンバーにだけ出す
  if (!ok && curApp === "ml") window.dcSwitchApp("dc");
  $("#userEmail").textContent = currentUser.email + (isAdmin() ? "（管理者）" : "");
  // 集計・管理は右上のメニューの中（管理者だけに出す）
  $("#menuAdminGroup").classList.toggle("hidden", !isAdmin());
  $("#menuAdminSep").classList.toggle("hidden", !isAdmin());
  $("#menuTrash").classList.toggle("hidden", !ok);
  $("#menuNg")?.classList.toggle("hidden", !ok);
  $("#menuHearings")?.classList.toggle("hidden", !ok);
  if (!ok && !$("#tab-trash").classList.contains("hidden")) showTab("today");
  if (!isAdmin() && (!$("#tab-admin").classList.contains("hidden") || !$("#tab-stats").classList.contains("hidden"))) showTab("today");
  if (!ok) { stopData(); renderPending(); return; }
  if (!$("#visitDate").value) $("#visitDate").value = defaultVisitDate();
  if (!$("#visitFilterDate").dataset.init) { $("#visitFilterDate").value = tomorrow(); $("#visitFilterDate").dataset.init = "1"; }
  if (!dataLoaded) { dataLoaded = true; subscribe(); }
  if (isAdmin()) renderMembers();
}

/* ---------- データ購読 ---------- */
// ゴミ箱に入ったもの（trashedAt あり）は、画面に出すデータから外してゴミ箱へ
function setReports(all) {
  reports = all.filter((r) => !isTrashed(r));
  trashReports = all.filter(isTrashed);
  renderTrash(); purgeExpiredTrash();
}
function setVisits(all) {
  mlAllVisits = all.filter((v) => !isTrashed(v));
  visitsLoaded = true;
  if (storeInfoWait && mlAllVisits.length) setTimeout(syncStoreInfo, 0);
  visits = mlAllVisits.filter((v) => !isLaterVisit(v) && !isNgVisit(v)); // 後で訪問（ml_later）・訪問NG（ml_ng）は完了報告の画面（予定・訪問リスト・集計）に出さない
  trashVisits = all.filter(isTrashed);
  renderTrash(); purgeExpiredTrash(); renderNg();
}
// データが更新された時は、いま見えているタブの一覧だけを描き直す（見えていないタブは、開いた時に描く＝showTab）
function renderLists() {
  const visible = (n) => { const el = document.getElementById(`tab-${n}`); return !!el && !el.classList.contains("hidden"); };
  if (visible("list")) renderList();
  if (visible("visits")) renderVisitList();
}
function subscribe() {
  for (const [key, def] of Object.entries(FORMATS)) {
    unsubs.push(onSnapshot(doc(db, "settings", def.doc), (snap) => {
      const data = snap.exists() ? snap.data() : null;
      formats[key] = data && Array.isArray(data.fields) && data.fields.length ? data.fields : clone(def.fields);
      if (key === "report") { reportPhotoAdded = !!(data && data.photoFieldAdded); reportWealthAdded = !!(data && data.wealthFieldAdded); reportExplainAdded = !!(data && data.explainTimeFieldAdded); reportVisitDateAdded = !!(data && data.visitDateFieldAdded); }
      normalizeFormat(key);
      if (key === "visit") { visitAutoAdded = !!(data && data.autoFieldsAdded); addAutoVisitFields(); }
      if (key === "report") { syncCases(); renderReportForm(); }
      if (key === "visit") { if (!editingVisitId) renderVisitRows(); renderVisitList(); }
      if (isAdmin()) { drafts[key] = clone(formats[key]); if (key === adminSection) renderFieldEditor(); }
    }, (err) => showBanner(err, "フォーマットの読み込み")));
  }

  subscribeMe();
  watchData();
  restoreDrafts();
  loadDemoUrls();
  setTimeout(resendDemos, 4000);   // 起動時に、未送信・取りこぼしの依頼を送り直す
}

// 報告・訪問・利用申請の見張り。引っ張って更新の時に、張り直して（止まっていた見張りも含めて）サーバーから読み直せるよう、別にしてある
let dataUnsubs = [];
function watchData() {
  dataUnsubs.forEach((u) => u()); dataUnsubs = [];
  const add = (u) => dataUnsubs.push(u);
  add(onSnapshot(query(collection(db, "reports"), orderBy("createdAt", "desc")), (snap) => {
    setReports(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    renderLists();
    renderAllExtras();
    window.dispatchEvent(new Event("dc-visits-changed")); // 報告だけ残った店も提案から外すため、マップリストの画面も読み直す
  }, (err) => showBanner(err, "報告一覧の読み込み")));

  add(onSnapshot(query(collection(db, "visits"), orderBy("createdAt", "desc")), (snap) => {
    setVisits(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    migrateLaterFromLocal();
    applyDemoUrls();
    renderLists();
    renderAllExtras();
    window.dispatchEvent(new Event("dc-visits-changed")); // マップリストの画面も、同じ訪問リストを読み直す
  }, (err) => showBanner(err, "訪問リストの読み込み")));

  if (isAdmin()) {
    add(onSnapshot(collection(db, "accessRequests"), (snap) => {
      accessRequests = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderMembers();
    }, (err) => showBanner(err, "利用申請の読み込み")));
  }
}

/* フォーマットの整え：
   - 次回アクションは固定項目なし（ほかと同じく自由に編集）
   - 完了報告には「案件番号」欄（固定）を必ず先頭付近に置く */
/* マップから読み取る項目（地域・住所など）を、保存済みの訪問フォーマットにも追加する。
   管理者が一度フォーマットを保存した後（autoFieldsAdded）は、削除した項目を勝手に戻さない */
let visitAutoAdded = false;
function addAutoVisitFields() {
  if (visitAutoAdded) return;
  const have = new Set(formats.visit.map((f) => f.id));
  const autos = FORMATS.visit.fields.filter((f) => f.auto && !have.has(f.id));
  if (!autos.length) return;
  const at = formats.visit.findIndex((f) => f.id === "shopName");
  formats.visit.splice(at >= 0 ? at + 1 : formats.visit.length, 0, ...clone(autos));
  if (!have.has("mapsUrl")) formats.visit.unshift(clone(FORMATS.visit.fields[0]));
}

let reportPhotoAdded = false;
let reportWealthAdded = false;
let reportExplainAdded = false;
let reportVisitDateAdded = false;
/* 訪問日の項目（完了報告）。保存済みのフォーマットにも、一度だけ「訪問先」の次に入れる */
/* 説明時間の項目（項目名に「説明時間」を含むもの）。値は「分」 */
const explainItemOf = (items) => (items || []).find((i) => (i.id === "explainTime" || /説明時間/.test(i.label || "")) && i.value);
// サービスの必要性（ラベルで探す。報告に保存された項目名と値をそのまま使う）
const needItemOf = (items) => (items || []).find((i) => /必要性/.test(i.label || "") && i.value);
// 2行目に入る短さにする（意味は変えない。「詳細を表示」の文はそのまま）。備考の（…）はそのまま残す
const NEED_SHORT = [["上記に当てはまらない", "その他"], ["以前別の会社に依頼して使用したがやめた", "以前利用・解約"], ["既存のサービスで満足している", "既存で満足"], ["これ以上の集客を求めていない", "集客不要"], ["予算がない", "予算なし"]];
// 報告カードの受付日時の短い表示（例：2026-11-25T10:30 → 11/25 10:30）。年は一覧では省く。値は変えない
const shortReceived = (s) => { const m = /^\d{4}-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/.exec(String(s)); return m ? `${Number(m[1])}/${Number(m[2])} ${m[3]}` : String(s).replace("T", " "); };
const needShort = (v) => { const s = String(v); const hit = NEED_SHORT.find(([long]) => s.startsWith(long)); return hit ? hit[1] + s.slice(hit[0].length) : s; };
function normalizeFormat(key) {
  if (key === "report") { // 「資力」は「資金力」に名前を変更
    formats.report.forEach((f) => { if (f.id === "wealth" && /資力/.test(f.label || "")) f.label = f.label.replace(/資力/g, "資金力"); });
  }
  if (key === "report" && !reportExplainAdded && !formats.report.some((f) => f.id === "explainTime" || /説明時間/.test(f.label || ""))) {
    const at = formats.report.findIndex((f) => f.id === "wealth");
    formats.report.splice(at >= 0 ? at + 1 : formats.report.length, 0, clone(FORMATS.report.fields.find((f) => f.id === "explainTime")));
  }
  if (key === "visit") { // 「Googleの評価」は、今は Google を呼ばず常に空なので、保存済みのフォーマットからも外す（入れ済みの値は訪問の中に残る）
    formats.visit = formats.visit.filter((f) => f.id !== "rating");
  }
  if (key === "visit" && !formats.visit.some((f) => f.id === "specFrom")) { // 時間指定（何時から・何時まで）：保存済みのフォーマットにも足す
    const at = formats.visit.findIndex((f) => f.id === "visitTime" || f.type === "time");
    formats.visit.splice(at >= 0 ? at + 1 : formats.visit.length, 0, ...["specFrom", "specTo"].map((id) => clone(FORMATS.visit.fields.find((f) => f.id === id))));
  }
  if (key === "visit") { // 店舗情報（定休日・特徴）：書き戻しの受け皿。保存済みのフォーマットにも、住所の次に足す
    ["regularHoliday", "features"].forEach((id) => {
      if (formats.visit.some((f) => f.id === id)) return;
      const at = formats.visit.findIndex((f) => f.id === "address");
      formats.visit.splice(at >= 0 ? at + 1 : formats.visit.length, 0, clone(FORMATS.visit.fields.find((f) => f.id === id)));
    });
  }
  if (key === "visit") formats.visit.forEach((f) => { if (f.type === "time") f.required = false; }); // 訪問予定時刻は必須にしない（空でも保存できる。時刻なしの訪問は「時間未定」として扱う）
  if (key === "visit") { // 業種は「飲食店・美容院…」から選ぶ形に
    const c = formats.visit.find((f) => f.id === "category" || /^業種$/.test(f.label || ""));
    if (c) { c.type = "select"; c.options = [...INDUSTRIES]; }
  }
  if (key === "report" && !reportVisitDateAdded && !formats.report.some((f) => f.id === "visitDate")) {
    const at = formats.report.findIndex((f) => f.id === "visitTo");
    formats.report.splice(at >= 0 ? at + 1 : formats.report.length, 0, clone(FORMATS.report.fields.find((f) => f.id === "visitDate")));
  }
  if (key === "report" && !reportPhotoAdded && !formats.report.some((f) => f.type === "photo")) {
    formats.report.push({ id: "photos", label: "写真", type: "photo", required: false });
  }
  if (key === "report" && !reportWealthAdded && !formats.report.some((f) => f.id === "wealth")) {
    const at = formats.report.findIndex((f) => f.id === "result");
    formats.report.splice(at >= 0 ? at + 1 : formats.report.length, 0, clone(FORMATS.report.fields.find((f) => f.id === "wealth")));
  }
  if (key === "report") {
    const f = formats.report.find((x) => x.type === "caseNo" || x.id === "caseNo");
    if (!f) formats.report.unshift(clone(FORMATS.report.fields[0]));
    else Object.assign(f, { type: "caseNo", locked: true });
  }
}

/* ---------- 自分の名前（担当者名の自動入力） ---------- */
let myName = "";
let myOrder = []; // 訪問リストの「手動の並び順」（自分用）
function subscribeMe() {
  unsubs.push(onSnapshot(doc(db, "users", currentUser.uid), (snap) => {
    myName = (snap.exists() && snap.data().name) || "";
    myOrder = (snap.exists() && Array.isArray(snap.data().visitOrder)) ? snap.data().visitOrder : [];
    $("#myNameLabel").innerHTML = ic("user") + `<span>${esc(myName || "名前を設定")}</span>`;
    renderVisitList();
    renderList();
    renderAllExtras();
    // 開いている入力欄で、まだ何も書いていない担当者名に反映
    document.querySelectorAll('[data-field-id="personName"]').forEach((el) => { if (!el.value && myName) el.value = myName; });
    makerApplyStaff();
    document.querySelectorAll("input[data-fix-name]").forEach((cb) => {
      const v = cb.closest(".person-wrap")?.querySelector("input[data-field-id]")?.value.trim();
      cb.checked = !!myName && v === myName;
    });
  }));
}
async function saveMyName(name) {
  await setDoc(doc(db, "users", currentUser.uid), { name, email: currentUser.email, updatedAt: serverTimestamp() }, { merge: true });
}
$("#myNameLabel").addEventListener("click", () => {
  setMenu(false);
  $("#namePanel").classList.toggle("hidden");
  $("#myNameInput").value = myName;
  $("#myNameInput").focus();
});
$("#saveMyName").addEventListener("click", async () => {
  try {
    await saveMyName($("#myNameInput").value.trim());
    $("#namePanel").classList.add("hidden");
    toast($("#myNameInput").value.trim() ? "名前を固定しました（次回から自動入力）" : "名前の固定を外しました");
  } catch (err) { showBanner(err, "名前の保存"); }
});
$("#cancelMyName").addEventListener("click", () => $("#namePanel").classList.add("hidden"));
document.addEventListener("change", async (e) => {
  const cb = e.target.closest("input[data-fix-name]");
  if (!cb) return;
  const v = cb.closest(".person-wrap")?.querySelector("input[data-field-id]")?.value.trim() || "";
  if (cb.checked && !v) { cb.checked = false; toast("先に担当者名を入力してください"); return; }
  try {
    await saveMyName(cb.checked ? v : "");
    toast(cb.checked ? `「${v}」を固定しました（次回から自動入力）` : "名前の固定を外しました");
  } catch (err) { showBanner(err, "名前の保存"); }
});

/* ---------- タブ ---------- */
/* 予定などの「報告する」から開いた報告は、保存したら元の画面（予定など）に戻す。報告一覧には飛ばない */
let reportReturnTab = null;
const TAB_NAMES = ["home", "today", "later", "ng", "list", "form", "visits", "stats", "admin", "about", "trash", "docs", "materials", "hearings"];
const currentTabName = () => TAB_NAMES.find((n) => { const el = document.getElementById(`tab-${n}`); return el && !el.classList.contains("hidden"); }) || null;
// 移動の履歴（左端スワイプで「直前に開いていた画面」へ戻すため）。いま見ているタブと、その前に見ていたタブを覚える
let curTabName = "home";
const tabHist = [];
window.dcPrevScreen = () => {
  const ok = (n) => n && n !== "docs" && !!document.getElementById("tab-" + n);
  if (ok(window.dcViewerFrom)) return window.dcViewerFrom;
  for (let i = tabHist.length - 1; i >= 0; i--) if (ok(tabHist[i]) && tabHist[i] !== curTabName) return tabHist[i];
  return "home"; // 履歴が無いときはホーム
};
function showTab(name) {
  if (name === "docs") window.dcViewerFrom = curTabName; // メーカー（全画面ビューア）を開く直前にいた画面
  if (name === "docs" && window.dcOpenMaker && window.dcOpenMaker()) return;   // 請求書・領収書メーカーは、他の資料と同じ全画面ビューアで開く
  if ((name === "stats" || name === "admin") && !isAdmin()) name = "today"; // 集計・管理は管理者のみ
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  document.querySelectorAll("[data-menu-tab]").forEach((b) => b.classList.toggle("current", b.dataset.menuTab === name));
  TAB_NAMES.forEach((n) => $(`#tab-${n}`)?.classList.toggle("hidden", n !== name));
  if (name === "home") renderHome();
  if (name === "today") renderToday();
  if (name === "later") renderLater();
  if (name === "ng") renderNg();
  if (name === "list") renderList();
  if (name === "visits") renderVisitList();
  if (name === "trash") { renderTrash(); purgeExpiredTrash(); }
  if (name === "hearings") loadHearings();
  if (name === "stats") renderStats();
  if (name === "docs") makerApplyCase();
  window.scrollTo(0, 0);
  document.querySelector(".tabs")?.classList.remove("hide");
  layoutNav(true);
  if (name !== curTabName) { tabHist.push(curTabName); if (tabHist.length > 30) tabHist.shift(); curTabName = name; }
}

/* ---------- 下のナビの輪郭（ピル＋選択タブの低い丘を1本のSVGパスで） ----------
   縁・塗り・内側の光は同じ輪郭を共有するので、縁のグラデーションは途切れず一周し、
   選んだタブの丘は棒に溶け込む。丘は低く幅広い（高さ約10px・裾は約2タブ分）。 */
const NAV_PAD = 24, NAV_H = 72, NAV_BUMP = 6.5;
let navCx = null, navAnim = null, navTarget = null;
const navReduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
function navOutline(W, cx, hw, bump = NAV_BUMP) {
  // 丘は左右同じ幅。端のタブでは、丘の裾をピル角の弧の上（上辺とほぼ同じ高さ）に載せ、切らない
  const top = NAV_PAD, bot = NAV_PAD + NAV_H, r = NAV_H / 2, peak = top - bump, mid = top + r;
  const f = (n) => Math.round(n * 10) / 10;
  const x0 = cx - hw, x1 = cx + hw;
  const arcY = (x) => (x >= r && x <= W - r) ? top : mid - Math.sqrt(r * r - Math.pow(x < r ? r - x : x - (W - r), 2));
  const y0 = arcY(x0), y1 = arcY(x1);
  const sx = x0 < r ? x0 : r, sy = x0 < r ? y0 : top;
  return `M ${f(sx)} ${f(sy)}` + (x0 > r ? ` L ${f(x0)} ${top}` : "")
    + ` C ${f(x0 + hw * .58)} ${f(y0)}, ${f(cx - hw * .4)} ${peak}, ${f(cx)} ${peak}`
    + ` C ${f(cx + hw * .4)} ${peak}, ${f(x1 - hw * .58)} ${f(y1)}, ${f(x1)} ${f(y1)}`
    + (x1 < W - r ? ` L ${W - r} ${top}` : "")
    + ` A ${r} ${r} 0 0 1 ${W - r} ${bot} L ${r} ${bot} A ${r} ${r} 0 0 1 ${f(sx)} ${f(sy)} Z`;
}
function drawNav(cx) {
  const nav = $("#mainNav"), active = nav.querySelector(".tab.active");
  const W = nav.clientWidth;
  if (!active || !W || !active.offsetWidth) return;
  // 頂点は選択タブの中心。裾は左右対称で、ピルの上辺の直線部分（丸い端の曲線の手前）に水平に接する。
  // 端のタブでは裾の幅を、丸い端の半径ぶんまでに収める（曲線の上に裾を載せると段差が出るため）
  const r = NAV_H / 2;
  const hw = Math.max(10, Math.min(34, cx - r, W - r - cx));
  const d = navOutline(W, cx, hw), set = (id, a) => { const e = $("#" + id); for (const k in a) e.setAttribute(k, a[k]); };
  ["navFill", "navRim", "navRimGlow", "navClipPath"].forEach((id) => set(id, { d }));
  set("navGlowIn", { cx, cy: NAV_PAD + 1, rx: hw * 1.35, ry: 24 });
  set("navBloom", { cx: W / 2, cy: NAV_PAD + NAV_H / 2, rx: W * .44, ry: 30 });
}
// 下のタブにない画面（右上メニューから開く集計・管理など）を開いているときは、丘のない平らな棒にする
function drawNavFlat() {
  const nav = $("#mainNav"), W = nav?.clientWidth;
  if (!W) return;
  const cx = W / 2, d = navOutline(W, cx, 30, 0), set = (id, a) => { const e = $("#" + id); for (const k in a) e.setAttribute(k, a[k]); };
  ["navFill", "navRim", "navRimGlow", "navClipPath"].forEach((id) => set(id, { d }));
  set("navGlowIn", { cx, cy: NAV_PAD + 1, rx: 0, ry: 0 });
  set("navBloom", { cx, cy: NAV_PAD + NAV_H / 2, rx: W * .44, ry: 30 });
}
function layoutNav(animate) {
  const nav = $("#mainNav"), active = nav?.querySelector(".tab.active");
  if (nav && !active && nav.offsetWidth) {
    if (navAnim) { cancelAnimationFrame(navAnim); navAnim = null; }
    navTarget = null; drawNavFlat(); return;
  }
  if (!active || !active.offsetWidth) return;
  const target = active.offsetLeft + active.offsetWidth / 2;
  if (navAnim && target === navTarget) return;
  navTarget = target;
  if (navCx === null || !animate || navReduce) {
    if (navAnim) { cancelAnimationFrame(navAnim); navAnim = null; }
    navCx = target; drawNav(target); return;
  }
  if (navAnim) cancelAnimationFrame(navAnim);
  const from = navCx, dur = 320; let start = null;
  const step = (ts) => {
    if (start === null) start = ts;
    const t = Math.min(1, (ts - start) / dur);
    // バネ：わずかに行き過ぎて、約250msで落ち着く
    const e = t >= 1 ? 1 : 1 - Math.exp(-7 * t) * Math.cos(8 * t);
    navCx = from + (target - from) * e;
    drawNav(navCx);
    if (t < 1) navAnim = requestAnimationFrame(step); else navAnim = null;
  };
  navAnim = requestAnimationFrame(step);
}
(() => {
  const nav = document.querySelector("#mainNav");
  if (!nav) return;
  const redraw = () => requestAnimationFrame(() => { navTarget = null; layoutNav(false); });
  if ("ResizeObserver" in window) new ResizeObserver(redraw).observe(nav);
  window.addEventListener("resize", redraw);
  // タブの出し入れ（完了報告とマップリストの切り替えなど）に合わせて引き直す
  new MutationObserver(() => requestAnimationFrame(() => layoutNav(true))).observe(nav, { attributes: true, attributeFilter: ["class"], subtree: true });
  redraw();
})();
// 入力中にキーボードが開いたら、ナビを一時的に隠す（入力欄が隠れないように）
(() => {
  const nav = document.querySelector("#mainNav");
  if (!nav) return;
  const isField = (el) => el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !/^(checkbox|radio|button|submit|file|range)$/.test(el.type || "");
  let kb = false;
  const set = (v) => { if (kb !== v) { kb = v; nav.classList.toggle("kb-hide", v); } };
  document.addEventListener("focusin", (e) => { if (isField(e.target)) set(true); });
  document.addEventListener("focusout", () => setTimeout(() => set(isField(document.activeElement)), 60));
  // visualViewport が縮んだ（キーボードが出た）ときも隠す
  if (window.visualViewport) {
    const vv = window.visualViewport;
    const check = () => { if (isField(document.activeElement)) set(vv.height < window.innerHeight - 120); else set(false); };
    vv.addEventListener("resize", check);
  }
})();
// 古い・低スペックの端末ではガラスのぼかしを使わず、半透明のベタ塗りにする
(() => {
  const weak = (navigator.deviceMemory && navigator.deviceMemory <= 2) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2)
    || (navigator.connection && navigator.connection.saveData);
  if (weak) document.documentElement.classList.add("lowfx");
})();
// 下にスクロールすると、下のタブと上のバーがゆっくり隠れる。少し（3px）上に動かすだけで、両方ゆっくり出る。
// 一番下に着いても下のタブは出さない。一番上では必ず出す。完了報告・マップリストの両方で同じ動き。
// 下のタブが隠れている間は、マップリストの「提案リストを作る」ボタンを下へずらす（--dock-drop）
(() => {
  const nav = document.querySelector(".tabs");
  const top = document.querySelector(".topbar");
  if (!nav) return;
  const SENS = 3; // 動きの大きさ（px）。これより大きく動いたら反応する
  let lastY = window.scrollY, ticking = false;
  window.addEventListener("scroll", () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      const y = Math.max(0, window.scrollY);
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const dy = y - lastY;
      // 上のバー：下へ動いたら隠し、上へ少しでも動いたら出す（一番上では出す）
      if (y < 24) top?.classList.remove("hide");
      else if (dy > SENS) top?.classList.add("hide");
      else if (dy < -SENS) top?.classList.remove("hide");
      // 下のタブ：同じ動き（一番上では出す。一番下に着いたときは今の状態のまま）
      if (y < 40) nav.classList.remove("hide");
      else if (y >= max - 4) { /* 一番下では今の状態のまま（出さない） */ }
      else if (dy > SENS) nav.classList.add("hide");
      else if (dy < -SENS) nav.classList.remove("hide");
      document.documentElement.style.setProperty("--dock-drop", nav.classList.contains("hide") ? "74px" : "0px");
      if (Math.abs(dy) > SENS) lastY = y;
      ticking = false;
    });
  }, { passive: true });
})();
document.querySelectorAll(".tab:not(.ml-tab)").forEach((t) => t.addEventListener("click", () => {
  if ((t.dataset.tab === "admin" || t.dataset.tab === "stats") && !isAdmin()) return;
  showTab(t.dataset.tab);
}));

/* ---------- 右上のメニュー（三本線）：タブへの移動・リンクのコピー・名前・ログアウト ---------- */
const menuBtn = $("#menuBtn");
const menuLayer = $("#menuLayer");
// 開いている間は後ろの画面を触れない（下の幕で覆い、ヘッダー・本体は inert にする）
function setMenu(open) {
  menuLayer.classList.toggle("open", open);
  menuLayer.setAttribute("aria-hidden", String(!open));
  menuBtn.setAttribute("aria-expanded", String(open));
  menuBtn.setAttribute("aria-label", open ? "メニューを閉じる" : "メニューを開く");
  menuBtn.innerHTML = ic(open ? "close" : "menu");
  document.body.classList.toggle("menu-open", open);
  document.querySelector("header.topbar")?.toggleAttribute("inert", open);
  document.querySelector("main")?.toggleAttribute("inert", open);
  if (open) placeMenuPanel();
}

// メニューの出し方：ボタンがいる端と反対の、画面の内側へ。ボタンに被らず、画面の中に収める（角は両方向とも内側）
function placeMenuPanel() {
  const panel = $("#menuPanel");
  if (!panel) return;
  const r = menuBtn.getBoundingClientRect();
  const W = innerWidth, H = innerHeight, G = 8, M = 8;   // G：ボタンとのすき間 / M：画面の端からの余白
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const pw = panel.offsetWidth, ph = panel.offsetHeight;
  const dl = cx, dr = W - cx, dt = cy, db = H - cy;      // 各端までの距離
  let left, top;
  if (Math.min(dl, dr) <= Math.min(dt, db)) {
    // 左右の端が近い：左右に出す（左端なら右側、右端なら左側）。上下は、ボタンの近い側にそろえる
    left = dl < dr ? r.right + G : r.left - G - pw;
    top = cy < H / 2 ? r.top : r.bottom - ph;
  } else {
    // 上下の端が近い：上下に出す（上端なら下、下端なら上）。左右は、ボタンの近い側にそろえる
    top = dt < db ? r.bottom + G : r.top - G - ph;
    left = cx < W / 2 ? r.left : r.right - pw;
  }
  left = Math.min(Math.max(left, M), W - pw - M);
  top = Math.min(Math.max(top, M), H - ph - M);
  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
  panel.style.right = "auto";
  panel.style.bottom = "auto";
}
window.addEventListener("resize", () => { if (menuLayer.classList.contains("open")) placeMenuPanel(); });
menuBtn.addEventListener("click", () => {
  if (menuBtn.dataset.justDragged) return; // 動かしたあとの離しは、メニューを開かない
  setMenu(!menuLayer.classList.contains("open"));
});

/* 三本線ボタンは、指で動かして画面の端（上・下・左・右）にくっつける。位置は端末に保存（完了報告・マップリストで同じ） */
const MENU_POS_KEY = "menuBtnPos";
const MENU_EDGE_M = 8;   // 端からの距離（px）
const MENU_SIZE = 44;    // ボタンの大きさ（px）
function menuPosLoad() {
  try {
    const v = JSON.parse(localStorage.getItem(MENU_POS_KEY) || "null");
    return v && ["top", "bottom", "left", "right"].includes(v.edge) && Number.isFinite(v.pos) ? v : null;
  } catch (e) { return null; }
}
function menuPosSave(v) {
  try { localStorage.setItem(MENU_POS_KEY, JSON.stringify(v)); } catch (e) { /* 保存できない端末では無視 */ }
}
// 保存された端と位置で、ボタンを置く（保存がなければ右上のまま）
function menuPosApply() {
  const v = menuPosLoad();
  const s = menuBtn.style;
  s.top = ""; s.bottom = ""; s.left = ""; s.right = "";
  // ヘッダーの右端にボタンがあるときだけ、右の空き（切り替えの右）を取る。端へ動かしたら空けない（切り替えは右端へ寄る）
  const f0 = v ? Math.min(Math.max(v.pos, 0), 1) : 0;
  const inHead = !v
    || (v.edge === "right" && MENU_EDGE_M + f0 * (innerHeight - MENU_SIZE - 2 * MENU_EDGE_M) < 72)
    || (v.edge === "top" && MENU_EDGE_M + f0 * (innerWidth - MENU_SIZE - 2 * MENU_EDGE_M) > innerWidth / 2);
  document.body.classList.toggle("menu-in-header", inHead);
  document.documentElement.style.setProperty("--menu-gutter", "64px"); // 右の端にあるボタンの分（ボタン＋すき間）
  if (!v) return;
  const f = Math.min(Math.max(v.pos, 0), 1);
  const alongX = Math.round(MENU_EDGE_M + f * (innerWidth - MENU_SIZE - 2 * MENU_EDGE_M));
  const alongY = Math.round(MENU_EDGE_M + f * (innerHeight - MENU_SIZE - 2 * MENU_EDGE_M));
  // 使わない辺も必ず auto にする（スタイルシートの既定の top・right が残ると、端に置けない）
  if (v.edge === "top") {
    s.top = `calc(${MENU_EDGE_M}px + env(safe-area-inset-top))`; s.bottom = "auto"; s.left = `${alongX}px`; s.right = "auto";
    // 上の端にあるボタンの左端まで、右の空きを取る（ボタンの下に切り替えが重ならないように）
    document.documentElement.style.setProperty("--menu-gutter", `${Math.max(64, innerWidth - alongX + MENU_EDGE_M)}px`);
  }
  else if (v.edge === "bottom") { s.bottom = `calc(${MENU_EDGE_M}px + env(safe-area-inset-bottom))`; s.top = "auto"; s.left = `${alongX}px`; s.right = "auto"; }
  else if (v.edge === "left") { s.left = `${MENU_EDGE_M}px`; s.right = "auto"; s.top = `${alongY}px`; s.bottom = "auto"; }
  else { s.right = `${MENU_EDGE_M}px`; s.left = "auto"; s.top = `${alongY}px`; s.bottom = "auto"; }
}
let menuDrag = null;
// 動かしている間は、画面全体で指を追う（ボタンの外へ速く出ても、離した所まで続ける）
function menuDragUpEv(e) { menuDragEnd(e, false); }
function menuDragCancelEv(e) { menuDragEnd(e, true); }
menuBtn.addEventListener("pointerdown", (e) => {
  if (e.button !== undefined && e.button !== 0) return;
  menuDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  window.addEventListener("pointermove", menuDragMove);
  window.addEventListener("pointerup", menuDragUpEv);
  window.addEventListener("pointercancel", menuDragCancelEv);
});
function menuDragMove(e) {
  if (!menuDrag || menuDrag.id !== e.pointerId) return;
  if (!menuDrag.moved && Math.hypot(e.clientX - menuDrag.x, e.clientY - menuDrag.y) < 8) return;   // 少し動いたら、ドラッグ
  menuDrag.moved = true;
  menuBtn.setPointerCapture?.(e.pointerId);   // 速く動かしても、指の動きを離さない
  menuBtn.classList.add("dragging");
  const x = Math.min(Math.max(e.clientX - MENU_SIZE / 2, 0), innerWidth - MENU_SIZE);
  const y = Math.min(Math.max(e.clientY - MENU_SIZE / 2, 0), innerHeight - MENU_SIZE);
  menuBtn.style.top = `${Math.round(y)}px`; menuBtn.style.left = `${Math.round(x)}px`;
  menuBtn.style.right = "auto"; menuBtn.style.bottom = "auto";
}
function menuDragEnd(e, cancel) {
  if (!menuDrag || menuDrag.id !== e.pointerId) return;
  const moved = menuDrag.moved;
  menuDrag = null;
  window.removeEventListener("pointermove", menuDragMove);
  window.removeEventListener("pointerup", menuDragUpEv);
  window.removeEventListener("pointercancel", menuDragCancelEv);
  menuBtn.classList.remove("dragging");
  if (!moved || cancel) { menuPosApply(); return; }
  // 離した場所から、一番近い端を選ぶ（その端の上の位置は、離した場所に合わせる）
  const cx = e.clientX, cy = e.clientY;
  const dist = { top: cy, bottom: innerHeight - cy, left: cx, right: innerWidth - cx };
  const edge = Object.keys(dist).reduce((a, k) => (dist[k] < dist[a] ? k : a), "top");
  const pos = edge === "top" || edge === "bottom" ? cx / innerWidth : cy / innerHeight;
  menuPosSave({ edge, pos: Math.min(Math.max(pos, 0), 1) });
  menuPosApply();
  menuBtn.dataset.justDragged = "1";
  setTimeout(() => { delete menuBtn.dataset.justDragged; }, 300);
}
window.addEventListener("resize", menuPosApply);
menuPosApply();
$("#menuScrim").addEventListener("click", () => setMenu(false));
// 外のアプリへのリンク（新しいタブで開く）をタップしたら、メニューを閉じる
document.querySelectorAll("a.menu-item").forEach((a) => a.addEventListener("click", () => setMenu(false)));
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && menuLayer.classList.contains("open")) setMenu(false); });
document.querySelectorAll("[data-menu-tab]").forEach((b) => b.addEventListener("click", () => {
  setMenu(false);
  const name = b.dataset.menuTab;
  if ((name === "admin" || name === "stats") && !isAdmin()) return; // 集計・管理は管理者のみ
  if (curApp === "ml") { dcTabName = name; window.dcSwitchApp("dc"); return; } // ゴミ箱はマップリストからも開ける（完了報告の画面で開く）
  showTab(name);
}));

/* ---------- 項目の入力欄・表示・チェック（共通） ---------- */
function fieldInput(f, value = "") {
  const attrs = `data-field-id="${esc(f.id)}"${f.required ? " required" : ""}`;
  switch (f.type) {
    case "textarea": return `<textarea ${attrs} rows="3">${esc(value)}</textarea>`;
    case "select": {
      const list = (f.options || []).slice();
      if (value && !list.includes(value)) list.push(value); // 以前に入れた値も消えないように残す
      const opts = list.map((o) => `<option value="${esc(o)}"${o === value ? " selected" : ""}>${esc(o)}</option>`).join("");
      return `<select ${attrs}><option value="">選択してください</option>${opts}</select>`;
    }
    case "url": return `<input type="url" ${attrs} placeholder="https://..." value="${esc(value)}">`;
    case "maps": return `<input type="url" ${attrs} placeholder="https://maps.app.goo.gl/… または https://www.google.com/maps/…" value="${esc(value)}">
      <div class="btn-row">
        <button class="btn small" type="button" data-copy-field="url">URLをコピー</button>
      </div>`;
    case "date": return `<input type="date" ${attrs} value="${esc(value)}">`;
    case "datetime": return `<input type="datetime-local" ${attrs} value="${esc(value)}">`;
    case "time": case "timespec": { // timespec：店が指定した時間帯（何時から・何時まで）。訪問予定時刻（type "time"）とは別の項目
      // 時刻はアラームのように回して選ぶ（10分刻み）。値は並び替えのため "09:30" の形で保存
      const cur = snap10(value);
      return `<span class="time-field"><input type="hidden" ${attrs} value="${esc(cur)}"><button type="button" class="time-btn${cur ? "" : " empty-val"}" data-timepick="${esc(f.label || "時間を選ぶ")}">${cur ? esc(fmtHour(cur)) : "時間を選ぶ"}</button></span>`;
    }
    case "number": return `<input type="number" ${attrs} value="${esc(value)}">`;
    case "tel": return `<input type="tel" ${attrs} value="${esc(value)}">`;
    case "caseNo": return `<input type="text" ${attrs} list="caseNoList" placeholder="例：A001（訪問リストの番号）" value="${esc(value)}" autocomplete="off">
      <span class="case-hit hint"></span>`;
    case "photo": {
      const ids = String(value || "").split(",").filter(Boolean);
      return `<span class="photo-field"><input type="hidden" ${attrs} value="${esc(ids.join(","))}">
        <span class="ph-list">${photoThumbs(ids, true)}</span>
        <span class="btn small ph-add">${ic("camera")}写真を追加<input type="file" accept="image/*" multiple data-photo-input></span>
        <span class="ph-status hint"></span></span>`;
    }
    default: return `<input type="text" ${attrs} value="${esc(value)}">`;
  }
}

function fieldsHtml(fields, values = {}, autoIds = null) {
  return fields.map((f) => {
    let v = values[f.id];
    // 担当者名：まだ何も入れていない新しい欄には、固定した自分の名前を入れておく
    if (f.id === "personName" && v === undefined) v = myName;
    v = v ?? "";
    const fix = f.id === "personName" ? `
      <label class="check fix-name"><input type="checkbox" data-fix-name${myName && v === myName ? " checked" : ""}> この名前を自分の名前として固定する（次回から自動入力・あとで変更できます）</label>` : "";
    const auto = autoIds && autoIds(f) ? '<span class="auto-tag">自動入力</span>' : "";
    return `<div class="${f.id === "personName" ? "person-wrap" : "field-wrap"}"><label>${esc(f.label)} ${f.required ? '<span class="req">必須</span>' : ""}${auto}
      ${fieldInput(f, v)}
    </label>${fix}</div>`;
  }).join("");
}

/* 案件番号を入れたら、翌日訪問リストの情報で空欄を自動入力 */
const norm = (s) => String(s || "").trim().toUpperCase().replace(/[－ー−]/g, "-").replace(/[０-９Ａ-Ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
function fillFromCaseNo(input) {
  const card = input.closest(".case-card");
  const hit = input.parentElement.querySelector(".case-hit");
  const key = norm(input.value);
  const v = key && visits.find((x) => norm(x.caseNo) === key);
  if (!v) { if (hit) hit.textContent = key ? "この番号の訪問先は見つかりません" : ""; return; }
  if (input.value !== v.caseNo) input.value = v.caseNo;
  const src = v.items || [];
  const byId = Object.fromEntries(src.map((i) => [i.id, i.value]));
  const byLabel = Object.fromEntries(src.map((i) => [i.label, i.value]));
  const shop = byId.shopName || src.find((i) => i.type === "text" && i.value)?.value || "";
  const extra = { visitTo: shop, caseName: shop, demoUrl: v.demoUrl || "", visitDate: v.visitDate || "" };
  let filled = 0;
  const put = (el, val) => { if (el && !el.value && val) { el.value = val; filled++; } };
  card?.querySelectorAll(".case-fields [data-field-id]").forEach((el) => {
    const id = el.dataset.fieldId;
    if (id === "caseNo") return;
    const label = formats.report.find((f) => f.id === id)?.label;
    put(el, byId[id] ?? byLabel[label] ?? extra[id]);
  });
  if (hit) hit.textContent = `${fmtDateJa(v.visitDate)}訪問予定「${shop}」の情報を${filled ? `${filled}項目入れました` : "確認しました（空欄はありません）"}`;
}
document.addEventListener("change", (e) => {
  const el = e.target.closest('#reportCases [data-field-id]');
  if (el && formats.report.find((f) => f.id === el.dataset.fieldId)?.type === "caseNo") fillFromCaseNo(el);
});
document.addEventListener("input", (e) => {
  const el = e.target.closest('#reportCases [data-field-id]');
  if (!el || formats.report.find((f) => f.id === el.dataset.fieldId)?.type !== "caseNo") return;
  if (visits.some((x) => norm(x.caseNo) === norm(el.value))) fillFromCaseNo(el);
});

/* 入力欄の中の「URLをコピー」 */
document.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-copy-field]");
  if (!btn) return;
  const url = (btn.closest("label")?.querySelector("input")?.value || "").trim();
  if (!url) { toast("GoogleマップのURLを入力してください"); return; }
  copyText(url);
});

function collectItems(container, fields) {
  return fields.map((f) => {
    const el = container.querySelector(`[data-field-id="${CSS.escape(f.id)}"]`);
    const value = (el?.value || "").trim();
    const o = { id: f.id, label: f.label, type: f.type, value };
    // 自動取得・要確認の印は引き継ぐ。人が値を変えたら「手入力」にする
    if (el?.dataset.src) {
      let pin, prev; try { pin = el.dataset.pin ? JSON.parse(el.dataset.pin) : undefined; prev = el.dataset.prev ? JSON.parse(el.dataset.prev) : undefined; } catch { /* 読めない控えは捨てる */ }
      Object.assign(o, carryMark({ value: el.dataset.orig || "", src: el.dataset.src, srcUrl: el.dataset.srcUrl, suggest: el.dataset.suggest, suggestUrl: el.dataset.suggestUrl, pin, prev }, value));
    }
    return o;
  });
}
/* 項目の印を、入力欄に覚えさせる（編集画面）。値が変わったら印の表示は消える */
function setMarkDataset(el, it) {
  if (!el || !it?.src) return;
  el.dataset.src = it.src; el.dataset.orig = String(it.value || "").trim();
  for (const k of ["srcUrl", "suggest", "suggestUrl"]) if (it[k]) el.dataset[k] = it[k];
  if (it.pin) el.dataset.pin = JSON.stringify(it.pin);
  if (it.prev) el.dataset.prev = JSON.stringify(it.prev);
  const label = el.closest("label");
  if (!label || !markText(it)) return;
  const m = document.createElement("span");
  m.className = `src-mark ${it.src}`; m.textContent = markText(it);
  label.insertBefore(m, el);
  if (it.src === "check" && it.suggest) {
    const s = document.createElement("span");
    s.className = "lookup-status src-suggest"; s.textContent = `調べた住所：${it.suggest}（違っていれば、このままで大丈夫です）`;
    label.appendChild(s);
  }
}
document.addEventListener("input", (e) => {
  const el = e.target.closest("#visitRows [data-src]");
  if (!el || el.value.trim() === el.dataset.orig) return;
  el.closest("label")?.querySelectorAll(".src-mark, .src-suggest").forEach((n) => n.remove());
});

function validateItems(fields, items, prefix = "") {
  for (const f of fields) {
    const v = items.find((i) => i.id === f.id)?.value || "";
    if (f.required && !v) return `${prefix}「${f.label}」を入力してください。`;
    if (f.type === "url" && v && !/^https?:\/\//i.test(v)) return `${prefix}「${f.label}」は https:// から始まるURLを入力してください。`;
    if (f.type === "maps" && v && !MAPS_REGEX.test(v)) return `${prefix}「${f.label}」はGoogleマップのURL（短縮URLの maps.app.goo.gl か、長いURLの google.com/maps）を貼り付けてください。`;
  }
  return "";
}

function valueHtml(i) {
  if (i.type === "url") {
    const label = i.id === "demoUrl" ? "デモサイトを開く" : "開く";
    return `<a href="${esc(i.value)}" target="_blank" rel="noopener">${esc(i.value)}</a>
      <div class="btn-row">
        <a class="btn small" href="${esc(i.value)}" target="_blank" rel="noopener">${label}</a>
        <button class="btn small" type="button" data-copy="${esc(i.value)}">URLをコピー</button>
      </div>`;
  }
  if (i.type === "maps") {
    return `<a href="${esc(i.value)}" target="_blank" rel="noopener">${esc(i.value)}</a>
      <div class="btn-row">
        <button class="btn small" type="button" data-copy="${esc(i.value)}">URLをコピー</button>
      </div>`;
  }
  if (i.type === "photo") return `<span class="ph-list">${photoThumbs(String(i.value).split(","))}</span>`;
  if (i.type === "datetime") return esc(i.value.replace("T", " "));
  if (i.type === "time") return esc(fmtHour(i.value));
  if (i.type === "date") return esc(fmtDateJa(i.value));
  return esc(i.value) + srcMarkHtml(i);
}
/* 自動取得・要確認の印（出典URLがあれば「出典」で開く） */
function srcMarkHtml(i) {
  const t = markText(i);
  if (!t) return "";
  const link = i.src === "auto" && i.srcUrl && /^https:\/\//.test(i.srcUrl) ? ` <a class="src-link" href="${esc(i.srcUrl)}" target="_blank" rel="noopener">出典</a>` : "";
  const sug = i.src === "check" && i.suggest ? `<span class="src-suggest">調べた住所：${esc(i.suggest)}</span>` : "";
  const prev = i.id === "address" && Array.isArray(i.prev) && i.prev.length ? `<span class="src-suggest">置き換える前の住所：${esc(i.prev[i.prev.length - 1].value)}</span>` : "";
  return ` <span class="src-mark ${esc(i.src)}">${t}</span>${link}${sug}${prev}`;
}

const itemsDl = (items) => {
  const filled = items.filter((i) => i.value);
  return filled.length ? `<dl class="report-items">${filled.map((i) => `<dt>${esc(i.label)}</dt><dd>${valueHtml(i)}</dd>`).join("")}</dl>` : "";
};

/* 訪問カードの項目：GoogleマップのURLは文字では出さず、「MapURLをコピー」だけを担当者名の行の右に置く
   （担当者名がないときは、項目の先頭にボタンだけ置く） */
const visitItemsDl = (items) => {
  const maps = items.find((i) => i.type === "maps" && i.value)?.value || "";
  const shown = items.filter((i) => i.type !== "maps" && i.value);
  const copy = maps ? `<button class="btn small" type="button" data-copy="${esc(maps)}">MapURLをコピー</button>` : "";
  const hasPerson = shown.some((i) => i.id === "personName");
  if (!shown.length && !copy) return "";
  const rows = shown.map((i) => i.id === "personName" && copy
    ? `<dt>${esc(i.label)}</dt><dd class="with-btn"><span>${valueHtml(i)}</span>${copy}</dd>`
    : `<dt>${esc(i.label)}</dt><dd>${valueHtml(i)}</dd>`).join("");
  return `<dl class="report-items">${!hasPerson && copy ? `<dd class="with-btn only-btn">${copy}</dd>` : ""}${rows}</dl>`;
};

/* ---------- 完了報告フォーム ---------- */
/* 1回の完了報告に複数の案件を入れられる（作成者が「＋ 別の案件を追加」で増やす）。
   保存時は案件ごとに1件の報告として登録する */
let reportCases = [{ v: {} }];

function syncCases() {
  const cards = document.querySelectorAll("#reportCases .case-card");
  if (!cards.length) return;
  reportCases = [...cards].map((c) => ({
    v: toValues(collectItems(c.querySelector(".case-fields"), formats.report))
  }));
}

function renderReportForm() {
  if (!reportCases.length) reportCases = [{ v: {} }];
  const many = reportCases.length > 1;
  $("#reportCases").innerHTML = reportCases.map((c, idx) => `
    <div class="case-card${many ? " multi" : ""}" data-case="${idx}">
      ${many ? `<div class="row-card-head"><span>案件 ${idx + 1}</span>
        <button class="btn small danger" type="button" data-remove-case="${idx}">この案件を削除</button></div>` : ""}
      <div class="case-fields">${fieldsHtml(formats.report, c.v)}</div>
    </div>`).join("");
  $("#addCase").classList.toggle("hidden", !!editingId);
  $("#caseHint").classList.toggle("hidden", !!editingId);
  $("#saveReport").textContent = editingId ? "更新する" : (many ? `${reportCases.length}件まとめて保存` : "保存する");
}

$("#addCase").addEventListener("click", () => {
  syncCases();
  reportCases.push({ v: {} });
  renderReportForm();
  const cards = document.querySelectorAll("#reportCases .case-card");
  cards[cards.length - 1]?.scrollIntoView({ behavior: "smooth", block: "start" });
});

$("#reportCases").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-remove-case]");
  if (!btn) return;
  syncCases();
  // 外す案件で撮ったばかり（まだ保存していない）写真は、写真のデータも消す
  const gone = Object.entries(reportCases[Number(btn.dataset.removeCase)]?.v || {}).flatMap(([, x]) => String(x || "").split(",")).filter((id) => photosAddedInForm.has(id));
  gone.forEach((id) => photosAddedInForm.delete(id));
  if (gone.length) deletePhotos(gone);
  reportCases.splice(Number(btn.dataset.removeCase), 1);
  renderReportForm();
});

function resetForm() {
  editingId = null;
  // 保存せずに入力をやめた時：入力中に撮った写真は、どの報告にも入らないので写真のデータも消す（保存成功時は先に空にしてあるので消えない）
  if (photosAddedInForm.size) { deletePhotos([...photosAddedInForm]); photosAddedInForm.clear(); }
  reportReturnTab = null;
  reportCases = [{ v: {} }];
  $("#formTitle").textContent = "完了報告";
  $("#cancelEdit").classList.add("hidden");
  clearError($("#formError"));
  renderReportForm();
}

$("#cancelEdit").addEventListener("click", () => { const back = reportReturnTab; resetForm(); showTab(back || "list"); });

$("#reportForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errEl = $("#formError");
  clearError(errEl);

  const cards = [...document.querySelectorAll("#reportCases .case-card")];
  let cases = cards.map((c) => ({
    items: collectItems(c.querySelector(".case-fields"), formats.report)
  }));
  const many = cases.length > 1;
  // 複数案件のとき、何も入力していない案件は保存しない
  const isBlank = (c) => !c.items.some((i) => i.value);
  const numbered = cases.map((c, i) => ({ ...c, no: i + 1 }));
  const targets = many ? numbered.filter((c) => !isBlank(c)) : numbered;
  if (!targets.length) { errEl.textContent = "案件を1件以上入力してください。"; return; }

  for (const c of targets) {
    const pre = many ? `案件${c.no}の` : "";
    const err = validateItems(formats.report, c.items, pre);
    if (err) { errEl.textContent = err; return; }
  }

  $("#saveReport").disabled = true;
  try {
    if (editingId) {
      const c = targets[0];
      const prevR = reports.find((x) => x.id === editingId);
      // 次回アクションは入力しなくなった。過去の報告に残っている次回アクションの値は、ここでは書き換えない
      await updateDoc(doc(db, "reports", editingId), {
        items: c.items,
        ...naKeepFields(prevR),
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.email
      });
      if (prevR) {
        const prevItems = clone(prevR.items || []);
        let undone = false;
        toastUndo("更新しました", async () => { undone = true; await updateDoc(doc(db, "reports", prevR.id), { items: prevItems, ...naKeepFields(prevR), updatedAt: serverTimestamp(), updatedBy: currentUser.email }); });
        // 編集で外した写真は、「元に戻す」の時間（8秒）が過ぎてから消す
        const keep = new Set(photoIdsOf(c.items));
        const gone = photoIdsOf(prevItems).filter((id) => !keep.has(id));
        if (gone.length) setTimeout(() => { if (!undone) deletePhotos(gone); }, 8000);
      } else toast("更新しました");
    } else {
      const batch = writeBatch(db);
      targets.forEach((c) => {
        batch.set(doc(collection(db, "reports")), {
          items: c.items,
          nextActionItems: naKeepFields({}).nextActionItems,
          authorUid: currentUser.uid,
          authorEmail: currentUser.email,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      });
      const st = await settleOrQueue(batch.commit());
      if (st === "queued") toast("電波が弱いため、端末に保存しました。つながると自動で送られます");
      else toast(targets.length > 1 ? `${targets.length}件の案件を保存しました` : "保存しました");
      store.del("report");
    }
    const back = reportReturnTab;
    photosAddedInForm.clear(); // 保存できた写真は報告のものになったので、消さない
    resetForm();
    showTab(back || "list");
  } catch (err2) {
    showError(errEl, err2, editingId ? "完了報告の更新" : "完了報告の保存");
  } finally {
    $("#saveReport").disabled = false;
  }
});

/* 以前の形式（nextAction）で保存された報告も表示・編集できるようにする */
function naItemsOf(r) {
  if (Array.isArray(r.nextActionItems)) return r.nextActionItems;
  const na = r.nextAction || {};
  return [
    { id: "content", label: "内容", type: "textarea", value: na.content || "" },
    { id: "date", label: "予定日", type: "date", value: na.date || "" },
    { id: "mapsUrl", label: "GoogleマップのURL", type: "maps", value: na.mapsUrl || "" }
  ];
}

/* Firestore のルールは、完了報告に「次回アクション（nextActionItems）が1件以上ある」ことを求めている。
   入力欄はなくなったので、保存・更新・ゴミ箱の出し入れでは空の欄（以前の形式の値があればそれ）を付けて、ルールに通るようにする */
function naKeepFields(r) {
  r = r || {};
  if (Array.isArray(r.nextActionItems) && r.nextActionItems.length) return {};
  const items = Array.isArray(r.nextActionItems) ? naItemsOf({}) : naItemsOf(r);
  return { nextActionItems: clone(items) };
}

const toValues = (items) => Object.fromEntries((items || []).map((i) => [i.id, i.value]));

function startEdit(r) {
  editingId = r.id;
  reportCases = [{ v: toValues(r.items) }];
  renderReportForm();
  $("#formTitle").textContent = "完了報告を編集";
  $("#cancelEdit").classList.remove("hidden");
  clearError($("#formError"));
  showTab("form");
}

/* ---------- 報告一覧 ---------- */
const itemVal = (items, id) => (items || []).find((i) => i.id === id)?.value || "";
const firstOfType = (items, types) => (items || []).find((i) => types.includes(i.type) && i.value)?.value || "";
const tsNum = (ts) => (ts && ts.toMillis ? ts.toMillis() : Date.now() + 1e12); // 保存中は一番新しい扱い
const RESULT_CLASS = { "成約": "ok", "検討中": "wait", "不在": "gray", "断り": "ng" };
const today = () => ymd(new Date());

/* 絞り込みの選択は端末に保存して、画面を更新しても選んだまま（予定・地図・後日訪問・訪問リスト・報告一覧） */
const FILTER_PREFS_KEY = "filterPrefs";
const REMEMBER_SELECTS = ["schedPerson", "schedIndustry", "schedStatus", "laterPerson", "visitPerson", "visitIndustry", "visitSort", "sortSelect", "resultFilter", "authorFilter"];
const filterPrefs = (() => {
  try { const v = JSON.parse(localStorage.getItem(FILTER_PREFS_KEY) || "{}"); return v && typeof v === "object" ? v : {}; } catch (e) { return {}; }
})();
function rememberSelect(...ids) {
  ids.forEach((id) => { const el = document.getElementById(id); if (el) filterPrefs[id] = el.value; });
  try { localStorage.setItem(FILTER_PREFS_KEY, JSON.stringify(filterPrefs)); } catch (e) { /* 保存できない端末では無視 */ }
}
// 選択肢を作り直すときに使う値：保存した選択があればそれ、なければ今の値
const wantedValue = (sel, fallback) => (Object.prototype.hasOwnProperty.call(filterPrefs, sel.id) ? filterPrefs[sel.id] : (sel.value ?? fallback));
REMEMBER_SELECTS.forEach((id) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener("change", () => rememberSelect(id));
  // 選択肢が最初からあるもの（状態・並び順など）は、ここで元に戻す。担当者などは選択肢を作るときに戻す
  if (Object.prototype.hasOwnProperty.call(filterPrefs, id) && [...el.options].some((o) => o.value === filterPrefs[id])) el.value = filterPrefs[id];
});

["#searchInput", "#sortSelect", "#resultFilter", "#authorFilter"].forEach((s) =>
  $(s).addEventListener(s === "#searchInput" ? "input" : "change", renderList));
/* 日付で絞り込み：カレンダーで選んだ日の報告（訪問日。訪問日が無い報告は報告した日）だけ出す */
const reportDay = (r) => itemVal(r.items, "visitDate") || visitOfReport(r)?.visitDate || (r.createdAt?.toDate ? ymd(r.createdAt.toDate()) : "");
$("#listDate").addEventListener("change", renderList);
$("#listDateTo").addEventListener("change", renderList);
$("#listDateTo").addEventListener("click", (e) => { try { e.currentTarget.showPicker?.(); } catch (err) { /* そのままの動きで開く */ } });
// パソコンでは入力欄のどこを押してもカレンダーを開く（使えるブラウザだけ）
$("#listDate").addEventListener("click", (e) => { try { e.currentTarget.showPicker?.(); } catch (err) { /* そのままの動きで開く */ } });
$("#listDateClear").addEventListener("click", () => { $("#listDate").value = ""; $("#listDateTo").value = ""; renderList(); });
$("#clearFilters").addEventListener("click", () => {
  $("#listDate").value = ""; $("#listDateTo").value = "";
  $("#searchInput").value = ""; $("#sortSelect").value = "new";
  $("#resultFilter").value = ""; $("#authorFilter").value = "";
  rememberSelect("sortSelect", "resultFilter", "authorFilter");
  renderList();
});

function refreshResultOptions() {
  const sel = $("#resultFilter");
  const cur = wantedValue(sel, "");
  const fromFormat = formats.report.find((f) => f.id === "result")?.options || [];
  const fromData = reports.map((r) => itemVal(r.items, "result")).filter(Boolean);
  const all = [...new Set([...fromFormat, ...fromData])];
  sel.innerHTML = `<option value="">すべて</option>` + all.map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join("");
  sel.value = all.includes(cur) ? cur : "";
}

const SORTERS = {
  new: (a, b) => tsNum(b.createdAt) - tsNum(a.createdAt),
  old: (a, b) => tsNum(a.createdAt) - tsNum(b.createdAt),
  visitDay: (a, b) => String(reportDay(b) || "").localeCompare(String(reportDay(a) || "")) || tsNum(b.createdAt) - tsNum(a.createdAt),
  received: (a, b) => byEmptyLast(firstOfType(b.items, ["datetime"]), firstOfType(a.items, ["datetime"])),
  caseName: (a, b) => byEmptyLast(reportTitle(a), reportTitle(b), true)
};
function byEmptyLast(x, y, ja = false) {
  if (!x && !y) return 0;
  if (!x) return 1;
  if (!y) return -1;
  return ja ? x.localeCompare(y, "ja") : x.localeCompare(y);
}

/* 報告の担当者名（「担当者」を含む項目）。なければ入力者のメール */
// 報告に担当者名が入っていなければ、案件番号でつながる訪問リストの担当者名を使う
const reportPerson = (r) => itemVal(r.items, "personName") || (r.items || []).find((i) => /担当/.test(i.label || "") && i.value)?.value
  || (() => { const v = visitOfReport(r); return v ? personOf(v) : ""; })() || "";
const isMyReport = (r) => (myName ? reportPerson(r) === myName : false) || r.authorUid === currentUser?.uid;
function refreshReportPersonOptions() {
  const sel = $("#authorFilter");
  const cur = wantedValue(sel, "");
  const names = [...new Set(reports.map(reportPerson).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ja"));
  sel.innerHTML = `<option value="">全員</option><option value="me">自分${myName ? `（${esc(myName)}）` : ""}</option>` +
    names.filter((n) => n !== myName).map((n) => `<option value="p:${esc(n)}">${esc(n)}</option>`).join("");
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "";
}

const LIST_PAGE = 40;
let listLimit = LIST_PAGE, listSig = "";
$("#reportList").addEventListener("click", (e) => {
  if (!e.target.closest("#listMore")) return;
  listLimit += LIST_PAGE;
  renderList();
});
function renderList() {
  refreshResultOptions();
  refreshReportPersonOptions();
  const q = $("#searchInput").value.trim().toLowerCase();
  const resF = $("#resultFilter").value;
  const authF = $("#authorFilter").value;
  const sort = $("#sortSelect").value;
  let dayF = $("#listDate").value, dayT = $("#listDateTo").value;
  if (dayF && dayT && dayF > dayT) [dayF, dayT] = [dayT, dayF];   // 逆に選んでも、はじめ〜おわりに直す
  $("#listDateBtn").innerHTML = ic("calendar") + (dayT ? (dayF ? `訪問日 ${esc(dateShortJa(dayF))}` : "はじめの日") : dayF ? `訪問日 ${esc(dateShortJa(dayF))}` : "日付で絞り込む");
  $("#listDateToBtn").textContent = dayT ? `〜 ${dateShortJa(dayT)}` : "〜 終わりの日";
  $("#listDateClear").classList.toggle("hidden", !dayF && !dayT);

  const list = reports.filter((r) => {
    const rd = reportDay(r);
    if (dayT) { if ((dayF && rd < dayF) || rd > dayT) return false; }       // 期間（はじめ〜おわり。片方だけでも可）
    else if (dayF && rd !== dayF) return false;                               // 1日だけ
    if (resF && itemVal(r.items, "result") !== resF) return false;
    if (authF === "me" && !isMyReport(r)) return false;
    if (authF.startsWith("p:") && reportPerson(r) !== authF.slice(2)) return false;
    if (!q) return true;
    const text = [...(r.items || []), ...naItemsOf(r)].map((i) => i.value).concat(r.authorEmail || "").join(" ").toLowerCase();
    return q.split(/\s+/).every((w) => text.includes(w));
  }).sort(SORTERS[sort] || SORTERS.new);

  const filtered = q || resF || authF || dayF || dayT;
  // 絞り込み中の結果ごとの件数（成約◯件・検討中◯件…）も出す
  const byResult = {};
  list.forEach((r) => { const k = itemVal(r.items, "result") || "未入力"; byResult[k] = (byResult[k] || 0) + 1; });
  const won = byResult["成約"] || 0;
  const rate = pct(won, list.length); // 報告が1件以上あるので「—」にはならない
  const breakdown = Object.entries(byResult).filter(([k]) => k !== "成約").map(([k, c]) => `${esc(k)} ${c}件`).join("・");
  const who = authF === "me" ? "自分" : authF.startsWith("p:") ? `${authF.slice(2)}さん` : "";
  $("#listCount").innerHTML = `<span class="lc-total">${who ? `${esc(who)}：` : ""}${filtered ? `${list.length}件（全${reports.length}件中）` : `全${reports.length}件`}</span>` +
    (list.length ? `<span class="lc-won">${ic("trophy")}成約 <b>${won}件</b> ／ 報告 ${list.length}件 ＝ ${rate}%</span>` : "") +
    (breakdown ? `<span class="lc-rest">${breakdown}</span>` : "");
  $("#clearFilters").classList.toggle("hidden", !filtered && sort === "new");

  if (!list.length) {
    $("#reportList").innerHTML = `<p class="empty">${filtered ? "条件に合う報告がありません" : "まだ報告がありません"}</p>`;
    return;
  }

  // 報告者の表示名：担当者名（報告か訪問リストの）。無ければメンバー設定の表示名、自分の固定した名前、メールアドレスの @ より前の順
  const reporterName = (r) => {
    const e = String(r.authorEmail || "").toLowerCase();
    return reportPerson(r) || members?.names?.[e] || (myName && r.authorUid === currentUser?.uid ? myName : "") || e.split("@")[0] || "（名前なし）";
  };

  // 一度に描くのは40件まで（件数が増えても重くならないように）。条件を変えたら先頭に戻す。件数・成約率は全件で数えたまま
  const sig = [q, resF, authF, sort, dayF, dayT].join("\u0001");
  if (sig !== listSig) { listSig = sig; listLimit = LIST_PAGE; }
  const pageList = list.slice(0, listLimit);
  const moreHtml = list.length > pageList.length ? `<div class="btn-row list-more"><button class="btn" id="listMore" type="button">もっと見る（残り ${list.length - pageList.length}件）</button></div>` : "";

  $("#reportList").innerHTML = pageList.map((r) => {
    const title = reportTitle(r);
    const result = itemVal(r.items, "result");
    const caseNo = firstOfType(r.items, ["caseNo"]);
    // 1行目＝案件番号・場所、2行目＝数値（資金力・説明時間）と担当・受付
    // 訪問日（訪問リストの日付。報告に入っていなければ案件番号から引く）。報告日時とは別に出す
    const visitDay = itemVal(r.items, "visitDate") || visitOfReport(r)?.visitDate || "";
    const placeRow = [
      caseNo && `<span class="case-no">${esc(caseNo)}</span>`,
      visitDay && `<span class="meta-item">${ic("calendar")}訪問 ${esc(dateShortJa(visitDay))}</span>`,
      (() => { const v = visitOfReport(r); const ad = v ? addressOf(v) : ""; return ad && `<span class="meta-item">${ic("home")}${esc(ad)}</span>`; })(),
      itemVal(r.items, "visitTo") && itemVal(r.items, "visitTo") !== title && `<span class="meta-item">${ic("pin")}${esc(itemVal(r.items, "visitTo"))}</span>`
    ].filter(Boolean);
    const numRow = [
      itemVal(r.items, "wealth") && `${ic("wallet")}資金力 ${esc(itemVal(r.items, "wealth"))}/10`,
      (() => { const e = explainItemOf(r.items); return e && `${ic("timer")}説明 ${esc(e.value)}${/^\d+(\.\d+)?$/.test(String(e.value).trim()) ? "分" : ""}`; })(),
      (() => { const n = needItemOf(r.items); return n && `${ic("tag")}必要性：${esc(needShort(n.value))}`; })(),
      firstOfType(r.items, ["datetime"]) && `${ic("clock")}受付 ${esc(shortReceived(firstOfType(r.items, ["datetime"])))}`
    ].filter(Boolean);
    const shown = ["caseNo", "caseName", "result", "visitTo", "personName", "wealth", "explainTime"];
    const explainItem = explainItemOf(r.items);
    // 備考（メモ）は詳細を開かなくてもカードに出す（空なら出さない）
    const memoItem = (r.items || []).find((i) => (i.id === "memo" || /備考|メモ/.test(i.label || "")) && !/必要性/.test(i.label || "") && String(i.value || "").trim());
    const memoBox = memoItem ? `<div class="card-memo" data-memo-toggle title="タップで全文">${ic("info")}<span>${esc(String(memoItem.value).trim())}</span></div>` : "";
    const rest = (r.items || []).filter((i) => !shown.includes(i.id) && i !== explainItem && i !== memoItem);
    // 店舗名の隣に業種（訪問リストの案件番号からたどる）
    const industry = (() => { const v = visitOfReport(r); return v ? industryOf(v) : ""; })();

    const actions = canModify(r) ? `
      <span class="btn-row" style="margin:0">
        <button class="btn small" type="button" data-edit="${esc(r.id)}">編集</button>
        <button class="btn small danger" type="button" data-del="${esc(r.id)}">削除</button>
      </span>` : "";

    const demoUrl = itemVal(r.items, "demoUrl") || (() => { const v = visitOfReport(r); return v ? (v.demoUrl || itemVal(v.items, "demoUrl")) : ""; })();
    const demoHtml = demoUrl ? `<div class="btn-row">${demoLinksHtml(demoUrl)}</div>` : "";
    // 詳細にも訪問日を出す（報告に入っていない古い報告は、訪問リストの日付を足す）
    const visitItem = visitDay && !itemVal(r.items, "visitDate") ? [{ id: "visitDate", label: "訪問日", type: "date", value: visitDay }] : [];
    const details = itemsDl([...visitItem, ...rest]);

    return `<article class="card report-card">
      <p class="report-by">報告者：<b>${esc(reporterName(r))}</b></p>
      <div class="report-head">
        <p class="report-title">${esc(title)}${industry ? ` <span class="tag cat">${esc(industry)}</span>` : ""}</p>
        ${result ? `<span class="badge ${RESULT_CLASS[result] || ""}">${esc(result)}</span>` : ""}
      </div>
      ${placeRow.length || numRow.length ? `<div class="report-meta">
        ${placeRow.length ? `<p class="report-meta-row place-row">${placeRow.join("")}</p>` : ""}
        ${numRow.length ? `<p class="report-meta-row num-row">${numRow.map((s) => `<span class="meta-item">${s}</span>`).join("")}</p>` : ""}
      </div>` : ""}
      ${memoBox}
      ${demoHtml}
      ${details ? `<details class="report-details"><summary>詳細を表示</summary>${details}</details>` : ""}
      <div class="report-foot">
        <span>${esc(r.authorEmail)}・報告 ${fmtTs(r.createdAt)}</span>
        ${actions}
      </div>
    </article>`;
  }).join("") + moreHtml;
}

$("#reportList").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-edit], button[data-del]");
  if (!btn) return;
  const r = reports.find((x) => x.id === (btn.dataset.edit || btn.dataset.del));
  if (!r || !canModify(r)) return;
  if (btn.dataset.edit) startEdit(r);
  if (btn.dataset.del) {
    if (!(await askConfirm(`「${reportTitle(r)}」を削除しますか？（ゴミ箱に7日間残り、その間は元に戻せます）`, { danger: true, okText: "削除" }))) return;
    try { await moveToTrash("reports", r); toast("ゴミ箱に移しました（7日間は元に戻せます）"); }
    catch (err) { showBanner(err, "削除"); }
  }
});

/* ---------- 翌日訪問リスト：入力 ---------- */
function syncVisitRows() {
  visitRows = [...document.querySelectorAll("#visitRows .row-card")].map((row) => {
    const v = toValues(collectItems(row, formats.visit));
    // 再描画しても「推定」の印を残す（印だけで、保存はしない）。{ 項目のid: 種類 }
    const g = {};
    row.querySelectorAll("[data-field-id][data-guess]").forEach((el) => { g[el.dataset.fieldId] = el.dataset.guess; });
    if (Object.keys(g).length) v.__guess = g;
    return v;
  });
}

/* 項目名から「マップから自動で入れる項目か」を判断（管理者が追加した項目にも対応） */
function autoKeyByLabel(label = "", type = "") {
  if (/^区$/.test(label)) return "ward";
  if (/都道府県/.test(label)) return "prefecture";
  if (/^市/.test(label)) return "city";
  if (/県|市|区|地域|エリア/.test(label)) return "area";
  if (/住所|所在地/.test(label)) return "address";
  if (/電話|TEL/i.test(label)) return "phone";
  if (/営業時間/.test(label)) return "hours";
  if (/業種|ジャンル|カテゴリ/.test(label)) return "category";
  if (/評価|口コミ/.test(label)) return "rating";
  if (/ホームページ|HP|サイト/i.test(label) && type === "url") return "website";
  if (/店舗名|店名|訪問先/.test(label)) return "name";
  return null;
}
const isAutoField = (f) => f.type !== "maps" && !!(f.auto || LOOKUP_MAP[f.id] || autoKeyByLabel(f.label, f.type));

/* 編集のときだけ出す「デモLPのURL」欄（訪問リスト・完了報告の「デモサイトを開く」に使われる） */
function demoUrlBoxHtml(vals) {
  const cur = vals.demoUrl || mlAllVisits.find((x) => x.id === editingVisitId)?.demoUrl || "";
  return `<div class="demo-url-box">
    <div class="demo-url-head">${ic("link")}デモLPのURL</div>
    <input type="url" data-demo-url inputmode="url" placeholder="https://〜.pages.dev" value="${esc(cur)}">
    <p class="hint">ここに入れたURLが、訪問リストと完了報告の「デモサイトを開く」になります。<br>空にすると、自動登録のURLに戻ります。</p>
  </div>`;
}

/* 入力するのはGoogleマップのリンクだけ。
   ほかの項目は自動入力され、カードの「確認・修正」を開けばいつでも直せる */
function renderVisitRows() {
  if (editingVisitId && !visitRows.length) visitRows = [{}];
  const linkFields = formats.visit.filter((f) => f.type === "maps");
  const timeFields = formats.visit.filter((f) => f.type === "time"); // 訪問予定時刻は見える場所に出す
  const specFields = formats.visit.filter((f) => f.type === "timespec"); // 時間指定（何時から・何時まで）
  const otherFields = formats.visit.filter((f) => f.type !== "maps" && f.type !== "time" && f.type !== "timespec");
  $("#visitRows").innerHTML = visitRows.length ? visitRows.map((vals, idx) => `
    <div class="row-card" data-row="${idx}">
      <div class="row-card-head">
        <span class="row-no">${editingVisitId ? `${esc(mlAllVisits.find((x) => x.id === editingVisitId)?.caseNo || "訪問先")} を編集` : `${idx + 1}件目<span class="hint">（保存すると案件番号が付きます）</span>`}</span>
        ${editingVisitId ? "" : `<button class="btn small danger" type="button" data-remove-row="${idx}">この件を削除</button>`}
      </div>
      ${fieldsHtml(linkFields, vals)}
      ${timeFields.length ? `<div class="row-when">${fieldsHtml(timeFields, vals)}</div>` : ""}
      ${specFields.length ? `<div class="row-when row-spec"><p class="hint">時間指定（店から「何時から何時まで」と言われたとき）</p>${fieldsHtml(specFields, vals)}</div>` : ""}
      <div class="dup-alert hidden"></div>
      ${editingVisitId ? demoUrlBoxHtml(vals) : ""}
      <div class="row-summary"></div>
      <div class="btn-row" style="margin:4px 0"><button class="btn small" type="button" data-relookup="${idx}">${ic("refresh")}読み取り直す</button></div>
      <p class="relookup-hint">店舗名・県・市・区・業種・営業時間を上書き</p>
      <details class="row-more"${editingVisitId || !linkFields.length ? " open" : ""}>
        <summary>読み取った内容を確認・修正</summary>
        ${fieldsHtml(otherFields, vals, isAutoField)}
      </details>
    </div>`).join("") : `<p class="rows-empty">リンクを貼ると、ここにカードができます</p>`;
  document.querySelectorAll("#visitRows .row-card").forEach((r, i) => {
    if (visitRows[i] && visitRows[i].__guess) Object.entries(visitRows[i].__guess).forEach(([id, key]) => setFieldGuess(r, id, true, key));
    if (visitRows[i] && visitRows[i].__marks) Object.entries(visitRows[i].__marks).forEach(([id, it]) => setMarkDataset(r.querySelector(`[data-field-id="${CSS.escape(id)}"]`), it));
    updateRowSummary(r);
  });
  $("#addVisitRow").classList.toggle("hidden", !!editingVisitId);
  $("#bulkBox").classList.toggle("hidden", !!editingVisitId);
  $("#saveVisits").textContent = editingVisitId ? (editingLater ? "訪問日を決めて保存" : "更新する") : (visitRows.length > 1 ? `${visitRows.length}件まとめて保存` : "保存する");
}
$("#visitRows").addEventListener("input", (e) => {
  const row = e.target.closest(".row-card");
  if (row) updateRowSummary(row);
});

/* リンクを行（カード）にする：1リンク＝1件。同じリンクの二重登録はしない */
const MAPS_URL_RE = /https?:\/\/[^\s<>"'、。）)]+/g;
const splitLinks = (text) => [...new Set((String(text).match(MAPS_URL_RE) || []).filter((u) => MAPS_REGEX.test(u)))];
async function addLinksAsRows(links, replaceRowEl = null) {
  const mapsField = formats.visit.find((f) => f.type === "maps");
  if (!mapsField) { toast("訪問リストのフォーマットにGoogleマップURLの項目がありません"); return; }
  syncVisitRows();
  const replaceIdx = replaceRowEl ? Number(replaceRowEl.dataset.row) : -1;
  const existing = new Set(visitRows.map((v) => (v[mapsField.id] || "").trim()).filter(Boolean));
  const fresh = links.filter((u) => !existing.has(u));
  const dup = links.length - fresh.length;
  if (!fresh.length) { toast("そのリンクはすでに追加されています"); return; }
  // 何も入っていない行（リンク未入力）は取り除いてから追加
  visitRows = visitRows.filter((v, i) => i !== replaceIdx && (v[mapsField.id] || "").trim());
  const start = visitRows.length;
  fresh.forEach((u) => visitRows.push({ [mapsField.id]: u }));
  renderVisitRows();
  const cards = [...document.querySelectorAll("#visitRows .row-card")].slice(start);
  const visited = fresh.filter((u) => findDupVisits(u).length).length;
  toast(visited ? `以前に登録した店舗のリンクが${visited}件あります（カードの黄色い表示を確認してください）` : `${fresh.length}件を追加しました${dup ? `（同じリンク${dup}件は省きました）` : ""}。店舗情報を読み取ります`);
  // まず全部の店名・住所をすぐ入れ（4件ずつ同時）、そのあと営業時間・電話などを2件ずつ同時に足す
  await runPool(cards, 4, (c) => lookupRow(c, false, "quick"));
  await runPool(cards, 2, (c) => lookupRow(c, false, "full"));
  toast("読み取りが終わりました。内容を確認して保存してください");
}
// 1つの欄に複数のリンクを貼ったときも、1リンク＝1件に分ける
$("#visitRows").addEventListener("paste", (e) => {
  const el = e.target.closest("[data-field-id]");
  if (!el || formats.visit.find((f) => f.id === el.dataset.fieldId)?.type !== "maps") return;
  const links = splitLinks(e.clipboardData?.getData("text") || "");
  if (links.length < 2) return;
  e.preventDefault();
  addLinksAsRows(links, el.closest(".row-card"));
});

$("#addVisitRow").addEventListener("click", () => {
  syncVisitRows();
  visitRows.push({});
  renderVisitRows();
  const cards = document.querySelectorAll("#visitRows .row-card");
  cards[cards.length - 1]?.scrollIntoView({ behavior: "smooth", block: "center" });
});

$("#visitRows").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-remove-row]");
  if (!btn) return;
  syncVisitRows();
  visitRows.splice(Number(btn.dataset.removeRow), 1);
  renderVisitRows();
});

let visitReturnTab = null; // 訪問先の編集を始めた画面（予定・後日訪問・地図）。保存・やめるでそこへ戻る
function resetVisitForm() {
  editingVisitId = null;
  visitReturnTab = null;
  editingLater = false;
  visitRows = [];
  $("#visitFormTitle").textContent = "訪問リストを入力";
  $("#saveVisits").textContent = "まとめて保存";
  $("#saveLater").textContent = "後日訪問リストに入れる";
  $("#cancelVisitEdit").classList.add("hidden");
  clearError($("#visitError"));
  $("#visitDate").value = defaultVisitDate();
  renderVisitRows();
}

// 下のナビが隠れている間は body に印を付ける（新規登録・編集どちらのバーも、これで下の端へ滑る。:has() が使えない端末でも動く）
{ const nav = document.querySelector(".tabs");
  if (nav) { const sync = () => document.body.classList.toggle("nav-hidden", nav.classList.contains("hide")); sync(); new MutationObserver(sync).observe(nav, { attributes: true, attributeFilter: ["class"] }); } }
// ボタンバーは、入力フォームが画面に見えている間だけ出す（フォームを過ぎて下の一覧を見ている時は、下へ滑って隠れる）
if ("IntersectionObserver" in window) {
  const bar = $("#visitForm .visit-bar");
  new IntersectionObserver((es) => { const on = es[es.length - 1].isIntersecting; bar?.classList.toggle("bar-off", !on); }, { threshold: 0 }).observe($("#visitForm"));
}
$("#cancelVisitEdit").addEventListener("click", () => { const back = visitReturnTab; resetVisitForm(); if (back) showTab(back); });

/* ---------- Googleマップのリンクから店舗情報を読み取る ---------- */
const lookupCache = new Map();
// quick=true：すぐ返す版（リンクに書かれた店名・住所・座標だけ）。false：営業時間・電話・業種まで調べる版
async function mapsLookup(url, quick = false) {
  const key = (quick ? "q:" : "f:") + url;
  if (lookupCache.has(key)) return lookupCache.get(key);
  // 通信の一時的な失敗（圏外・混雑）は1回だけ自動でやり直す
  const call = () => fetch(`/api/maps-info?${quick ? "quick=1&" : ""}url=${encodeURIComponent(url)}`);
  let r;
  try { r = await call(); } catch { await new Promise((res) => setTimeout(res, 800)); r = await call(); }
  if (r.status >= 500) { await new Promise((res) => setTimeout(res, 800)); r = await call(); }
  if (!r.ok && r.status !== 400) throw Object.assign(new Error(`読み取りサービスに接続できません（${r.status}）`), { code: r.status === 404 ? "lookup-missing" : "unavailable" });
  const j = await r.json();
  if (j.ok) lookupCache.set(key, j);
  return j;
}
// 同時に動かす数を決めて、順番に処理する（まとめて貼ったとき、1件ずつ待たないように）
async function runPool(items, size, fn) {
  let i = 0;
  const worker = async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
}
// 読み取った値を、その行の「空欄」にだけ入れる（入力済みは上書きしない）
const LOOKUP_MAP = { shopName: "name", prefecture: "prefecture", city: "city", ward: "ward", area: "area", address: "address", category: "category", phone: "phone", hours: "hours", website: "website" };
function applyLookup(row, info, overwrite = false) {
  let n = 0;
  row.querySelectorAll("[data-field-id]").forEach((el) => {
    const id = el.dataset.fieldId;
    const label = formats.visit.find((f) => f.id === id)?.label || "";
    // 管理者が追加した項目でも、名前で判断して入れる
    const key = LOOKUP_MAP[id] || autoKeyByLabel(label, el.type);
    let val = key ? info[key] : "";
    // 選択式（業種など）は、選択肢にある値だけ入る（ない値を入れると、黙って空のままになる）。
    // 選択肢に無い名前（細かいジャンルなど）は、大きなくくりに直す。直せなければ入れない
    if (val && el.tagName === "SELECT" && ![...el.options].some((o) => o.value === val)) {
      const c = classifyIndustry(val, info.name || "");
      val = [...el.options].some((o) => o.value === c) ? c : "";
    }
    if (key && val && (overwrite || !el.value)) {
      el.value = val; n++;
      if (key === "address") { el.dataset.src = "auto"; el.dataset.orig = val; delete el.dataset.srcUrl; delete el.dataset.pin; } // マップから読み取った住所は「自動取得」（後で調べた正しい住所に置き換えてよい）
      // 店名・住所・業種は、推定や補完で入れたとき（サーバーが xxxGuess:true を返す）、画面で分かるようにする。入れなかった項目は印を外す
      if (GUESS_KEYS[key]) setFieldGuess(row, id, !!info[key + "Guess"], key);
    }
  });
  updateRowSummary(row);
  return n;
}

/* 店名・住所・業種を「推定」「補完」で入れたときの印（グレーの注記）。見えるように「確認・修正」を開いておく。人が直すと消える */
const GUESS_KEYS = { name: "店名", address: "住所", category: "業種" };
const GUESS_NOTES = {
  name: "推定で入れました（住所などを除いて整えました）。違うときは、ここで直してください",
  address: "座標などから補って入れました。違うときは、ここで直してください",
  category: "推定で入れました。違うときは、ここで選び直してください",
};
function setFieldGuess(row, fieldId, on, key = "category") {
  const el = row.querySelector(`[data-field-id="${CSS.escape(fieldId)}"]`);
  if (!el) return;
  const label = el.closest("label");
  label?.querySelector(".guess-note")?.remove();
  if (on) {
    el.dataset.guess = key;
    const note = document.createElement("span");
    note.className = "lookup-status guess-note";
    note.textContent = GUESS_NOTES[key] || GUESS_NOTES.category;
    label?.appendChild(note);
    row.querySelector(".row-more")?.setAttribute("open", "");
  } else {
    delete el.dataset.guess;
  }
}
// 人が直したら（入力・選び直し）、推定の印は外す
const clearGuessOnEdit = (e) => {
  const el = e.target.closest("[data-field-id][data-guess]");
  if (!el) return;
  const row = el.closest(".row-card");
  setFieldGuess(row, el.dataset.fieldId, false);
  updateRowSummary(row);
};
$("#visitRows").addEventListener("change", clearGuessOnEdit);
$("#visitRows").addEventListener("input", clearGuessOnEdit);

/* 行の上に「読み取った内容」の要約を出す（修正は「確認・修正」を開いて行う） */
function updateRowSummary(row) {
  updateDupAlert(row);
  const box = row.querySelector(".row-summary");
  if (!box) return;
  const val = (id) => row.querySelector(`[data-field-id="${CSS.escape(id)}"]`)?.value.trim() || "";
  const nameGuess = row.querySelector('[data-field-id="shopName"]')?.dataset.guess ? "（推定）" : "";
  const name = val("shopName") ? val("shopName") + nameGuess : "";
  const hours = val("hours").split("\n")[0];
  const catGuess = row.querySelector('[data-field-id="category"]')?.dataset.guess ? "（推定）" : "";
  const parts = [["都道府県", val("prefecture")], ["市", val("city")], ["区", val("ward")], ["業種", val("category") ? val("category") + catGuess : ""]].filter(([, x]) => x);
  const place = parts.length || val("area");
  box.innerHTML = name || place ? `
    <div class="sum-name">${esc(name || "（店舗名なし）")}</div>
    <div class="tags">${parts.map(([k, x]) => `<span class="tag" title="${k}">${esc(x)}</span>`).join("") || (val("area") ? `<span class="tag">${esc(val("area"))}</span>` : "")}</div>
    ${hours ? `<div class="sum-sub">${ic("clock")}営業時間：${esc(hours)}${val("hours").includes("\n") ? " ほか" : ""}</div>` : ""}` : "";
}
function setRowStatus(row, text, cls = "") {
  let s = row.querySelector(".lookup-status");
  if (!s) {
    s = document.createElement("span");
    s.className = "lookup-status";
    const mapsInput = [...row.querySelectorAll("[data-field-id]")].find((el) => formats.visit.find((f) => f.id === el.dataset.fieldId)?.type === "maps");
    (mapsInput?.closest("label") || row).appendChild(s);
  }
  // 読み取り中は、回る輪＋太字の「読み取り中…」＋何を調べているか（小さめ）を、目立つ囲みで出す。「読み取り直す」のアイコンも回す
  const busy = /(^|\s)busy(\s|$)/.test(cls);
  if (busy) {
    s.innerHTML = `<span class="ls-spin" aria-hidden="true"></span><span class="ls-text"><strong>読み取り中…</strong><small></small></span>`;
    s.querySelector("small").textContent = text;
  } else {
    s.textContent = text;
  }
  s.className = `lookup-status ${cls}`;
  s.setAttribute("role", "status");
  s.setAttribute("aria-busy", busy ? "true" : "false");
  row.querySelector("button[data-relookup]")?.classList.toggle("busy", busy);
  // カード全体でも分かるように：上の端に流れる細い帯と、見出しの横に「読み取り中」の札
  row.classList.toggle("is-loading", busy);
  row.setAttribute("aria-busy", busy ? "true" : "false");
}
// 営業時間が見つからなかったときは、空欄のまま「見つかりませんでした」と欄の中に薄く出す（入れれば消える）
function markHoursResult(row, info) {
  const el = row.querySelector('[data-field-id="hours"]');
  if (!el) return;
  el.placeholder = !el.value && info && !info.hours ? "営業時間は見つかりませんでした（分かれば入れてください）" : "";
}
// 住所の欄が、すぐ返す版で入れた値のまま（人が直していない）で、詳しい版がもっと細かい住所（番地まで）を返したら差し替える
function upgradeAddress(row, quickAddr, info) {
  const el = row.querySelector('[data-field-id="address"]');
  if (!el || !quickAddr || !info.address || el.value !== quickAddr || info.address === quickAddr) return 0;
  const digits = (s) => (String(s).replace(/[0-9０-９一二三四五六七八九十〇]+丁目/, "").match(/[0-9０-９]/g) || []).length;
  if (digits(info.address) <= digits(quickAddr)) return 0;
  el.value = info.address;
  setFieldGuess(row, "address", !!info.addressGuess, "address");
  updateRowSummary(row);
  return 1;
}
// 読み取りは2段階：
//  1) すぐ返す版で、店名・住所・地域を入れる（1〜2秒）
//  2) 続けて、営業時間・電話・業種などを調べて、空欄にだけ足す（入れた店名・住所は上書きしない）
// phase："both"（ふつう）／"quick"（1だけ）／"full"（2だけ。まとめて貼ったときの後半）
async function lookupRow(row, overwrite = false, phase = "both") {
  const mapsInput = [...row.querySelectorAll("[data-field-id]")].find((el) => formats.visit.find((f) => f.id === el.dataset.fieldId)?.type === "maps");
  const url = mapsInput?.value.trim();
  if (!url || !MAPS_REGEX.test(url)) return null;
  if (overwrite && phase !== "full") { lookupCache.delete("q:" + url); lookupCache.delete("f:" + url); }
  let quick = null;
  let n = 0;
  // 待ち時間を短くするため、詳しい版（営業時間・電話・業種など）は、すぐ返す版を待たずに同時に始める
  const fullP = phase === "both" ? mapsLookup(url) : null;
  if (fullP) fullP.catch(() => {});   // あとで待つ。ここでは未処理のエラー扱いにしない
  if (phase !== "full") {
    setRowStatus(row, "店名・住所を調べています", "busy");
    try {
      quick = await mapsLookup(url, true);
      if (quick.ok) {
        n = applyLookup(row, quick, overwrite);
        row.dataset.lookupName = [quick.name, quick.area].filter(Boolean).join("・");
        row.dataset.quickAddr = row.querySelector('[data-field-id="address"]')?.value === quick.address ? quick.address : "";
        if (phase === "quick") { setRowStatus(row, `${[quick.name, quick.area].filter(Boolean).join("・") || "読み取りました"}（営業時間・電話などは続けて調べます）`, "ok"); return quick; }
        setRowStatus(row, `${row.dataset.lookupName ? `${row.dataset.lookupName}を入れました。` : ""}営業時間・電話などを調べています`, "busy");
      } else if (/URLではありません|短縮URL/.test(quick.error || "")) {
        setRowStatus(row, `読み取れませんでした：${quick.error}（手入力してください）`, "ng");
        return quick;
      }
    } catch { /* すぐ返す版が使えないときは、通常版だけで読む */ }
  }
  // まとめて貼ったときの後半（営業時間・電話など）も、調べている間は回る輪を出す
  if (phase === "full") setRowStatus(row, `${row.dataset.lookupName ? `${row.dataset.lookupName}を入れました。` : ""}営業時間・電話などを調べています`, "busy");
  try {
    const info = await (fullP || mapsLookup(url));
    if (!info.ok) {
      if (quick?.ok) { setRowStatus(row, `${[quick.name, quick.area].filter(Boolean).join("・")}（営業時間・電話などは見つかりませんでした）`, "ok"); return quick; }
      setRowStatus(row, `読み取れませんでした：${info.error || "不明な理由"}（手入力してください）`, "ng");
      return info;
    }
    // 2段階目は、1段階目で入れた欄を上書きしない（空欄にだけ足す）
    n += applyLookup(row, info, overwrite && !quick?.ok);
    // すぐ返す版が店名から「推定」で入れた業種は、詳しい版が店のデータ・チェーン名で確かに分かったときは差し替える（人が直していなければ）
    const catEl = row.querySelector('[data-field-id="category"]');
    if (catEl && catEl.dataset.guess && info.category && !info.categoryGuess && catEl.value !== info.category && [...(catEl.options || [])].some((o) => o.value === info.category)) {
      catEl.value = info.category; setFieldGuess(row, "category", false, "category"); n++;
    }
    // ただし住所は、1段階目が町名までで、2段階目で番地まで分かったときは差し替える（人が直していなければ）
    n += upgradeAddress(row, row.dataset.quickAddr || quick?.address || "", info);
    markHoursResult(row, info);
    const what = [info.name, info.area, info.category && `業種：${info.category}${info.categorySource ? `（${info.categorySource}）` : ""}`, info.hours && `営業時間：${info.hoursSource || "読み取りました"}`].filter(Boolean).join("・");
    const note = (info.notes || []).join(" / ");
    setRowStatus(row, `${what || "読み取りました"}${n ? `（${n}項目を入力）` : "（空欄はありませんでした）"}${note ? `　※${note}` : ""}`, "ok");
    return info;
  } catch (err) {
    if (quick?.ok) { setRowStatus(row, `${[quick.name, quick.area].filter(Boolean).join("・")}（営業時間・電話などは読み取れませんでした。手で入れてください）`, "ok"); return quick; }
    const why = err.code === "lookup-missing" ? "読み取り機能がまだサーバーに入っていません（管理者に連絡してください）" : explainError(err).cause;
    setRowStatus(row, `読み取れませんでした：${why}（手入力で保存できます）`, "ng");
    return null;
  }
}
$("#visitRows").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-relookup]");
  if (!b) return;
  const row = b.closest(".row-card");
  b.disabled = true;
  const info = await lookupRow(row, true);
  b.disabled = false;
  if (info?.ok) { const more = row.querySelector(".row-more"); if (more) more.open = true; }
  else if (!info) toast("先にGoogleマップのリンクを入れてください");
});
// マップのURLを貼ったら自動で読み取る
$("#visitRows").addEventListener("change", (e) => {
  const el = e.target.closest("[data-field-id]");
  if (el && formats.visit.find((f) => f.id === el.dataset.fieldId)?.type === "maps") {
    const row = el.closest(".row-card");
    const hits = updateDupAlert(row);
    if (hits.length) toast(dupText(hits));
    lookupRow(row);
  }
});

/* リンクをまとめて貼り付け → 1リンク1行で作って読み取る */
async function runBulkAdd() {
  const links = splitLinks($("#bulkLinks").value);
  if (!links.length) { toast("Googleマップのリンクが見つかりませんでした"); return; }
  $("#bulkLinks").value = "";
  await addLinksAsRows(links);
}
// 「貼り付け」ボタン：コピーしてあるリンクをそのまま取り込んで読み取る
$("#bulkPaste").addEventListener("click", async () => {
  const box = $("#bulkLinks");
  if (!navigator.clipboard?.readText) {
    box.focus();
    toast("このブラウザではボタンで貼り付けできません。入力欄を長押し（またはCtrl+V）して貼り付けてください");
    return;
  }
  let text = "";
  try {
    text = (await navigator.clipboard.readText()) || "";
  } catch {
    box.focus();
    toast("貼り付けが許可されませんでした。入力欄を長押し（またはCtrl+V）して貼り付けてください");
    return;
  }
  if (!text.trim()) { toast("コピーされたものがありません。先にGoogleマップのリンクをコピーしてください"); return; }
  if (!splitLinks(text).length) { toast("コピーした内容にGoogleマップのリンクが見つかりませんでした"); return; }
  box.value = box.value.trim() ? `${box.value.trim()}\n${text}` : text;
  await runBulkAdd();
});
// 下にスクロールして「貼り付け」ボタンが上のバーの裏に隠れたら、同じボタンを上のバーのすぐ下に付いてこさせる
(() => {
  const orig = $("#bulkPaste");
  const form = $("#visitForm");
  if (!orig || !form) return;
  const fab = document.createElement("button");
  fab.type = "button";
  fab.id = "bulkPasteFloat";
  fab.className = "btn small primary paste-float";
  fab.innerHTML = orig.innerHTML;
  fab.setAttribute("aria-hidden", "true");
  fab.tabIndex = -1;
  fab.addEventListener("click", () => orig.click());
  document.body.appendChild(fab);
  let ticking = false;
  const update = () => {
    ticking = false;
    const bar = document.querySelector(".topbar");
    const top = bar ? bar.getBoundingClientRect().bottom : 0;
    const shown = orig.offsetParent !== null; // 訪問リストの画面が開いていて、貼り付け欄が見えるとき
    const r = orig.getBoundingClientRect();
    const f = form.getBoundingClientRect();
    const on = shown && r.bottom < top + 4 && f.bottom > top + 120;
    fab.style.top = `${Math.round(top + 10)}px`;
    if (on !== fab.classList.contains("show")) {
      fab.classList.toggle("show", on);
      fab.setAttribute("aria-hidden", on ? "false" : "true");
      fab.tabIndex = on ? 0 : -1;
    }
  };
  const req = () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } };
  addEventListener("scroll", req, { passive: true });
  addEventListener("resize", req);
  document.addEventListener("click", () => setTimeout(req, 50)); // タブの切り替えなど
})();
// 共有の受け取り（Web Share Target）：Googleマップなどの「共有」からこのアプリを選ぶと、/?url=…&text=… で開く。
// ログインとデータの読み込みが終わったら、訪問リストを開いて、共有されたリンクを通常の貼り付けと同じ読み取りにかける
(() => {
  const q = new URLSearchParams(location.search);
  if (!(q.has("url") || q.has("text") || q.has("title"))) return;
  const links = splitLinks([q.get("url"), q.get("text"), q.get("title")].filter(Boolean).join("\n"));
  try { history.replaceState(null, "", location.pathname); } catch { /* なし */ } // 再読み込みで二重に取り込まないよう、アドレスから共有の中身を消す
  let tries = 0;
  const go = () => {
    if (!currentUser || !dataLoaded) { if (++tries < 240) setTimeout(go, 500); return; }
    showTab("visits");
    if (!links.length) { toast("共有された内容にGoogleマップのリンクが見つかりませんでした"); return; }
    addLinksAsRows(links);
  };
  go();
})();
// 貼り付けた瞬間に自動で読み取る（ボタンを押さなくてもOK）
$("#bulkLinks").addEventListener("paste", () => setTimeout(() => {
  if (splitLinks($("#bulkLinks").value).length) runBulkAdd();
}, 0));

// 「後日訪問リストに入れる」：訪問日・時間なしで保存する（保存の流れは「まとめて保存」と同じ）
let visitSaveLater = false;
$("#saveLater").addEventListener("click", () => {
  visitSaveLater = true;
  $("#visitForm").dispatchEvent(new Event("submit", { cancelable: true }));
});
let visitSubmitting = false;
$("#visitForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  // 押した瞬間に無効化して、連打・二重送信で二重に保存されないようにする（処理が終わったら戻す）
  if (visitSubmitting) { visitSaveLater = false; return; }
  visitSubmitting = true;
  $("#saveVisits").disabled = true; $("#saveLater").disabled = true;
  try { await submitVisitForm(); }
  finally { visitSubmitting = false; $("#saveVisits").disabled = false; $("#saveLater").disabled = false; }
});
async function submitVisitForm() {
  const later = visitSaveLater;
  visitSaveLater = false;
  const errEl = $("#visitError");
  clearError(errEl);
  const visitDate = later ? "" : $("#visitDate").value;
  if (!later && !visitDate) { errEl.textContent = "訪問日を入力してください（決めないときは「後日訪問リストに入れる」）。"; return; }
  const saveBtnText = () => (editingVisitId ? (editingLater ? "訪問日を決めて保存" : "更新する") : visitRows.length > 1 ? `${visitRows.length}件まとめて保存` : "保存する");

  // まだ読み取っていないマップURLがあれば、保存前に読み取って空欄を埋める
  const rowEls = [...document.querySelectorAll("#visitRows .row-card")];
  // 編集の更新では、マップの読み取りをやり直さない（編集した項目だけを保存する）。読み取り直しは「読み取り直す」ボタンを押した時だけ
  const pending = editingVisitId ? [] : rowEls.filter((row) => {
    const st = row.querySelector(".lookup-status");
    return !st && [...row.querySelectorAll("[data-field-id]")].some((el) => formats.visit.find((f) => f.id === el.dataset.fieldId)?.type === "maps" && MAPS_REGEX.test(el.value.trim()));
  });
  if (pending.length) {
    $("#saveVisits").disabled = true; $("#saveLater").disabled = true;
    $("#saveVisits").textContent = "マップから読み取り中…";
    for (const row of pending) await lookupRow(row);
    $("#saveVisits").disabled = false; $("#saveLater").disabled = false;
    $("#saveVisits").textContent = saveBtnText();
  }

  // 後日訪問は時間を決めないので、時刻の欄は空にして、必須でも確かめない
  const checkFields = later ? formats.visit.filter((f) => f.type !== "time") : formats.visit;
  const rows = rowEls.map((row) => collectItems(row, formats.visit).map((i) => (later && i.type === "time" ? { ...i, value: "" } : i)));
  const filled = rows.map((items, idx) => ({ items, idx })).filter((r) => r.items.some((i) => i.value));
  if (!filled.length) { errEl.textContent = "1件以上入力してください。"; return; }
  for (const r of filled) {
    const err = validateItems(checkFields, r.items, editingVisitId ? "" : `${r.idx + 1}件目の`);
    if (err) {
      errEl.textContent = err + "（カードの「読み取った内容を確認・修正」を開いて入力してください）";
      const more = rowEls[r.idx]?.querySelector(".row-more");
      if (more) { more.open = true; more.scrollIntoView({ behavior: "smooth", block: "center" }); }
      return;
    }
  }

  if (!editingVisitId) {
    const dupRows = filled.filter((r) => dupVisitsOfRow(rowEls[r.idx]).length);
    if (dupRows.length && !(await askConfirm(`以前に訪問リストに登録した店舗が${dupRows.length}件あります（カードの黄色い表示を確認してください）。\nこのまま保存しますか？`, { okText: "保存する" }))) {
      rowEls[dupRows[0].idx]?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
  }

  // 後日訪問の印を付ける（日付を決めて保存するときは付けない＝予定に戻る）
  if (later) for (const r of filled) r.items.push({ ...LATER_ITEM });
  $("#saveVisits").disabled = true; $("#saveLater").disabled = true;
  try {
    if (editingVisitId) {
      const prevV = mlAllVisits.find((x) => x.id === editingVisitId);
      // マップリストとのつながり（ml_placeId・ml_shop）は入力欄にないので、元の訪問から引き継ぐ
      filled[0].items.push(...(prevV?.items || []).filter((i) => /^ml_/.test(i.id) && i.id !== "ml_later"));
      const demoIn = rowEls[0]?.querySelector("[data-demo-url]");
      const du = demoIn ? demoIn.value.trim() : "";
      if (demoIn) {
        if (du && !/^https?:\/\/\S+\.\S+/.test(du)) { errEl.textContent = "デモLPのURLは https:// から始まる形で入れてください。"; demoIn.focus(); return; }
        filled[0].items = filled[0].items.filter((i) => i.id !== "demoUrl");
        if (du) filled[0].items.push({ id: "demoUrl", label: "デモサイトURL", type: "url", value: du });
      }
      // 更新は、サーバーの返事を待たずにその場で反映して完了にする（端末の記憶にすぐ入り、一覧は編集内容だけが書き換わる。全体の取り直しはしない）。
      // 送信に失敗したときだけ、あとから知らせる。他の端末の変更は、従来のリアルタイム監視と引っ張って更新で入る
      const editedId = editingVisitId;
      updateDoc(doc(db, "visits", editedId), {
        visitDate, items: filled[0].items,
        updatedAt: serverTimestamp(), updatedBy: currentUser.email
      }).catch(() => toast("更新を保存できませんでした。通信を確かめて、もう一度更新してください"));
      const doneMsg = (later ? (isLaterVisit(prevV || {}) ? "更新しました（後日訪問リストのまま）" : "後日訪問リストに移しました")
        : isLaterVisit(prevV || {}) ? `${dateShortJa(visitDate)}の予定に入れました`
        : du && du !== (prevV?.demoUrl || "") ? "更新しました（デモLPのURLを登録しました）" : "更新しました");
      if (prevV) toastUndo(doneMsg, visitUndo(prevV)); else toast(doneMsg);
      if (prevV?.caseNo && itemVal(prevV.items, "mapsUrl") !== itemVal(filled[0].items, "mapsUrl")) queueDemos([{ caseNo: prevV.caseNo, visitDate, items: filled[0].items }]);
    } else {
      // 案件番号は共通カウンターから連番で取る（同時に保存しても番号が被らない）
      const counterRef = doc(db, "counters", "caseNo");
      const nos = await runTransaction(db, async (tx) => {
        const snap = await tx.get(counterRef);
        const last = snap.exists() ? (snap.data().last || 0) : 0;
        const next = last + filled.length;
        tx.set(counterRef, { last: next, updatedAt: serverTimestamp() });
        return filled.map((r, n) => {
          const caseNo = fmtCaseNo(last + n + 1);
          tx.set(doc(collection(db, "visits")), {
            caseNo, visitDate, items: r.items, order: n,
            authorUid: currentUser.uid,
            authorEmail: currentUser.email,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
          return caseNo;
        });
      });
      toast(`${filled.length}件${later ? "を後日訪問リストに入れました" : "保存しました"}（${nos[0]}${nos.length > 1 ? `〜${nos[nos.length - 1]}` : ""}）`);
      queueDemos(filled.map((r, n) => ({ caseNo: nos[n], visitDate, items: r.items })));
      store.del("visits");
    }
    if (visitDate) $("#visitFilterDate").value = visitDate;
    const backTab = editingVisitId ? visitReturnTab : null;
    resetVisitForm();
    renderVisitList();
    if (later) renderLater();
    if (backTab) showTab(backTab);   // 予定・後日訪問・地図から編集を始めた時は、そこへ戻る（報告の編集と同じ）
  } catch (err) {
    showError(errEl, err, editingVisitId ? "訪問先の更新" : later ? "後日訪問リストへの保存" : "訪問リストの保存");
  } finally {
    $("#saveVisits").disabled = false; $("#saveLater").disabled = false;
  }
}

/* ---------- 翌日訪問リスト：一覧 ---------- */
// 訪問日の選び：すべての日付・日付を選ぶ（カレンダー）・今日・明日。選んでいる日付は「日付を選ぶ」の文字に出す（例：11/30）
const visitMD = (ymdStr) => (ymdStr ? `${Number(ymdStr.slice(5, 7))}/${Number(ymdStr.slice(8, 10))}` : "");
function renderVisitDaySeg() {
  const f = $("#visitFilterDate").value;
  const mode = !f ? "all" : f === today() ? "today" : f === tomorrow() ? "tomorrow" : "pick";
  document.querySelectorAll("#visitDaySeg .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.vday === mode));
  $("#visitPickBtn").textContent = mode === "pick" ? visitMD(f) : "日付を選ぶ";
}
// 「日付を選ぶ」は、重ねた日付入力をタップして開く（iPhone でも確実に開く。プログラムで開く方式は使わない）
$("#visitDaySeg").addEventListener("click", (e) => {
  const b = e.target.closest(".seg-btn");
  if (!b || b.dataset.vday === "pick") return;
  const m = b.dataset.vday;
  $("#visitFilterDate").value = m === "all" ? "" : m === "today" ? today() : tomorrow();   // 「すべて・今日・明日」は、日付の指定を解除する
  renderVisitList();
});
$("#visitFilterDate").addEventListener("change", renderVisitList);

$("#visitSort").addEventListener("change", renderVisitList);

const caseNum = (v) => caseSeq(v.caseNo);
const timeOf = (v) => (v.items || []).find((i) => i.type === "time")?.value || "99:99";
/* 時間指定：店が決めた「何時から何時まで」。片方だけでもよい。key は開始が早い順に並べる値（開始が無ければ終了） */
const specOf = (v) => {
  const f = (v.items || []).find((i) => i.id === "specFrom")?.value || "", t = (v.items || []).find((i) => i.id === "specTo")?.value || "";
  return f || t ? { from: f, to: t, key: f || t } : null;
};
const specText = (v) => { const s = specOf(v); return s ? (s.from && s.to ? `${fmtHour(s.from)}〜${fmtHour(s.to)}` : s.from ? `${fmtHour(s.from)}から` : `${fmtHour(s.to)}まで`) : ""; };
const textOf = (v, id) => (v.items || []).find((i) => i.id === id)?.value || "";
/* メモ（入力の「メモ」欄）をカードに出す。長いときは3行で切り、タップで全文。空なら何も出さない */
const memoHtml = (v) => { const m = textOf(v, "memo").trim(); return m ? `<div class="card-memo" data-memo-toggle title="タップで全文">${ic("info")}<span>${esc(m)}</span></div>` : ""; };
document.addEventListener("click", (e) => {
  const m = e.target.closest("[data-memo-toggle]");
  if (m && !e.target.closest("a, button")) m.classList.toggle("open");
});
/* 住所の文字から 都道府県／市／区 を分ける（項目が空のときの予備） */
function splitPlace(text) {
  const t = String(text || "").replace(/^日本[、,]?\s*/, "").replace(/〒?\s*\d{3}-?\d{4}\s*/, "").trim();
  const m = t.match(/^(北海道|東京都|京都府|大阪府|.{2,3}?県)\s*(.*)$/);
  if (!m) return {};
  const pref = m[1], rest = m[2];
  let city = "", ward = "";
  if (pref === "東京都") {
    const w = rest.match(/^([^市区]+区)/);
    if (w) ward = w[1]; else { const c = rest.match(/^(.+?市)/); if (c) city = c[1]; }
  } else {
    const c = rest.match(/^(.+?市|.+?郡[^市区町村]+[町村]|[^市区]+?[町村])/);
    if (c) city = c[1];
    const w = rest.slice(city.length).match(/^([^市区]+区)/);
    if (w) ward = w[1];
  }
  return { prefecture: pref, city, ward };
}
/* 店舗名に住所などが続いていたら、店舗名の部分だけにする */
function cleanName(name) {
  let n = String(name || "").split(/\r?\n/)[0].trim();
  const i = n.search(/〒|\d{3}-\d{4}|(北海道|東京都|京都府|大阪府|[^\s、,]{2,3}県)[^\s]*?[市区町村郡]/);
  if (i > 0) n = n.slice(0, i);
  return n.replace(/[\s　、,・｜|]+$/, "").trim();
}
/* 県・市・区を別々に返す（保存されていなければ、地域や住所の文字から分ける） */
function placeParts(v) {
  let prefecture = textOf(v, "prefecture"), city = textOf(v, "city"), ward = textOf(v, "ward");
  if (!prefecture && !city && !ward) {
    const sp = splitPlace(textOf(v, "area") || textOf(v, "address"));
    prefecture = sp.prefecture || ""; city = sp.city || ""; ward = sp.ward || "";
  }
  return { prefecture, city, ward };
}
/* 業種：項目の名前が違っていても「業種・ジャンル・カテゴリ」の項目から取る */
const catOf = (v) => textOf(v, "category") || (v.items || []).find((i) => /業種|ジャンル|カテゴリ/.test(i.label || "") && i.value)?.value || "";
/* 住所：住所の項目がなければ 県・市・区 をつなげる */
/* 業種（飲食店・美容院・アパレル・整体・整骨院・不動産・建築・土木・その他）。以前の自由入力の値は選別し直して表示。未入力は "" */
const industryOf = (v) => { const c = catOf(v); return !c ? "" : INDUSTRIES.includes(c) ? c : (classifyIndustry(c, textOf(v, "shopName")) || "その他"); };
const addressOf = (v) => textOf(v, "address") || (v.items || []).find((i) => /住所|所在地/.test(i.label || "") && i.value)?.value || placeOf(v);
const shopOf = (v) => cleanName(textOf(v, "shopName")) || textOf(v, "shopName") || "";
const placeOf = (v) => { const p = placeParts(v); return [p.prefecture, p.city, p.ward].join("") || textOf(v, "area"); };
const created = (v) => (v.createdAt?.toMillis ? v.createdAt.toMillis() : Date.now() + 1e12);
const VISIT_SORTERS = {
  caseDesc: (a, b) => caseNum(b) - caseNum(a) || created(b) - created(a),
  caseAsc: (a, b) => (caseNum(a) || 1e9) - (caseNum(b) || 1e9) || created(a) - created(b),
  dateTime: (a, b) => (a.visitDate || "").localeCompare(b.visitDate || "") || timeOf(a).localeCompare(timeOf(b)) || caseNum(a) - caseNum(b),
  area: (a, b) => byEmptyLast(placeOf(a), placeOf(b), true) || caseNum(b) - caseNum(a),
  shop: (a, b) => byEmptyLast(shopOf(a), shopOf(b), true) || caseNum(b) - caseNum(a),
  manual: (a, b) => manualIdx(a) - manualIdx(b)
};
/* 手動の並び順：自分が並べた順。まだ並べていないものは案件番号の古い順で後ろに */
const manualIdx = (v) => { const i = myOrder.indexOf(v.id); return i >= 0 ? i : 1e6 + caseNum(v); };
async function moveVisit(id, dir) {
  const ids = filteredVisits().map((v) => v.id);
  const i = ids.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  myOrder = [...ids, ...myOrder.filter((x) => !ids.includes(x))].slice(0, 1500);
  renderVisitList();
  try { await setDoc(doc(db, "users", currentUser.uid), { visitOrder: myOrder }, { merge: true }); }
  catch (err) { showBanner(err, "並び順の保存"); }
}

/* ---- 担当者で絞り込み・キーワード検索・担当者別の件数 ---- */
const personOf = (v) => textOf(v, "personName") || (v.items || []).find((i) => /担当/.test(i.label || "") && i.value)?.value || "";
const NO_PERSON = "__none";
function isMine(v) {
  // 自分＝担当者名が固定した自分の名前の訪問（名前未設定なら、自分が登録した訪問）
  return myName ? personOf(v) === myName : v.authorUid === currentUser?.uid;
}
function refreshIndustryOptions() {
  const sel = $("#visitIndustry");
  const cur = wantedValue(sel, "");
  sel.innerHTML = `<option value="">すべての業種</option>` + INDUSTRIES.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join("") + `<option value="${NO_PERSON}">業種 未入力</option>`;
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "";
}
function refreshPersonOptions() {
  const sel = $("#visitPerson");
  const cur = wantedValue(sel, "__me"); // 「全員」（空文字）も、そのまま保つ
  const names = [...new Set(visits.map(personOf).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ja"));
  const hasNone = visits.some((v) => !personOf(v));
  sel.innerHTML = `<option value="__me">自分${myName ? `（${esc(myName)}）` : ""}</option><option value="">全員</option>` +
    names.filter((n) => n !== myName).map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("") +
    (hasNone ? `<option value="${NO_PERSON}">担当者なし</option>` : "");
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "__me";
}
function personMatch(v, p) {
  if (!p) return true;
  if (p === "__me") return isMine(v);
  if (p === NO_PERSON) return !personOf(v);
  return personOf(v) === p;
}
function keywordMatch(v, q) {
  if (!q) return true;
  const text = [v.caseNo, v.visitDate, v.authorEmail, ...(v.items || []).map((i) => i.value)].join(" ").toLowerCase();
  return q.split(/\s+/).every((w) => text.includes(w));
}
$("#visitPerson").addEventListener("change", renderVisitList);
$("#visitIndustry").addEventListener("change", renderVisitList);
$("#visitSearch").addEventListener("input", renderVisitList);

function filteredVisits() {
  const f = $("#visitFilterDate").value;
  const sort = $("#visitSort").value || "caseDesc";
  const p = $("#visitPerson").value;
  const q = $("#visitSearch").value.trim().toLowerCase();
  return visits
    .filter((v) => (!f || v.visitDate === f) && personMatch(v, p) && industryMatch(v, $("#visitIndustry").value) && keywordMatch(v, q))
    .sort(VISIT_SORTERS[sort] || VISIT_SORTERS.caseDesc);
}

/* 担当者ごとの件数（表示中の日付。全日付のときは日付ごと）。担当者の絞り込みに関係なく全員分を出す */
function renderPersonCounts() {
  const f = $("#visitFilterDate").value;
  const q = $("#visitSearch").value.trim().toLowerCase();
  const base = visits.filter((v) => (!f || v.visitDate === f) && keywordMatch(v, q));
  const box = $("#personCounts");
  if (!base.length) { box.innerHTML = ""; return; }
  const dates = f ? [f] : [...new Set(base.map((v) => v.visitDate || ""))].sort().slice(0, 7);
  const cur = $("#visitPerson").value;
  box.innerHTML = `<div class="pc-title">${ic("users")}担当者別の件数${f ? "" : "（日付ごと・直近7日分）"}</div>` + dates.map((d) => {
    const counts = {};
    base.filter((v) => (v.visitDate || "") === d).forEach((v) => { const n = personOf(v) || "担当者なし"; counts[n] = (counts[n] || 0) + 1; });
    const total0 = Object.values(counts).reduce((a, b) => a + b, 0);
    const allChip = `<button type="button" class="pc-chip${cur === "" ? " active" : ""}" data-person="">全員 <b>${total0}件</b></button>`;
    const chips = allChip + Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja")).map(([n, c]) => {
      const val = n === "担当者なし" ? NO_PERSON : (n === myName ? "__me" : n);
      return `<button type="button" class="pc-chip${cur === val ? " active" : ""}" data-person="${esc(val)}">${esc(n)}${n === myName ? "（自分）" : ""} <b>${c}件</b></button>`;
    }).join("");
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    return `<div class="pc-row"><span class="pc-date">${esc(fmtDateJa(d))}</span>${chips}</div>`;
  }).join("");
}
$("#personCounts").addEventListener("click", (e) => {
  const chip = e.target.closest("[data-person]");
  if (!chip) return;
  const sel = $("#visitPerson");
  sel.value = sel.value === chip.dataset.person ? "" : chip.dataset.person; // もう一度押すと絞り込みが消えて全員に戻る
  rememberSelect("visitPerson");
  renderVisitList();
});

function updateCaseNoList() {
  const dl = $("#caseNoList");
  if (!dl) return;
  dl.innerHTML = [...visits]
    .filter((v) => v.caseNo)
    .sort((a, b) => (b.caseNo || "").localeCompare(a.caseNo || ""))
    .map((v) => {
      const shop = textOf(v, "shopName") || (v.items || []).find((i) => i.type === "text" && i.value)?.value || "";
      return `<option value="${esc(v.caseNo)}">${esc(`${shop}（${v.visitDate || ""}）`)}</option>`;
    }).join("");
}

/* 訪問予定時刻：カードの右上の時刻（素の文字）をタップして、アラームのように回して選ぶ（10分刻み。自分が登録したもの／管理者のみ変更可）
   Round 12（v65）：時計アイコンとグレーのピルを外し、時刻の文字そのものをボタンにする（動きは変えない） */
function timeSelectHtml(v, time) {
  const cur = snap10(time);
  if (!canModify(v)) return cur ? `<span class="vtime">${esc(fmtHour(time))}</span>` : "";
  return `<span class="vtime"><button type="button" class="time-btn small${cur ? "" : " empty-val"}" data-vtime-pick="${esc(v.id)}" aria-label="訪問予定時刻">${cur ? esc(fmtHour(cur)) : "時間未定"}</button></span>`;
}
// 訪問の変更を取り消す関数（変更の前の訪問日・項目に書き戻す）
const visitUndo = (v) => {
  const prev = { visitDate: v.visitDate || "", items: clone(v.items || []) };
  return () => updateDoc(doc(db, "visits", v.id), { ...prev, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
};
async function saveVisitTime(v, value) {
  if (!v || !canModify(v)) return;
  const undo = visitUndo(v);
  const items = clone(v.items || []);
  const t = items.find((i) => i.type === "time");
  if (t) t.value = value;
  else items.push({ id: "visitTime", label: "訪問予定時刻", type: "time", value });
  try {
    await updateDoc(doc(db, "visits", v.id), { items, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
    toastUndo(value ? `${fmtHour(value)}に変更しました` : "時間を未定にしました", undo);
    return true;
  } catch (err) { showBanner(err, "訪問予定時刻の変更"); renderVisitList(); return false; }
}
// 訪問日だけを変える（予定の地図の簡易編集から）。「戻る」で元に戻せる
async function saveVisitDate(v, value) {
  if (!v || !canModify(v) || !value) return false;
  const undo = visitUndo(v);
  try {
    await updateDoc(doc(db, "visits", v.id), { visitDate: value, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
    toastUndo(`${dateShortJa(value)}に移しました`, undo);
    return true;
  } catch (err) { showBanner(err, "訪問日の変更"); return false; }
}
/* 業種が空の訪問先を、Googleマップから読み取って自動入力（空の項目だけ埋める） */
$("#visitList").addEventListener("click", async (e) => {
  const fb = e.target.closest("button[data-fillcat]");
  if (!fb) return;
  const v = visits.find((x) => x.id === fb.dataset.fillcat);
  const url = (v?.items || []).find((i) => i.type === "maps" && i.value)?.value;
  if (!v || !canModify(v)) return;
  if (!url) { toast("この訪問先にはGoogleマップのリンクがないので、「編集」から業種を入力してください"); return; }
  const label = fb.textContent;
  fb.disabled = true; fb.textContent = "読み取り中…";
  try {
    lookupCache.delete(url);
    const info = await mapsLookup(url);
    if (!info.ok || !info.category) { toast(info.ok ? "Googleマップに業種の情報がありませんでした。「編集」から入力してください" : (info.error || "読み取れませんでした")); fb.disabled = false; fb.textContent = label; return; }
    const items = clone(v.items || []);
    formats.visit.filter((f) => f.type !== "maps").forEach((f) => {
      const key = LOOKUP_MAP[f.id] || autoKeyByLabel(f.label, f.type);
      if (!key || !info[key]) return;
      let it = items.find((i) => i.id === f.id);
      if (!it) { it = { id: f.id, label: f.label, type: f.type, value: "" }; items.push(it); }
      if (!it.value) it.value = info[key];
    });
    if (!catOf({ items })) items.push({ id: "category", label: "業種", type: "select", value: info.category });
    await updateDoc(doc(db, "visits", v.id), { items, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
    toast(`業種を「${info.category}」に入れました${info.categoryGuess ? "（推定です。違うときは「編集」で直してください）" : ""}`);
  } catch (err) { showBanner(err, "業種の自動入力"); fb.disabled = false; fb.textContent = label; }
});
$("#visitList").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-vmove]");
  if (b) moveVisit(b.dataset.id, Number(b.dataset.vmove));
});

function renderVisitList() {
  if (!currentUser) return;
  renderVisitDaySeg();
  updateCaseNoList();
  refreshPersonOptions();
  refreshIndustryOptions();
  renderPersonCounts();
  const list = filteredVisits();
  const f = $("#visitFilterDate").value;
  if (!list.length) {
    const p = $("#visitPerson").value;
    const who = p === "__me" ? "自分の" : p && p !== NO_PERSON ? `${p}さんの` : "";
    const q = $("#visitSearch").value.trim();
    $("#visitList").innerHTML = `<p class="empty">${q ? `「${esc(q)}」に合う` : ""}${f ? `${fmtDateJa(f)}の` : ""}${esc(who)}訪問予定はありません${p ? "<br><small>担当者を「全員」にすると、ほかの人の予定も見られます</small>" : ""}</p>`;
    return;
  }
  const sort = $("#visitSort").value || "caseDesc";
  const grouped = sort === "dateTime"; // 日付順のときだけ日付ごとに見出しを付ける
  let html = grouped ? "" : `<p class="hint">${list.length}件</p>`;
  let lastDate = null;
  list.forEach((v) => {
    if (grouped && v.visitDate !== lastDate) {
      const count = list.filter((x) => x.visitDate === v.visitDate).length;
      html += `<div class="group-title">${fmtDateJa(v.visitDate)}　${count}件</div>`;
      lastDate = v.visitDate;
    }
    // ml_ で始まる項目は、マップリストの内部用（画面には出さない）
    const items = (v.items || []).filter((i) => !String(i.id || "").startsWith("ml_"));
    let titleIdx = items.findIndex((i) => i.id === "shopName" && i.value);
    if (titleIdx < 0) titleIdx = items.findIndex((i) => i.value && i.type === "text");
    const title = titleIdx >= 0 ? items[titleIdx].value : "（店舗名なし）";
    const subIds = ["area", "prefecture", "city", "ward", "category", "hours"];
    const time = items.find((i) => i.type === "time" && i.value)?.value || "";
    const pp = placeParts(v);
    const cat = industryOf(v);
    const hoursTxt = textOf(v, "hours");
    const when = [
      !grouped && v.visitDate ? `<span class="vdate">${ic("calendar")}${esc(fmtDateJa(v.visitDate))}</span>` : "",
      timeSelectHtml(v, time),
      specText(v) ? `<span class="vdate spec">${ic("clock")}時間指定 ${esc(specText(v))}</span>` : ""
    ].filter(Boolean).join(" ");
    const tags = [["都道府県", pp.prefecture], ["市", pp.city], ["区", pp.ward]]
      .filter(([, val]) => val)
      .map(([k, val]) => `<span class="tag" title="${k}">${esc(val)}</span>`).join("") +
      (cat ? `<span class="tag cat" title="業種">${ic("tag")}${esc(cat)}</span>` : `<span class="tag none" title="業種">${ic("tag")}業種：未取得</span>${canModify(v) ? `<button class="btn small" type="button" data-fillcat="${esc(v.id)}">業種を自動入力</button>` : ""}`);
    const hoursHtml = hoursTxt ? `<p class="visit-hours">${ic("clock")}営業時間：${esc(hoursTxt.split("\n")[0])}${hoursTxt.includes("\n") ? ` <small>ほか（下の「店舗の詳細」に全部あります）</small>` : ""}</p>` : "";
    const moveBtns = sort === "manual" ? `<span class="move-btns"><button class="btn small" type="button" data-vmove="-1" data-id="${esc(v.id)}" title="上へ" aria-label="上へ">${ic("up")}</button><button class="btn small" type="button" data-vmove="1" data-id="${esc(v.id)}" title="下へ" aria-label="下へ">${ic("down")}</button></span>` : "";
    const rest = items.filter((i, k) => k !== titleIdx && !subIds.includes(i.id) && i.id !== "demoUrl" && i.type !== "time" && i.type !== "timespec");
    const main = rest.filter((i) => ["personName", "phone", "maps", "memo"].includes(i.id) || i.type === "maps");
    const more = [...items.filter((i) => i.id === "hours" && i.value), ...rest.filter((i) => !main.includes(i))];
    const actions = canModify(v) ? `
      <span class="btn-row" style="margin:0">
        <button class="btn small" type="button" data-vedit="${esc(v.id)}">編集</button>
        <button class="btn small danger" type="button" data-vdel="${esc(v.id)}">削除</button>
      </span>` : "";
    const caseTag = v.caseNo ? `<span class="case-no case-pick${currentCase() && currentCase().caseNo === v.caseNo ? " sel" : ""}" data-case-pick="${esc(v.caseNo)}" data-case-shop="${esc(shopOf(v) || "")}">${esc(v.caseNo)}</span>` : "";
    const st = visitStatus(v);
    const dupFlag = dupFlagHtml(v);
    html += `<div class="visit-item${st.done ? " is-done" : ""}${dupFlag ? " dup-visit" : ""}">
      ${dupFlag}
      <div class="report-head"><p class="report-title">${esc(cleanName(title) || title)}</p><span class="btn-row" style="margin:0;align-items:center">${caseTag}</span></div>
      <p class="visit-sub">${when}${moveBtns}</p>
      <div class="tags">${tags}</div>
      ${hoursHtml}
      <div class="btn-row visit-status">${st.html}
        ${st.done ? "" : `<button class="btn small primary" type="button" data-report-visit="${esc(v.id)}">この訪問を報告する</button>`}
        ${v.demoUrl ? `<a class="btn small demo-open pill-plate" href="${esc(v.demoUrl)}" target="_blank" rel="noopener">デモサイトを開く</a><button class="btn small pill-plate" type="button" data-copy="${esc(v.demoUrl)}">デモURLをコピー</button>` : ""}
      </div>
      ${visitItemsDl(main)}
      ${more.some((i) => i.value) ? `<details class="report-details"><summary>店舗の詳細（住所・営業時間など）</summary>${itemsDl(more)}</details>` : ""}
      <div class="report-foot"><span>${esc(v.authorEmail)}・${fmtTs(v.createdAt)}</span>${actions}</div>
    </div>`;
  });
  $("#visitList").innerHTML = html;
}

// 訪問先の編集：訪問リストの入力欄に入れて、そこで直す。保存すると同じデータなので、訪問リストと予定の両方に反映される
// 他の画面（予定・後日訪問・地図）から編集を始める：今の画面を覚えてから訪問リストの入力欄へ。保存・やめるで元の画面に戻る
function editVisitFrom(v) {
  const from = currentTabName();
  showTab("visits");
  beginVisitEdit(v);
  visitReturnTab = from && from !== "visits" ? from : null;
}
function beginVisitEdit(v) {
  editingVisitId = v.id;
  editingLater = isLaterVisit(v);
  visitRows = [Object.assign(toValues(v.items), { __marks: Object.fromEntries((v.items || []).filter((i) => i.src).map((i) => [i.id, i])) })];
  $("#visitDate").value = v.visitDate || defaultVisitDate();
  $("#visitFormTitle").textContent = editingLater ? "後日訪問の訪問先を編集" : "訪問先を編集";
  $("#saveVisits").textContent = editingLater ? "訪問日を決めて保存" : "更新する";
  $("#saveLater").textContent = editingLater ? "後日訪問リストのまま更新" : "後日訪問リストに入れる";
  $("#cancelVisitEdit").classList.remove("hidden");
  clearError($("#visitError"));
  renderVisitRows();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
// 訪問先の削除：確認を出してからゴミ箱へ（7日間は元に戻せる）。訪問リストと予定の両方から使う
async function deleteVisitAsk(v) {
  if (!(await askConfirm("この訪問先を削除しますか？（ゴミ箱に7日間残り、その間は元に戻せます）", { danger: true, okText: "削除" }))) return;
  try { await moveToTrash("visits", v); toast("ゴミ箱に移しました（7日間は元に戻せます）"); }
  catch (err) { showBanner(err, "削除"); }
}
$("#visitList").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-vedit], button[data-vdel]");
  if (!btn) return;
  const v = visits.find((x) => x.id === (btn.dataset.vedit || btn.dataset.vdel));
  if (!v || !canModify(v)) return;
  if (btn.dataset.vedit) beginVisitEdit(v);
  else await deleteVisitAsk(v);
});
// 予定タブ（今日・明日・報告漏れ）の編集・削除：訪問リストと同じ動き（同じデータ）
for (const id of ["#todayVisits", "#todayMissing"]) {
  // 予定のカードから、訪問日だけを動かす（編集画面を開かずに。「元に戻す」つき）
  $(id).addEventListener("change", async (e) => {
    const inp = e.target.closest("input[data-sdate]");
    if (!inp || !inp.value) return;
    const v = visits.find((x) => x.id === inp.dataset.sdate);
    if (v && inp.value !== v.visitDate) await saveVisitDate(v, inp.value);
  });
  $(id).addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-sedit], button[data-sdel], button[data-slater], button[data-sng]");
    if (!btn) return;
    const v = visits.find((x) => x.id === (btn.dataset.sedit || btn.dataset.sdel || btn.dataset.slater || btn.dataset.sng));
    if (!v || !canModify(v)) return;
    if (btn.dataset.sedit) editVisitFrom(v);
    else if (btn.dataset.slater) { btn.disabled = true; await moveVisitToLater(v); }
    else if (btn.dataset.sng) { btn.disabled = true; if (!(await setVisitNg(v, true))) btn.disabled = false; }
    else await deleteVisitAsk(v);
  });
}

/* ---------- 後日訪問リスト（日付・時間を決めずに置いておく訪問先） ----------
   データは訪問（visits）のまま、項目に ml_later の印を付けるだけ（マップリストの「後で訪問」と同じリスト）。
   印の付いた訪問は、予定・訪問リスト・地図・集計には出ない。後日訪問リストに入れると訪問日と時刻を空にし、
   「日付を決める」で訪問日（と時刻）を入れて印を外すと、予定に戻る。 */
const laterVisits = () => mlAllVisits.filter((v) => isLaterVisit(v) && !isNgVisit(v));

/* ---------- 訪問NGリスト（閉業した店など、予定から外して NG として残す） ----------
   データは訪問（visits）のまま、項目に ml_ng の印を付けるだけ（後日訪問リストと同じ仕組み）。
   印の付いた訪問は、予定・後日訪問・訪問リスト・地図・集計には出ない。訪問日などはそのまま残すので、
   「予定に戻す」で印を外すと元の場所（予定、または後日訪問リスト）に戻る。
   予定タブのリンクと右上メニューは、どちらも同じ画面（#tab-ng）・同じデータ（ngVisits）を開く。 */
const ngVisits = () => mlAllVisits.filter(isNgVisit);
async function setVisitNg(v, on) {
  if (!v || !canModify(v)) return false;
  const items = clone(v.items || []).filter((i) => i.id !== "ml_ng");
  if (on) items.push({ ...NG_ITEM });
  const undo = visitUndo(v);
  try {
    await updateDoc(doc(db, "visits", v.id), { items, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
    const name = shopOf(v) || v.caseNo || "訪問先";
    if (on) toastUndo(`「${name}」を訪問NGリストに入れました`, undo);
    else toast(`「${name}」を予定に戻しました`);
    return true;
  } catch (err) { showBanner(err, on ? "訪問NGへの移動" : "予定への戻し"); return false; }
}
function renderNg() {
  const all = ngVisits();
  const n = all.length;
  const cnt = $("#ngCount");
  if (cnt) { cnt.textContent = n ? String(n) : ""; cnt.classList.toggle("hidden", !n); }
  const link = $("#todayNgLabel");
  if (link) link.textContent = `訪問NGリスト（${n}件）`;
  const box = $("#ngList");
  if (!box) return;
  const q = ($("#ngSearch")?.value || "").trim().toLowerCase();
  const list = all.filter((v) => keywordMatch(v, q)).sort((a, b) => caseNum(b) - caseNum(a));
  box.innerHTML = list.length
    ? `<p class="hint">${list.length}件${list.length !== n ? `（全部で${n}件）` : ""}</p>` + list.map((v) => {
        const maps = mapsUrlOf(v);
        const can = canModify(v);
        const by = String(v.updatedBy || "").toLowerCase();
        return `<div class="mini-row ng-row">
      <div class="mini-main">
        <div class="mini-title">${v.caseNo ? `<span class="case-no">${esc(v.caseNo)}</span>` : ""}<span class="mini-shop">${esc(shopOf(v) || "（店舗名なし）")}</span></div>
        <div class="mini-sub">${[placeOf(v), industryOf(v), personOf(v)].filter(Boolean).map(esc).join(" · ")}</div>
        ${memoHtml(v)}
        ${textOf(v, "ml_ngreason") ? `<div class="mini-sub">理由：${esc(textOf(v, "ml_ngreason"))}</div>` : ""}
        ${by ? `<div class="mini-sub">${esc(members?.names?.[by] || by.split("@")[0])}が訪問NGにしました</div>` : ""}
      </div>
      <div class="btn-row" style="margin:0">
        ${maps ? `<a class="btn small pill-plate" href="${esc(maps)}" target="_blank" rel="noopener">地図</a>` : ""}
        ${can ? `<div class="btn-row row-actions"><button class="btn small primary" type="button" data-ng-back="${esc(v.id)}">${ic("undo")}予定に戻す</button><button class="btn small danger" type="button" data-ng-del="${esc(v.id)}">削除</button></div>` : `<p class="trash-note">戻せるのは、登録した本人か管理者です。</p>`}
      </div>
    </div>`;
      }).join("")
    : `<p class="empty">${n ? "条件に合う店舗はありません" : "訪問NGリストは空です<br><small>予定の「訪問NG」から入れられます</small>"}</p>`;
}
// 以前のマップリストの訪問NG（vla_blocks）は、訪問NGリストへ移したあとも残してある。ここで解除・削除したら、同じ店の分も外す
// （残すと、次にマップリストを開いたときに、また訪問NGに戻ってしまう）。移していない店・失敗は無視
function legacyNgClear(v) {
  const id = (v.items || []).find((i) => i.id === "ml_placeId")?.value;
  if (!id || !currentUser) return;
  deleteDoc(doc(db, "vla_blocks", encodeURIComponent(String(id)))).catch(() => { /* なければ何もしない */ });
}
$("#ngSearch")?.addEventListener("input", renderNg);
$("#ngList")?.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-ng-back], button[data-ng-del]");
  if (!btn) return;
  const v = ngVisits().find((x) => x.id === (btn.dataset.ngBack || btn.dataset.ngDel));
  if (!v || !canModify(v)) return;
  btn.disabled = true;
  if (btn.dataset.ngBack) { if (!(await setVisitNg(v, false))) btn.disabled = false; else legacyNgClear(v); }
  else { await deleteVisitAsk(v); btn.disabled = false; legacyNgClear(v); } // 削除：確認のあとゴミ箱へ（7日間は元に戻せる。完全に消えるのは7日後）
});
$("#todayNgBtn")?.addEventListener("click", () => showTab("ng"));
// 予定から後日訪問リストへ（訪問日・時刻は空にする）
async function moveVisitToLater(v) {
  if (!v || !canModify(v)) return false;
  const items = clone(v.items || []).filter((i) => i.id !== "ml_later").map((i) => (i.type === "time" ? { ...i, value: "" } : i));
  items.push({ ...LATER_ITEM });
  const undo = visitUndo(v);
  try {
    await updateDoc(doc(db, "visits", v.id), { visitDate: "", items, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
    toastUndo(`「${shopOf(v) || v.caseNo || "訪問先"}」を後日訪問リストに入れました`, undo);
    return true;
  } catch (err) { showBanner(err, "後日訪問リストへの移動"); renderToday(); return false; }
}
// 後日訪問リストから予定へ（訪問日は必須、時刻は空でもよい）
async function planLaterVisit(v, date, time, quiet = false) {
  if (!v || !canModify(v) || !date) return false;
  const items = clone(v.items || []).filter((i) => i.id !== "ml_later");
  const t = items.find((i) => i.type === "time");
  if (t) t.value = time || "";
  else if (time) items.push({ id: "visitTime", label: "訪問予定時刻", type: "time", value: time });
  const undo = visitUndo(v);
  try {
    await updateDoc(doc(db, "visits", v.id), { visitDate: date, items, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
    if (!quiet) toastUndo(`${dateShortJa(date)}${time ? ` ${fmtHour(time)}` : ""}の予定に入れました`, undo);
    return true;
  } catch (err) { showBanner(err, "予定への移動"); return false; }
}
let laterPlanId = null; // 「日付を決める」を開いている訪問
const laterChecked = new Set(); // まとめて予定に入れる対象に選んだ訪問
function laterRowHtml(v) {
  const maps = mapsUrlOf(v);
  const can = canModify(v);
  const plan = laterPlanId === v.id && can ? `<div class="later-plan">
      <label>訪問日<input type="date" data-lp-date value="${esc(tomorrow())}" min="${esc(today())}"></label>
      <label>訪問予定時刻（なくても可）<span class="time-field"><input type="hidden" data-field-id="laterPlanTime" data-lp-time value=""><button type="button" class="time-btn empty-val" data-timepick="訪問予定時刻">時間を選ぶ</button></span></label>
      <div class="btn-row"><button class="btn small primary" type="button" data-lp-ok="${esc(v.id)}">予定に入れる</button><button class="btn small ghost" type="button" data-lp-cancel>やめる</button></div>
    </div>` : "";
  return `<div class="mini-row later-row">
    <div class="mini-main">
      <div class="mini-title">${can ? `<input type="checkbox" class="later-check" data-lp-check="${esc(v.id)}" aria-label="まとめて予定に入れる対象にする"${laterChecked.has(v.id) ? " checked" : ""}>` : ""}${v.caseNo ? `<span class="case-no case-pick${currentCase() && currentCase().caseNo === v.caseNo ? " sel" : ""}" data-case-pick="${esc(v.caseNo)}" data-case-shop="${esc(shopOf(v) || "")}">${esc(v.caseNo)}</span>` : ""}<span class="mini-shop">${esc(shopOf(v) || "（店舗名なし）")}</span></div>
      <div class="mini-sub">${[placeOf(v), industryOf(v), personOf(v)].filter(Boolean).map(esc).join(" · ")}</div>
      ${memoHtml(v)}
    </div>
    <div class="btn-row" style="margin:0">
      ${maps ? `<a class="btn small pill-plate" href="${esc(maps)}" target="_blank" rel="noopener">地図</a><button class="btn small pill-plate" type="button" data-copy="${esc(maps)}">MapURLをコピー</button>` : ""}
      ${can && laterPlanId !== v.id ? `<button class="btn small primary" type="button" data-lp-open="${esc(v.id)}">${ic("calendar")}日付を決める</button>` : ""}
      ${can ? `<div class="btn-row row-actions"><button class="btn small" type="button" data-ledit="${esc(v.id)}">編集</button><button class="btn small danger" type="button" data-ldel="${esc(v.id)}">削除</button></div>` : ""}
    </div>
    ${plan}
  </div>`;
}
function renderLater() {
  if (!currentUser || !$("#laterList")) return;
  const all = laterVisits();
  // 担当者の選択肢（後日訪問リストにいる人だけ）
  const sel = $("#laterPerson"), cur = wantedValue(sel, "");
  const names = [...new Set(all.map(personOf).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ja"));
  sel.innerHTML = `<option value="">全員</option><option value="__me">自分${myName ? `（${esc(myName)}）` : ""}</option>` +
    names.filter((n) => n !== myName).map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("") + `<option value="${NO_PERSON}">担当者なし</option>`;
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "";
  const q = $("#laterSearch").value.trim().toLowerCase();
  const list = all.filter((v) => personMatch(v, sel.value) && keywordMatch(v, q)).sort((a, b) => caseNum(b) - caseNum(a));
  if (laterPlanId && !list.some((v) => v.id === laterPlanId)) laterPlanId = null;
  for (const id of [...laterChecked]) if (!all.some((v) => v.id === id)) laterChecked.delete(id);
  const bulkBar = list.some((v) => canModify(v))
    ? `<div class="later-bulk"><label>まとめて予定に入れる日<input type="date" id="laterBulkDate" value="${esc(tomorrow())}" min="${esc(today())}"></label>
        <button class="btn small primary" type="button" id="laterBulkGo"${laterChecked.size ? "" : " disabled"}>${ic("calendar")}選んだ${laterChecked.size}件を予定に入れる</button></div>` : "";
  $("#laterList").innerHTML = list.length
    ? `<p class="hint">${list.length}件${list.length !== all.length ? `（全部で${all.length}件）` : ""}</p>` + bulkBar + list.map(laterRowHtml).join("")
    : `<p class="empty">${all.length ? "条件に合う訪問先はありません" : "後日訪問リストは空です<br><small>訪問リストの入力や予定の「後日訪問リストへ」から入れられます</small>"}</p>`;
}
$("#laterSearch").addEventListener("input", renderLater);
$("#laterPerson").addEventListener("change", renderLater);
// 後日訪問リストから、選んだ訪問をまとめて予定に入れる（時刻は空のまま）
$("#laterList").addEventListener("change", (e) => {
  const c = e.target.closest("input[data-lp-check]");
  if (!c) return;
  if (c.checked) laterChecked.add(c.dataset.lpCheck); else laterChecked.delete(c.dataset.lpCheck);
  const go = $("#laterBulkGo");
  if (go) { go.disabled = !laterChecked.size; go.innerHTML = `${ic("calendar")}選んだ${laterChecked.size}件を予定に入れる`; }
});
$("#laterList").addEventListener("click", async (e) => {
  const go = e.target.closest("#laterBulkGo");
  if (!go) return;
  const date = $("#laterBulkDate")?.value;
  if (!date) { toast("予定に入れる日を選んでください"); return; }
  const targets = laterVisits().filter((v) => laterChecked.has(v.id) && canModify(v));
  if (!targets.length) return;
  go.disabled = true;
  const undos = targets.map(visitUndo);
  let ok = 0;
  for (const v of targets) { if (await planLaterVisit(v, date, "", true)) { ok++; laterChecked.delete(v.id); } }
  renderLater();
  if (ok) toastUndo(`${ok}件を${dateShortJa(date)}の予定に入れました`, async () => { for (const u of undos) await u(); });
});
$("#laterList").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-lp-open], button[data-lp-cancel], button[data-lp-ok], button[data-ledit], button[data-ldel]");
  if (!btn) return;
  if (btn.hasAttribute("data-lp-cancel")) { laterPlanId = null; renderLater(); return; }
  const id = btn.dataset.lpOpen || btn.dataset.lpOk || btn.dataset.ledit || btn.dataset.ldel;
  const v = laterVisits().find((x) => x.id === id);
  if (!v || !canModify(v)) return;
  if (btn.dataset.lpOpen) {
    laterPlanId = v.id; renderLater();
    $("#laterList [data-lp-date]")?.focus();
  } else if (btn.dataset.lpOk) {
    const box = btn.closest(".later-plan");
    const date = box.querySelector("[data-lp-date]").value, time = snap10(box.querySelector("[data-lp-time]").value);
    if (!date) { toast("訪問日を選んでください"); return; }
    btn.disabled = true;
    if (await planLaterVisit(v, date, time)) { laterPlanId = null; renderLater(); }
    else btn.disabled = false;
  } else if (btn.dataset.ledit) editVisitFrom(v);
  else await deleteVisitAsk(v);
});

/* ---------- ゴミ箱（削除した訪問先・完了報告を7日間残す） ----------
   削除すると、データはすぐには消さず trashedAt（削除した日時）を付けて残す。
   画面（予定・訪問リスト・報告一覧・集計・CSV・マップリスト）には出さず、ゴミ箱にだけ出す。
   7日経ったものは、削除した本人か管理者がアプリを開いたときに完全に削除する（それまでもどこにも出さない）。
   データベースの権限ルールは今のまま（編集・削除できる人＝本人か管理者が、ゴミ箱に移す・戻す・完全に削除する）。 */
const TRASH_DAYS = 7, DAY_MS = 86400000;
let trashReports = [], trashVisits = [];
const trashPurging = new Set();
const isTrashed = (x) => !!x && x.trashedAt !== undefined; // 保存中（時刻がまだ決まっていない＝null）も含む
const trashedMs = (x) => (x.trashedAt && typeof x.trashedAt.toMillis === "function") ? x.trashedAt.toMillis() : Date.now();
const trashLeftMs = (x) => trashedMs(x) + TRASH_DAYS * DAY_MS - Date.now();
function trashLeftText(x) {
  const left = trashLeftMs(x);
  if (left >= DAY_MS) return `あと${Math.ceil(left / DAY_MS)}日で完全に削除されます`;
  return `あと${Math.max(1, Math.ceil(left / 3600000))}時間で完全に削除されます`;
}
async function moveToTrash(col, x) {
  const keep = col === "reports" ? naKeepFields(x) : {};
  await updateDoc(doc(db, col, x.id), { ...keep, trashedAt: serverTimestamp(), trashedBy: currentUser.email });
}
async function restoreFromTrash(col, x) {
  const keep = col === "reports" ? naKeepFields(x) : {};
  await updateDoc(doc(db, col, x.id), { ...keep, trashedAt: deleteField(), trashedBy: deleteField() });
}
// 7日経ったものを完全に削除する（自分で消せるものだけ。消せないものは、本人か管理者が開いたときに消える）
function purgeExpiredTrash() {
  if (!currentUser) return;
  for (const [col, list] of [["reports", trashReports], ["visits", trashVisits]]) {
    for (const x of list) {
      if (!x.trashedAt || trashLeftMs(x) > 0 || !canModify(x) || trashPurging.has(x.id)) continue;
      trashPurging.add(x.id);
      deleteDoc(doc(db, col, x.id)).then(() => { if (col === "reports") deletePhotos(photoIdsOf(x.items)); }).catch(() => trashPurging.delete(x.id)); // 失敗したら次の機会にもう一度。報告の写真も一緒に消す
    }
  }
}
setInterval(purgeExpiredTrash, 30 * 60000); // 開いたままでも30分ごとに見直す
function trashItems() {
  return [
    ...trashReports.map((x) => ({ col: "reports", x })),
    ...trashVisits.map((x) => ({ col: "visits", x }))
  ].filter((t) => trashLeftMs(t.x) > 0).sort((a, b) => trashedMs(b.x) - trashedMs(a.x));
}
function updateTrashCount() {
  const n = trashItems().length;
  const el = $("#trashCount");
  if (el) { el.textContent = n ? String(n) : ""; el.classList.toggle("hidden", !n); }
}
function renderTrash() {
  updateTrashCount();
  const box = $("#trashList");
  if (!box) return;
  const list = trashItems();
  if (!list.length) { box.innerHTML = `<p class="empty">ゴミ箱は空です。</p>`; return; }
  const restorable = list.filter(({ x }) => canModify(x)).length;
  box.innerHTML = (restorable > 1 ? `<div class="btn-row"><button class="btn small" type="button" id="trashRestoreAll">${ic("undo")}元に戻せる${restorable}件をすべて元に戻す</button></div>` : "") + list.map(({ col, x }) => {
    const isVisit = col === "visits";
    const title = isVisit ? (shopOf(x) || "（店舗名なし）") : reportTitle(x);
    const sub = [
      isVisit ? "訪問先" : "完了報告",
      x.caseNo || itemVal(x.items, "caseNo") || "",
      isVisit && x.visitDate ? `訪問 ${dateShortJa(x.visitDate)}` : ""
    ].filter(Boolean).map((s) => `<span>${esc(s)}</span>`).join("");
    const by = String(x.trashedBy || "").toLowerCase();
    const who = by ? `${members?.names?.[by] || by.split("@")[0]}が削除` : "削除";
    const when = x.trashedAt ? fmtTs(x.trashedAt) : "たった今";
    const acts = canModify(x) ? `<div class="btn-row trash-acts">
        <button class="btn small" type="button" data-trestore="${esc(x.id)}" data-col="${col}">${ic("undo")}元に戻す</button>
        <button class="btn small danger" type="button" data-tpurge="${esc(x.id)}" data-col="${col}">完全に削除</button>
      </div>` : `<p class="trash-note">元に戻せるのは、作った本人か管理者です。</p>`;
    return `<div class="trash-item">
      <p class="trash-title">${esc(title)}</p>
      <p class="trash-sub">${sub}</p>
      <p class="trash-when">${esc(who)}・${esc(when)}</p>
      <p class="trash-left">${esc(trashLeftText(x))}</p>
      ${acts}
    </div>`;
  }).join("");
}
$("#trashList")?.addEventListener("click", async (e) => {
  const all = e.target.closest("#trashRestoreAll");
  if (all) {
    const targets = trashItems().filter(({ x }) => canModify(x));
    if (!(await askConfirm(`${targets.length}件をすべて元に戻しますか？`, { okText: "元に戻す" }))) return;
    all.disabled = true;
    let ok = 0, ng = 0;
    for (const { col, x } of targets) { try { await restoreFromTrash(col, x); ok++; } catch (err) { ng++; } }
    toast(`${ok}件を元に戻しました${ng ? `（${ng}件は戻せませんでした）` : ""}`);
    return;
  }
  const btn = e.target.closest("button[data-trestore], button[data-tpurge]");
  if (!btn) return;
  const col = btn.dataset.col === "reports" ? "reports" : "visits";
  const id = btn.dataset.trestore || btn.dataset.tpurge;
  const x = (col === "reports" ? trashReports : trashVisits).find((t) => t.id === id);
  if (!x || !canModify(x)) return;
  btn.disabled = true;
  try {
    if (btn.dataset.trestore) {
      await restoreFromTrash(col, x);
      toast(col === "reports" ? "完了報告を元に戻しました" : "訪問先を元に戻しました");
    } else {
      if (!(await askConfirm("完全に削除しますか？（元に戻せなくなります）", { danger: true, okText: "完全に削除" }))) { btn.disabled = false; return; }
      await deleteDoc(doc(db, col, x.id));
      if (col === "reports") deletePhotos(photoIdsOf(x.items));
      toast("完全に削除しました");
    }
  } catch (err) { btn.disabled = false; showBanner(err, btn.dataset.trestore ? "元に戻す" : "完全に削除"); }
});

/* ---------- ヒアリング回答（制作ヒアリングシートで送られたもの。/api/hearing から読む） ---------- */
let hearingItems = [];
async function loadHearings() {
  const box = $("#hearingList");
  if (!box || !currentUser) return;
  try {
    const t = await currentUser.getIdToken();
    const r = await fetch("/api/hearing", { headers: { Authorization: `Bearer ${t}` }, cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || `読み込めませんでした（${r.status}）`);
    hearingItems = j.items || [];
    renderHearings();
  } catch (e) { box.innerHTML = `<p class="empty">${esc(e.message || "読み込めませんでした")}</p>`; }
}
function renderHearings() {
  const box = $("#hearingList");
  if (!box) return;
  if (!hearingItems.length) { box.innerHTML = `<p class="empty">まだ回答はありません。</p>`; return; }
  box.innerHTML = hearingItems.map((h) => {
    const rows = Object.entries(h.answers || {}).filter(([k, v]) => v && k !== "submittedAt")
      .map(([k, v]) => `<dt>${esc((h.labels || {})[k] || k)}</dt><dd>${esc(v)}</dd>`).join("");
    const when = h.submittedAt ? new Date(h.submittedAt).toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "short" }) : "";
    const v = h.caseNo ? visits.find((x) => norm(x.caseNo) === norm(h.caseNo)) : null;
    return `<div class="trash-item">
      <p class="trash-title">${h.caseNo ? `<span class="case-no">${esc(h.caseNo)}</span> ` : ""}${esc(h.shop || (v && shopOf(v)) || "（店舗名なし）")}</p>
      <p class="trash-when">${esc(when)}</p>
      <details class="report-details"><summary>回答を表示</summary><dl class="items">${rows}</dl></details>
      <div class="btn-row trash-acts"><button class="btn small danger" type="button" data-hdel="${esc(h.id)}">削除</button></div>
    </div>`;
  }).join("");
}
$("#hearingList")?.addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-hdel]");
  if (!b) return;
  if (!(await askConfirm("このヒアリング回答を削除しますか？（元に戻せません）", { danger: true, okText: "削除" }))) return;
  b.disabled = true;
  try {
    const t = await currentUser.getIdToken();
    const r = await fetch(`/api/hearing?id=${encodeURIComponent(b.dataset.hdel)}`, { method: "DELETE", headers: { Authorization: `Bearer ${t}` } });
    if (!r.ok) throw new Error(`削除できませんでした（${r.status}）`);
    hearingItems = hearingItems.filter((h) => h.id !== b.dataset.hdel);
    renderHearings();
    toast("削除しました");
  } catch (err) { b.disabled = false; showBanner(err, "ヒアリング回答の削除"); }
});

/* ---------- フォーマット編集（管理者のみ） ---------- */
document.querySelectorAll(".sub-tab").forEach((b) => b.addEventListener("click", () => {
  adminSection = b.dataset.fmt;
  document.querySelectorAll(".sub-tab").forEach((x) => x.classList.toggle("active", x === b));
  renderFieldEditor();
}));

function renderFieldEditor() {
  if (!isAdmin()) return;
  if (!drafts[adminSection]) drafts[adminSection] = clone(formats[adminSection]);
  const fields = drafts[adminSection];
  $("#fmtHint").textContent = FORMATS[adminSection].hint;
  $("#fmtSection").innerHTML = "";

  const typeOpts = (cur) => Object.entries(TYPE_LABELS)
    .map(([v, l]) => `<option value="${v}"${v === cur ? " selected" : ""}>${l}</option>`).join("");

  $("#fieldEditor").innerHTML = fields.map((f, i) => `
    <div class="field-row" data-index="${i}">
      <div class="field-row-grid">
        <label>項目名<input type="text" data-prop="label" value="${esc(f.label)}"></label>
        <label>種類<select data-prop="type"${f.locked ? " disabled" : ""}>${typeOpts(f.type)}</select></label>
      </div>
      ${f.type === "select" ? `<label>選択肢（1行に1つ）<textarea data-prop="options" rows="4">${esc((f.options || []).join("\n"))}</textarea></label>` : ""}
      <label class="check"><input type="checkbox" data-prop="required"${f.required ? " checked" : ""}> 必須にする</label>
      ${f.locked ? `<p class="locked">固定項目（削除・種類の変更はできません。名前・必須・並び順は変更できます）</p>` : ""}
      <div class="btn-row">
        <button class="btn small" type="button" data-move="-1"${i === 0 ? " disabled" : ""}>${ic("up")}上へ</button>
        <button class="btn small" type="button" data-move="1"${i === fields.length - 1 ? " disabled" : ""}>${ic("down")}下へ</button>
        ${f.locked ? "" : `<button class="btn small danger" type="button" data-remove>削除</button>`}
      </div>
    </div>`).join("");
}

$("#fieldEditor").addEventListener("input", (e) => {
  const row = e.target.closest(".field-row");
  if (!row) return;
  const f = drafts[adminSection][+row.dataset.index];
  const prop = e.target.dataset.prop;
  if (prop === "label") f.label = e.target.value;
  if (prop === "options") f.options = e.target.value.split("\n").map((s) => s.trim()).filter(Boolean);
  if (prop === "required") f.required = e.target.checked;
});

$("#fieldEditor").addEventListener("change", (e) => {
  if (e.target.dataset.prop !== "type") return;
  const f = drafts[adminSection][+e.target.closest(".field-row").dataset.index];
  f.type = e.target.value;
  if (f.type === "select" && !f.options) f.options = [];
  renderFieldEditor();
});

$("#fieldEditor").addEventListener("click", async (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  const i = +btn.closest(".field-row").dataset.index;
  const fields = drafts[adminSection];
  if (btn.dataset.move) {
    const j = i + Number(btn.dataset.move);
    [fields[i], fields[j]] = [fields[j], fields[i]];
  }
  if (btn.dataset.remove !== undefined) {
    if (fields[i].locked) return;
    if (!(await askConfirm(`項目「${fields[i].label}」を削除しますか？（過去に入力済みの内容は残ります）`, { danger: true, okText: "削除" }))) return;
    fields.splice(i, 1);
  }
  renderFieldEditor();
});

$("#addField").addEventListener("click", () => {
  drafts[adminSection].push({ id: "f_" + Date.now().toString(36), label: "新しい項目", type: "text", required: false });
  renderFieldEditor();
});

$("#saveFormat").addEventListener("click", async () => {
  if (!isAdmin()) return;
  const fields = drafts[adminSection];
  if (!fields.length) { toast("項目を1つ以上残してください"); return; }
  if (fields.some((f) => !f.label.trim())) { toast("項目名が空の項目があります"); return; }
  if (fields.some((f) => f.type === "select" && !(f.options || []).length)) { toast("選択式の項目に選択肢を入れてください"); return; }
  try {
    const data = {
      fields: fields.map((f) => ({ ...f, label: f.label.trim() })),
      updatedAt: serverTimestamp(),
      updatedBy: currentUser.email
    };
    if (adminSection === "visit") data.autoFieldsAdded = true;
    if (adminSection === "report") { data.photoFieldAdded = true; data.wealthFieldAdded = true; data.explainTimeFieldAdded = true; data.visitDateFieldAdded = true; }
    await setDoc(doc(db, "settings", FORMATS[adminSection].doc), data);
    toast(`「${FORMATS[adminSection].title}」のフォーマットを保存しました`);
  } catch (err) {
    showBanner(err, "フォーマットの保存");
  }
});

renderVisitRows();

/* =====================================================================
   追加機能：許可制・今日・報告連携・重複チェック・写真・下書き・CSV・集計・Claude連携
   ===================================================================== */

/* ---------- 承認待ち（申請） ---------- */
let accessRequests = [];
function renderPending() {
  $("#pendingEmail").textContent = currentUser?.email || "";
  $("#pendingVerify").classList.toggle("hidden", !!currentUser?.emailVerified);
  getDoc(doc(db, "accessRequests", currentUser.uid)).then((s) => {
    if (s.exists()) {
      $("#pendingStatus").textContent = "申請済みです。管理者が許可すると、この画面が自動で切り替わります。";
      if (!$("#reqName").value) $("#reqName").value = s.data().name || "";
    } else {
      $("#pendingStatus").textContent = !membersLoaded ? "" : "まだ申請していません。お名前を入れて「利用を申請する」を押してください。";
    }
  }).catch(() => {});
}
$("#sendRequest").addEventListener("click", async () => {
  const name = $("#reqName").value.trim();
  if (!name) { toast("お名前を入力してください"); return; }
  try {
    await setDoc(doc(db, "accessRequests", currentUser.uid), {
      email: myEmail(), name, verified: !!currentUser.emailVerified, createdAt: serverTimestamp()
    });
    $("#pendingStatus").textContent = "申請しました。管理者が許可すると、この画面が自動で切り替わります。";
    toast("利用を申請しました");
  } catch (err) { showError($("#pendingStatus"), err, "利用の申請"); }
});
$("#copyMyEmail").addEventListener("click", () => copyText(currentUser?.email || ""));

/* ---------- メンバー管理（管理者） ---------- */
async function updateMembers(fn) {
  const ref = doc(db, "settings", "members");
  await runTransaction(db, async (tx) => {
    const s = await tx.get(ref);
    const d = s.exists() ? s.data() : {};
    const next = { emails: [...(d.emails || [])], admins: [...(d.admins || [])], names: { ...(d.names || {}) } };
    fn(next);
    next.emails = [...new Set(next.emails.map((e) => e.toLowerCase()))].sort();
    next.admins = [...new Set(next.admins.map((e) => e.toLowerCase()))].sort();
    tx.set(ref, { ...next, updatedAt: serverTimestamp(), updatedBy: myEmail() });
  });
}
function renderMembers() {
  if (!isAdmin() || !$("#memberList")) return;
  const all = [...new Set([ADMIN_EMAIL, ...(members.admins || []), ...(members.emails || [])])];
  $("#memberList").innerHTML = `<p class="hint">メンバー ${all.length}人</p>` + all.map((e) => {
    const owner = e === ADMIN_EMAIL;
    const admin = owner || (members.admins || []).includes(e);
    const name = members.names?.[e] || "";
    return `<div class="member-row">
      <span class="m-email">${esc(e)}${name ? `<small>（${esc(name)}）</small>` : ""}</span>
      <span class="badge ${admin ? "ok" : ""}">${owner ? "オーナー" : admin ? "管理者" : "メンバー"}</span>
      ${owner ? "" : `<span class="btn-row" style="margin:0">
        <button class="btn small" type="button" data-role="${esc(e)}">${admin ? "メンバーにする" : "管理者にする"}</button>
        <button class="btn small danger" type="button" data-unmember="${esc(e)}">利用を止める</button></span>`}
    </div>`;
  }).join("");
  const pend = accessRequests.filter((r) => !all.includes((r.email || "").toLowerCase()));
  $("#requestList").innerHTML = pend.length ? `<div class="req-box"><b>${ic("bell")}利用申請 ${pend.length}件</b>` + pend.map((r) => `
    <div class="member-row">
      <span class="m-email">${esc(r.email)}<small>（${esc(r.name || "")}）</small>${r.verified ? "" : '<small class="warn-text">※メール未確認</small>'}</span>
      <span class="btn-row" style="margin:0">
        <button class="btn small primary" type="button" data-approve="${esc(r.id)}">許可する</button>
        <button class="btn small" type="button" data-deny="${esc(r.id)}">却下</button>
      </span>
    </div>`).join("") + "</div>" : "";
}
$("#addMember").addEventListener("click", async () => {
  const email = $("#newMemberEmail").value.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast("メールアドレスの形式が正しくありません"); return; }
  const role = $("#newMemberRole").value;
  try {
    await updateMembers((m) => { m.emails.push(email); if (role === "admin") m.admins.push(email); });
    $("#newMemberEmail").value = "";
    toast(`${email} を追加しました`);
  } catch (err) { showBanner(err, "メンバーの追加"); }
});
$("#tab-admin").addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  try {
    if (b.dataset.role) {
      const em = b.dataset.role;
      const toAdmin = !(members.admins || []).includes(em);
      await updateMembers((m) => { m.emails.push(em); m.admins = toAdmin ? [...m.admins, em] : m.admins.filter((x) => x !== em); });
      toast(toAdmin ? `${em} を管理者にしました` : `${em} をメンバーにしました`);
    }
    if (b.dataset.unmember) {
      const em = b.dataset.unmember;
      if (!(await askConfirm(`${em} の利用を止めますか？（これまでの報告は残ります）`, { danger: true, okText: "利用を止める" }))) return;
      await updateMembers((m) => { m.emails = m.emails.filter((x) => x !== em); m.admins = m.admins.filter((x) => x !== em); });
      toast(`${em} の利用を止めました`);
    }
    if (b.dataset.approve) {
      const r = accessRequests.find((x) => x.id === b.dataset.approve);
      if (!r) return;
      await updateMembers((m) => { m.emails.push(r.email); if (r.name) m.names[r.email.toLowerCase()] = r.name; });
      await deleteDoc(doc(db, "accessRequests", r.id));
      toast(`${r.name || r.email} さんを許可しました`);
    }
    if (b.dataset.deny) {
      await deleteDoc(doc(db, "accessRequests", b.dataset.deny));
      toast("申請を却下しました");
    }
  } catch (err) { showBanner(err, "メンバーの変更"); }
});

/* ---------- 訪問と報告をつなげる ---------- */
// 後日訪問に動かした案件の報告も、店舗名・住所・担当者がたどれるように、後日訪問も含む一覧（mlAllVisits）から探す
// 一覧を描くたびに全件を総当たりしないよう、案件番号ごとの索引を持つ（元の配列が入れ替わるか件数が変わった時だけ作り直す）
let _idxVisits = null, _idxVisitsLen = -1, _idxAll = null, _idxAllLen = -1, _visitByCase = new Map(), _allByCase = new Map();
function indexByCase(list) {
  const m = new Map();
  for (const x of list) { const k = norm(x.caseNo); if (k && !m.has(k)) m.set(k, x); }
  return m;
}
function visitByCaseNo(k) {
  if (_idxVisits !== visits || _idxVisitsLen !== visits.length) { _visitByCase = indexByCase(visits); _idxVisits = visits; _idxVisitsLen = visits.length; }
  if (_visitByCase.has(k)) return _visitByCase.get(k);
  if (_idxAll !== mlAllVisits || _idxAllLen !== mlAllVisits.length) { _allByCase = indexByCase(mlAllVisits); _idxAll = mlAllVisits; _idxAllLen = mlAllVisits.length; }
  return _allByCase.get(k) || null;
}
const visitOfReport = (r) => { const k = norm(caseNoOfReport(r)); return k ? visitByCaseNo(k) : null; };
/* 報告一覧の「案件名」は店舗名 */
const reportTitle = (r) => { const v = visitOfReport(r); return (v && shopOf(v)) || itemVal(r.items, "caseName") || itemVal(r.items, "visitTo") || "（店舗名なし）"; };
const caseNoOfReport = (r) => (r.items || []).find((i) => i.type === "caseNo" && i.value)?.value || "";
let _idxReports = null, _idxReportsLen = -1, _reportsByCase = new Map();
function reportsOfCase(no) {
  const k = norm(no);
  if (!k) return [];
  if (_idxReports !== reports || _idxReportsLen !== reports.length) {
    _reportsByCase = new Map();
    for (const r of reports) { const c = norm(caseNoOfReport(r)); if (c) (_reportsByCase.get(c) || _reportsByCase.set(c, []).get(c)).push(r); }
    _idxReports = reports; _idxReportsLen = reports.length;
  }
  return _reportsByCase.get(k) || [];
}
function visitStatus(v) {
  const rs = reportsOfCase(v.caseNo);
  if (!rs.length) return { done: false, html: `<span class="badge st-todo">未報告</span>` };
  const latest = [...rs].sort((a, b) => tsNum(b.createdAt) - tsNum(a.createdAt))[0];
  const res = itemVal(latest.items, "result");
  return { done: true, result: res, html: `<span class="badge st-done ${RESULT_CLASS[res] || ""}">報告済み${res ? `・${esc(res)}` : ""}</span>` };
}
/* 訪問から「報告する」→ 完了報告に案件番号を入れて自動入力 */
function reportFromVisit(v) {
  const from = currentTabName();
  resetForm();
  reportReturnTab = from && from !== "form" ? from : "today";
  showTab("form");
  const el = [...document.querySelectorAll("#reportCases [data-field-id]")].find((x) => formats.report.find((f) => f.id === x.dataset.fieldId)?.type === "caseNo");
  if (el && v.caseNo) { el.value = v.caseNo; fillFromCaseNo(el); }
  // デモサイトURLが自動登録されていれば入れる
  if (v.demoUrl) {
    const d = document.querySelector('#reportCases [data-field-id="demoUrl"]');
    if (d && !d.value) d.value = v.demoUrl;
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-report-visit]");
  if (!b) return;
  const v = visits.find((x) => x.id === b.dataset.reportVisit);
  if (v) reportFromVisit(v);
});

/* ---------- 今日 ---------- */
function mapsDirUrl(list) {
  const dest = (v) => textOf(v, "address") || [shopOf(v), placeOf(v)].filter(Boolean).join(" ");
  const stops = list.map(dest).filter(Boolean);
  if (!stops.length) return "";
  const u = new URL("https://www.google.com/maps/dir/");
  u.searchParams.set("api", "1");
  u.searchParams.set("destination", stops[stops.length - 1]);
  if (stops.length > 1) u.searchParams.set("waypoints", stops.slice(0, -1).slice(0, 9).join("|"));
  return u.toString();
}
const demoLinksHtml = (url) => url ? `<a class="btn small demo-open pill-plate" href="${esc(url)}" target="_blank" rel="noopener">${ic("globe")}デモサイト</a><button class="btn small pill-plate" type="button" data-copy="${esc(url)}">デモURLをコピー</button>` : "";
function currentCase() { try { return JSON.parse(localStorage.getItem("dcCurrentCase") || "null"); } catch (e) { return null; } }
function renderMenuCase() {
  const cur = currentCase();
  // ホームの「メニュー」見出しの横：選択中の案件番号（無いときは出さない）
  const hc = $("#homeCase");
  if (hc) { hc.classList.toggle("hidden", !(cur && cur.caseNo)); if (cur && cur.caseNo) hc.textContent = "案件 " + cur.caseNo + (cur.shop ? "　" + cur.shop : ""); }
  const box = $("#menuCase");
  if (!box) return;
  box.classList.toggle("hidden", !cur);
  if (cur) $("#menuCaseVal").textContent = cur.caseNo + (cur.shop ? "　" + cur.shop : "");
}
function setCurrentCase(caseNo, shop) {
  if (caseNo) localStorage.setItem("dcCurrentCase", JSON.stringify({ caseNo, shop: shop || "" }));
  else localStorage.removeItem("dcCurrentCase");
  renderMenuCase();
  makerApplyCase();
  if (!$("#tab-today").classList.contains("hidden")) renderToday();
  if (!$("#tab-home").classList.contains("hidden")) renderHome();
}
function visitMiniHtml(v, opts = {}) {
  const st = visitStatus(v);
  const maps = (v.items || []).find((i) => i.type === "maps" && i.value)?.value;
  const time = (v.items || []).find((i) => i.type === "time" && i.value)?.value;
  const dupFlag = dupFlagHtml(v);
  return `<div class="mini-row${dupFlag ? " dup-row" : ""}">
    <div class="mini-main">
      <div class="mini-title">${time ? `<b>${esc(fmtHour(time))}</b>` : ""}${opts.showDate ? `<span class="mini-date">${esc(fmtDateJa(v.visitDate))}</span>` : ""}${v.caseNo ? `<span class="case-no case-pick${currentCase() && currentCase().caseNo === v.caseNo ? " sel" : ""}" data-case-pick="${esc(v.caseNo)}" data-case-shop="${esc(shopOf(v) || "")}">${esc(v.caseNo)}</span>` : ""}<span class="mini-shop">${esc(shopOf(v) || "（店舗名なし）")}</span></div>
      <div class="mini-sub">${[placeOf(v), industryOf(v), personOf(v)].filter(Boolean).map(esc).join(" · ")}</div>
      ${memoHtml(v)}
      ${dupFlag}
    </div>
    <div class="btn-row" style="margin:0">${st.html}
      ${maps ? `<a class="btn small pill-plate" href="${esc(maps)}" target="_blank" rel="noopener">地図</a>` : ""}
      ${demoLinksHtml(v.demoUrl || itemVal(v.items, "demoUrl"))}
      ${st.done ? "" : `<button class="btn small primary" type="button" data-report-visit="${esc(v.id)}">報告する</button>`}
      ${canModify(v) ? `<div class="btn-row row-actions">${st.done ? "" : `<button class="btn small" type="button" data-slater="${esc(v.id)}">${ic("clock")}後日訪問リストへ</button><span class="date-pick"><button class="btn small" type="button" tabindex="-1">${ic("calendar")}日付を変更</button><input type="date" class="date-pick-input" data-sdate="${esc(v.id)}" value="${esc(v.visitDate || "")}" aria-label="訪問日を変更"></span>`}<button class="btn small" type="button" data-sedit="${esc(v.id)}">編集</button><button class="btn small danger" type="button" data-sdel="${esc(v.id)}">削除</button><button class="btn small" type="button" data-sng="${esc(v.id)}">${ic("ban")}訪問NG</button></div>` : ""}
    </div>
  </div>`;
}
let schedMode = "0"; // "0"=今日 "1"=明日 "pick"=日付を選ぶ
const schedDay = () => (schedMode === "1" ? tomorrow() : schedMode === "pick" ? ($("#schedDate").value || today()) : today());
$("#todaySeg").addEventListener("click", (e) => {
  const b = e.target.closest("[data-day]");
  if (!b) return;
  schedMode = b.dataset.day;
  if (schedMode === "pick" && !$("#schedDate").value) $("#schedDate").value = today();
  renderToday();
});
$("#schedDate").addEventListener("change", () => { schedMode = "pick"; renderToday(); });
["#schedPerson", "#schedIndustry", "#schedStatus"].forEach((id) => $(id).addEventListener("change", renderToday));
$("#schedClear").addEventListener("click", () => { $("#schedPerson").value = "__me"; $("#schedIndustry").value = ""; $("#schedStatus").value = ""; rememberSelect("schedPerson", "schedIndustry", "schedStatus"); renderToday(); });

/* 予定の絞り込み用の選択肢（担当者・業種） */
function refreshSchedOptions() {
  const p = $("#schedPerson"), i = $("#schedIndustry");
  const curP = wantedValue(p, "__me"), curI = wantedValue(i, "");
  const names = [...new Set(visits.map(personOf).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ja"));
  p.innerHTML = `<option value="__me">自分${myName ? `（${esc(myName)}）` : ""}</option><option value="">全員</option>` +
    names.filter((n) => n !== myName).map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("") + `<option value="${NO_PERSON}">担当者なし</option>`;
  p.value = [...p.options].some((o) => o.value === curP) ? curP : "__me";
  i.innerHTML = `<option value="">すべての業種</option>` + INDUSTRIES.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join("") + `<option value="${NO_PERSON}">業種 未入力</option>`;
  i.value = [...i.options].some((o) => o.value === curI) ? curI : "";
}
const industryMatch = (v, f) => !f || (f === NO_PERSON ? !industryOf(v) : industryOf(v) === f);

/* 予定画面で今見ている訪問（日付・担当者・業種・状態の絞り込みどおり。時間の順） */
function schedVisits() {
  const day = schedDay();
  const pF = $("#schedPerson").value, iF = $("#schedIndustry").value, stF = $("#schedStatus").value;
  return visits.filter((v) => v.visitDate === day && personMatch(v, pF) && industryMatch(v, iF)
      && (!stF || (stF === "done") === visitStatus(v).done))
    .sort((a, b) => created(b) - created(a) || caseNum(b) - caseNum(a)); // 既定の並びは、新しく追加された順（新しいものが上）
}
const schedWho = (pF) => (pF === "__me" ? "自分の" : pF === "" ? "全員の" : pF === NO_PERSON ? "担当者なしの" : `${pF}さんの`);
/* 報告漏れ：自分の訪問で、訪問日が今日まで（直近14日）・未報告のもの */
// 今日の訪問は、時刻が決まっていてその時刻を過ぎたものだけ（朝から「報告漏れ」と出さない）。日付が変われば全部対象
const pastVisitTime = (v) => { const tm = timeOf(v); return tm !== "99:99" && tm <= `${pad(new Date().getHours())}:${pad(new Date().getMinutes())}`; };
function missingVisits() {
  const t = today(), from = ymd(new Date(Date.now() - 14 * 864e5));
  return visits.filter((v) => isMine(v) && v.visitDate && v.visitDate >= from && !visitStatus(v).done && (v.visitDate < t || (v.visitDate === t && pastVisitTime(v))))
    .sort((a, b) => (a.visitDate || "").localeCompare(b.visitDate || ""));
}
// 14日より前の未報告（窓の外で見えなくなる分）の件数
const olderMissingCount = () => { const from = ymd(new Date(Date.now() - 14 * 864e5)); return visits.filter((v) => isMine(v) && v.visitDate && v.visitDate < from && !visitStatus(v).done).length; };
const missingNote = () => { const n = olderMissingCount(); return n ? `<p class="hint">このほか、14日より前の未報告が${n}件あります（予定の「日付を選ぶ」と「状態：未報告」で探せます）</p>` : ""; };

/* ---------- 地図で見る（予定のお店を番号つきのピンで地図に。並び替え・ルート組み） ---------- */
const mapsUrlOf = (v) => (v.items || []).find((i) => i.type === "maps" && i.value)?.value || "";
const webUrl = (u) => (/^https?:\/\/\S+$/i.test(String(u || "").trim()) ? String(u).trim() : "");
/* 地図の一覧：今日・明日・日付（選んだ日）・すべて。担当者・業種・状態の絞り込みは予定画面と同じ */
function schedFilter(v) {
  const pF = $("#schedPerson")?.value ?? "__me", iF = $("#schedIndustry")?.value || "", stF = $("#schedStatus")?.value || "";
  return personMatch(v, pF) && industryMatch(v, iF) && (!stF || (stF === "done") === visitStatus(v).done);
}
const byTimeCase = (a, b) => timeOf(a).localeCompare(timeOf(b)) || caseNum(a) - caseNum(b);
const dayVisits = (day) => visits.filter((v) => v.visitDate === day && schedFilter(v)).sort(byTimeCase);
// すべて：今日から先の予定と、直近2週間で報告がまだの訪問（日付の順）
function allMapVisits() {
  const t = today(), from = ymd(new Date(Date.now() - 14 * 864e5));
  return visits.filter((v) => v.visitDate && schedFilter(v) && (v.visitDate >= t || (v.visitDate >= from && !visitStatus(v).done)))
    .sort((a, b) => a.visitDate.localeCompare(b.visitDate) || byTimeCase(a, b));
}
const mdJa = (s) => dateShortJa(s).replace(/^\d{4}\//, ""); // 12/2（火）
const dayAfter = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const visitMapCtx = {
  initial: () => (schedMode === "0" ? { key: "today" } : schedMode === "1" ? { key: "tomorrow" } : { key: "pick", pickDate: schedDay() }),
  sets: ({ pickDate } = {}) => {
    const who = schedWho($("#schedPerson")?.value ?? "__me").replace(/の$/, "");
    const t = today(), tm = tomorrow(), pd = pickDate || dayAfter(2);
    return [
      { key: "today", label: "今日", title: "今日の予定", sub: `${fmtDateJa(t)}・${who}`, list: dayVisits(t) },
      { key: "tomorrow", label: "明日", title: "明日の予定", sub: `${fmtDateJa(tm)}・${who}`, list: dayVisits(tm) },
      { key: "pick", label: "日付", title: `${fmtDateJa(pd)}の予定`, sub: who, list: dayVisits(pd), pick: true, date: pd, dateLabel: mdJa(pd) },
      { key: "all", label: "すべて", title: "すべての予定", sub: `今日から先と報告まだ・${who}`, list: allMapVisits(), showDate: true },
    ];
  },
  h: {
    esc, shopOf, placeOf, industryOf, personOf, mapsUrlOf,
    timeText: (v) => { const t = timeOf(v); return t === "99:99" ? "" : fmtHour(t); },
    addrText: (v) => textOf(v, "address"),
    specOf, specText,
    memoHtml: (v) => memoHtml(v),
    addrQuery: (v) => textOf(v, "address") || [shopOf(v), placeOf(v)].filter(Boolean).join(" "),
    statusHtml: (v) => visitStatus(v).html,
    isDone: (v) => visitStatus(v).done,
    // 地図のカードの「デモサイト」ボタン（http(s) のURLだけ）
    demoUrlOf: (v) => webUrl(v.demoUrl || itemVal(v.items, "demoUrl")),
  },
  onReport: (v) => reportFromVisit(v),
  toast: (m) => toast(m),
  // 簡易編集（自分が登録した訪問・管理者のみ）
  canEdit: (v) => canModify(v),
  dateText: (v) => mdJa(v.visitDate) || "日付未定",
  editTime: (v) => new Promise((res) => {
    openTimePicker({ value: (v.items || []).find((i) => i.type === "time")?.value || "", title: "訪問予定時刻", onDone: async (val) => res(await saveVisitTime(v, val)) });
  }),
  saveDate: (v, val) => saveVisitDate(v, val),
  // ピン位置修正：手で直した位置を ml_pin に保存する（最優先。自動の位置決めで上書きしない）
  savePin: async (v, pos) => {
    const items = (v.items || []).filter((i) => i.id !== "ml_pin").concat([{ id: "ml_pin", label: "手で直したピン位置", type: "text", value: `${pos.lat.toFixed(6)},${pos.lng.toFixed(6)}` }]);
    await updateDoc(doc(db, "visits", v.id), { items, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
  },
  moveLater: (v) => moveVisitToLater(v),
  // ピンの非表示：表示だけの印（ml_hide）を付け外しする。訪問データ・予定・報告は変えない
  setHidden: async (v, on) => {
    const items = (v.items || []).filter((i) => i.id !== "ml_hide").concat(on ? [{ id: "ml_hide", label: "地図で非表示", type: "text", value: "1" }] : []);
    await updateDoc(doc(db, "visits", v.id), { items, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
  },
  onEdit: (v) => editVisitFrom(v),
};
$("#mapViewBtn")?.addEventListener("click", () => openVisitMap(visitMapCtx));

let homeTodayCache = [];
function fillHomeShops(todays) {
  const list = $("#htShopList");
  if (!list) return;
  const sorted = [...todays].sort((x, y) => {
    const tx = (x.items || []).find((it) => it.type === "time" && it.value)?.value || "99:99";
    const ty = (y.items || []).find((it) => it.type === "time" && it.value)?.value || "99:99";
    return tx < ty ? -1 : tx > ty ? 1 : 0;
  });
  list.innerHTML = sorted.length
    ? sorted.map((v) => `<div class="home-shop">${esc(shopOf(v) || "（店舗名なし）")}</div>`).join("")
    : `<div class="home-shop">今日の訪問はありません</div>`;
}
function renderHome() {
  if (!currentUser || !$("#hmVisits")) return;
  const t = today();
  $("#homeDate").textContent = fmtDateJa(t);
  const won = (r) => itemVal(r.items, "result") === "成約";
  const month = t.slice(0, 7);
  // タイルは全員分。「今月」「今日」の基準は訪問日。数えるのは案件単位（同じ案件の報告は最新の1件）
  const mV = visits.filter((v) => (v.visitDate || "").startsWith(month));   // 訪問日が今月の訪問
  const mVDone = mV.filter((v) => visitStatus(v).done);                      // そのうち完了報告があるもの
  const mR = latestPerCase(reports.filter((r) => (statsDay(r) || "").startsWith(month)));
  const mW = mR.filter(won).length;
  $("#hmVisits").textContent = mVDone.length;
  $("#hmWon").textContent = mW;
  $("#hmRate").textContent = rateTxt(mW, mR.length, mV.length);
  // 再訪問予定：案件ごとの最新の報告が「検討中」「不在」のままの案件数（後で成約・断りになった案件は数えない）
  $("#hmRevisit").textContent = latestPerCase(reports).filter((r) => ["検討中", "不在"].includes(itemVal(r.items, "result"))).length;
  const todays = visits.filter((v) => v.visitDate === t);
  const tR = latestPerCase(reports.filter((r) => statsDay(r) === t));
  const tW = tR.filter(won).length;
  homeTodayCache = todays;
  $("#htPlan").textContent = todays.length;
  $("#htDone").textContent = todays.filter((v) => visitStatus(v).done).length;
  $("#htWon").textContent = tW;
  $("#htRate").textContent = rateTxt(tW, tR.length, todays.length);
  { const c = $("#htCaret"); if (c) c.innerHTML = ic($("#htShopList")?.classList.contains("hidden") ? "down" : "up"); }
  const btn = $("#htVisitsBtn");
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = "1";
    btn.addEventListener("click", () => {
      const list = $("#htShopList");
      const open = list.classList.toggle("hidden") === false;
      $("#htCaret").innerHTML = ic(open ? "up" : "down");
      if (open) fillHomeShops(homeTodayCache);
    });
  }
  const list = $("#htShopList");
  if (list && !list.classList.contains("hidden")) fillHomeShops(todays);
  const missing = missingVisits();
  $("#homeMissing").innerHTML = missing.length
    ? `<p class="hint">直近2週間で、まだ完了報告をしていない訪問が ${missing.length}件あります</p>` + missing.map((v) => visitMiniHtml(v, { showDate: true })).join("") + missingNote()
    : `<p class="empty">${ic("checkCircle", "ok")}<br>報告漏れはありません</p>` + missingNote();
}

function renderToday() {
  if (!currentUser || !$("#todayVisits")) return;
  const day = schedDay();
  const dayWord = schedMode === "0" ? "今日" : schedMode === "1" ? "明日" : fmtDateJa(day);
  document.querySelectorAll("#todaySeg .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.day === schedMode));
  $("#schedDate").classList.toggle("hidden", schedMode !== "pick");
  refreshSchedOptions();
  const pF = $("#schedPerson").value, iF = $("#schedIndustry").value, stF = $("#schedStatus").value;
  $("#schedClear").classList.toggle("hidden", pF === "__me" && !iF && !stF);
  $("#todayTitle").textContent = schedMode === "pick" ? `${fmtDateJa(day)}の予定` : `${dayWord}の予定`; // 日付は見出しの括弧に入れず、下の件数の行に出す（括弧の入れ子をやめた）
  const mine = schedVisits();
  const who = schedWho(pF);
  const route = mapsDirUrl(mine);
  $("#todayVisits").innerHTML = mine.length
    ? `<p class="hint">${schedMode === "pick" ? "" : `${fmtDateJa(day)}・`}${who}訪問 ${mine.length}件（報告済み ${mine.filter((v) => visitStatus(v).done).length}件）</p>` +
      mine.map((v) => visitMiniHtml(v)).join("") +
      (route ? `<div class="btn-row"><a class="btn" href="${esc(route)}" target="_blank" rel="noopener">${ic("route")}この予定のルートをGoogleマップで開く</a></div>` : "")
    : `<p class="empty">${esc(dayWord)}の${esc(who)}訪問予定はありません${pF === "__me" && !myName ? "<br><small>右上の三本線メニューの「名前を設定」で自分の名前を固定すると、自分の予定が表示されます</small>" : ""}${pF || iF || stF ? "<br><small>絞り込みを変えると、ほかの予定も見られます</small>" : ""}</p>`;

  // 報告漏れ：自分の訪問で、訪問日が今日まで（直近14日）・未報告のもの
  const missing = missingVisits();
  $("#todayMissing").innerHTML = missing.length
    ? `<p class="hint">直近2週間で、まだ完了報告をしていない訪問が ${missing.length}件あります</p>` + missing.map((v) => visitMiniHtml(v, { showDate: true })).join("") + missingNote()
    : `<p class="empty">${ic("checkCircle", "ok")}<br>報告漏れはありません</p>` + missingNote();
  refreshVisitMap();
}
/* ---------- 同じ店舗の重複チェック ---------- */
/* リンクの比べ方：共有用の付け足し（?g_st= など）や末尾の / の違いは同じリンクとみなす */
function normMapsUrl(u) {
  let t = String(u || "").trim().replace(/#.*$/, "");
  if (/goo\.gl\//i.test(t)) t = t.replace(/\?.*$/, ""); // 短縮リンクは ? 以降を見ない
  return t.replace(/\/+$/, "").replace(/^http:/i, "https:").toLowerCase();
}
function findDupVisits(url, name = "", city = "") {
  const key = url ? normMapsUrl(url) : "";
  const nm = String(name || "").replace(/\s/g, "");
  return mlAllVisits.filter((v) => {
    if (editingVisitId && v.id === editingVisitId) return false;
    const vu = (v.items || []).find((i) => i.type === "maps")?.value;
    const vn = textOf(v, "shopName").replace(/\s/g, "");
    return (key && vu && normMapsUrl(vu) === key) || (nm && vn === nm && !!city && placeOf(v).includes(city)); // 店名だけの一致は、市区が分かっている時だけ（チェーン店の別店舗を誤って警告しない）
  }).sort((a, b) => caseNum(b) - caseNum(a));
}
function dupVisitsOfRow(row) {
  if (!row) return [];
  const val = (id) => row.querySelector(`[data-field-id="${CSS.escape(id)}"]`)?.value.trim() || "";
  const mapsField = formats.visit.find((f) => f.type === "maps");
  // 警告の出し分け（新しい案件番号の順なので、先頭が最新）
  //  ・後日訪問リストにあるもの：今までどおり出す
  //  ・「以前訪問済み」：完了報告済み（visitStatus の done）の案件がある時だけ。過去分がすべて未報告なら出さない
  //  ・「すでに訪問リストに登録されています」：予定タブに入っている（後日訪問ではなく、訪問日がある）時だけ
  const base = findDupVisits(mapsField ? val(mapsField.id) : "", val("shopName"), val("city") || val("ward")).filter((v) => {
    if (isNgVisit(v) || isLaterVisit(v)) return true;
    if (wasVisited(v)) return visitStatus(v).done;
    return !!v.visitDate;
  });
  // 店名だけでなく、座標・住所・リンクも組み合わせて、予定に入っている同じ店を探す（提案リストの除外と同じ判定）
  const mapsUrl = mapsField ? val(mapsField.id) : "";
  const me = { id: "", placeId: "", name: val("shopName"), address: val("address") || [val("prefecture"), val("city"), val("ward")].filter(Boolean).join(""), lat: null, lng: null, url: mapsUrl ? normMapsUrl(mapsUrl) : "" };
  const pos = coordOfUrl(mapsUrl); if (pos) { me.lat = pos.lat; me.lng = pos.lng; }
  const seen = new Set(base.map((v) => v.id));
  const extra = me.name || me.url ? visits.filter((v) => !seen.has(v.id) && !(editingVisitId && v.id === editingVisitId) && !visitStatus(v).done && sameKnown(me, knownEntry(v))) : [];
  return base.concat(extra);
}
const wasVisited = (v) => visitStatus(v).done || (v.visitDate && v.visitDate < today());
function dupText(hits) {
  if (!hits.length) return "";
  const v = hits[0];
  const st = visitStatus(v);
  const head = isNgVisit(v) ? "訪問NGリストに入っています" : isLaterVisit(v) ? "後日訪問リストに入っています" : wasVisited(v) ? "以前訪問済みの店舗です" : "同じお店がすでにあります（訪問予定に入っています）";
  return `${head}：${v.caseNo || ""}（${v.visitDate ? fmtDateJa(v.visitDate) : "日付未定"}${personOf(v) ? `・${personOf(v)}` : ""}${st.done ? `・結果：${st.result || "報告済み"}` : "・未報告"}）${hits.length > 1 ? ` ほか${hits.length - 1}件` : ""}`;
}
/* カードに黄色の警告を出す（リンクを貼った時点・読み取った後の両方で確認） */
function updateDupAlert(row) {
  const box = row?.querySelector(".dup-alert");
  if (!box) return [];
  const hits = dupVisitsOfRow(row);
  box.classList.toggle("hidden", !hits.length);
  box.innerHTML = hits.length ? `${ic("alert")}<span>${esc(dupText(hits))}</span>` : "";
  return hits;
}

/* ---------- 写真（端末で小さくしてから保存） ---------- */
async function compressImage(file, max = 1280, quality = 0.7) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, ng) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ng; i.src = url; });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    let q = quality, data = c.toDataURL("image/jpeg", q);
    while (data.length > 850000 && q > 0.3) { q -= 0.15; data = c.toDataURL("image/jpeg", q); }
    return data;
  } finally { URL.revokeObjectURL(url); }
}
const photoCache = new Map();
async function loadPhoto(id) {
  if (photoCache.has(id)) return photoCache.get(id);
  const s = await getDoc(doc(db, "photos", id));
  const d = s.exists() ? s.data().data : "";
  photoCache.set(id, d);
  return d;
}
// 写真の後片付け：報告から外した写真・完全に削除した報告の写真は、写真のデータも消す（溜まり続けないように）
const photoIdsOf = (items) => (items || []).filter((i) => i.type === "photo" && i.value).flatMap((i) => String(i.value).split(",")).filter(Boolean);
const photosAddedInForm = new Set(); // この入力中に新しく撮った写真（まだどの報告にも保存されていない）
async function deletePhotos(ids) {
  for (const id of ids) { try { await deleteDoc(doc(db, "photos", id)); photoCache.delete(id); } catch (e) { /* 消せない（他人の写真など）時は、そのまま */ } }
}
function hydratePhotos(root = document) {
  root.querySelectorAll("img[data-photo]:not([src])").forEach(async (img) => {
    try { const d = await loadPhoto(img.dataset.photo); if (d) img.src = d; else img.alt = "（削除された写真）"; }
    catch { img.alt = "（写真を読み込めません）"; }
  });
}
new MutationObserver(() => hydratePhotos()).observe(document.body, { childList: true, subtree: true });
function photoThumbs(ids, removable = false) {
  return ids.filter(Boolean).map((id) => `<span class="ph"><img data-photo="${esc(id)}" alt="写真">${removable ? `<button type="button" class="ph-x" data-ph-remove="${esc(id)}" aria-label="写真を外す">${ic("close")}</button>` : ""}</span>`).join("");
}
document.addEventListener("change", async (e) => {
  const input = e.target.closest("input[data-photo-input]");
  if (!input) return;
  const wrap = input.closest(".photo-field");
  const hidden = wrap.querySelector("[data-field-id]");
  const files = [...input.files].slice(0, 6);
  input.value = "";
  const status = wrap.querySelector(".ph-status");
  for (const [n, f] of files.entries()) {
    status.textContent = `写真を保存中…（${n + 1}/${files.length}）`;
    try {
      const data = await compressImage(f);
      const ref = await addDoc(collection(db, "photos"), { data, ownerUid: currentUser.uid, createdAt: serverTimestamp() });
      photoCache.set(ref.id, data);
      photosAddedInForm.add(ref.id);
      hidden.value = [...hidden.value.split(",").filter(Boolean), ref.id].join(",");
      wrap.querySelector(".ph-list").innerHTML = photoThumbs(hidden.value.split(","), true);
    } catch (err) { showBanner(err, "写真の保存"); }
  }
  status.textContent = "";
  saveDraftsSoon();
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-ph-remove]");
  if (!b) return;
  const wrap = b.closest(".photo-field");
  const hidden = wrap.querySelector("[data-field-id]");
  hidden.value = hidden.value.split(",").filter((x) => x && x !== b.dataset.phRemove).join(",");
  wrap.querySelector(".ph-list").innerHTML = photoThumbs(hidden.value.split(","), true);
  if (photosAddedInForm.has(b.dataset.phRemove)) { photosAddedInForm.delete(b.dataset.phRemove); deletePhotos([b.dataset.phRemove]); } // 撮ったばかりで未保存の写真は、すぐ消す
  saveDraftsSoon();
});

/* ---------- 下書きの自動保存（端末に保存。保存に成功したら消える） ---------- */
const draftKey = (k) => `dc-draft-${k}-${currentUser?.uid || "x"}`;
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(draftKey(k)) || "null"); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(draftKey(k), JSON.stringify(v)); } catch { /* 容量不足などは無視 */ } },
  del(k) { try { localStorage.removeItem(draftKey(k)); } catch { /* noop */ } }
};
let draftTimer;
function saveDraftsSoon() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    if (!currentUser) return;
    if (!editingId && document.querySelector("#reportCases .case-card")) {
      syncCases();
      const filled = reportCases.some((c) => Object.entries(c.v || {}).some(([k, x]) => x && k !== "personName") || Object.values(c.na || {}).some(Boolean));
      filled ? store.set("report", { cases: reportCases, at: Date.now() }) : store.del("report");
    }
    if (!editingVisitId) {
      syncVisitRows();
      visitRows.length ? store.set("visits", { rows: visitRows, date: $("#visitDate").value, at: Date.now() }) : store.del("visits");
    }
  }, 600);
}
document.addEventListener("input", (e) => { if (e.target.closest("#reportForm, #visitForm")) saveDraftsSoon(); });
document.addEventListener("change", (e) => { if (e.target.closest("#reportForm, #visitForm")) saveDraftsSoon(); });
let draftsRestored = false;
function restoreDrafts() {
  if (draftsRestored) return;
  draftsRestored = true;
  setTimeout(() => {
    const r = store.get("report");
    if (r?.cases?.length && !editingId) {
      reportCases = r.cases;
      renderReportForm();
      toast(`完了報告の下書き（${new Date(r.at).toLocaleString("ja-JP")}）を復元しました`);
    }
    const v = store.get("visits");
    if (v?.rows?.length && !editingVisitId) {
      visitRows = v.rows;
      if (v.date) $("#visitDate").value = v.date;
      renderVisitRows();
      toast(`訪問リストの下書き（${v.rows.length}件）を復元しました`);
    }
  }, 1200);
}

/* ---------- CSV出力（Excelで開ける） ---------- */
function downloadCsv(name, rows) {
  const csv = rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const tsText = (ts) => (ts?.toDate ? ts.toDate().toLocaleString("ja-JP") : "");
const cellOf = (i) => (i.type === "photo" ? (i.value ? `写真${i.value.split(",").filter(Boolean).length}枚` : "") : i.value);
$("#exportReports").addEventListener("click", () => {
  const labels = [...new Set(reports.flatMap((r) => (r.items || []).map((i) => i.label)))];
  const naLabels = [...new Set(reports.flatMap((r) => naItemsOf(r).map((i) => i.label)))];
  const rows = [["登録日時", "入力者", ...labels, ...naLabels.map((l) => `次回:${l}`), "次回対応済み"]];
  reports.forEach((r) => {
    const by = Object.fromEntries((r.items || []).map((i) => [i.label, cellOf(i)]));
    const na = Object.fromEntries(naItemsOf(r).map((i) => [i.label, i.value]));
    rows.push([tsText(r.createdAt), r.authorEmail, ...labels.map((l) => by[l] || ""), ...naLabels.map((l) => na[l] || ""), r.naDone ? "済" : ""]);
  });
  downloadCsv(`完了報告_${today()}.csv`, rows);
});
$("#exportVisits").addEventListener("click", () => {
  const labels = [...new Set(visits.flatMap((v) => (v.items || []).map((i) => i.label)))];
  const rows = [["案件番号", "訪問日", "報告", "登録日時", "入力者", ...labels, "デモサイトURL（自動登録）"]];
  [...visits].sort((a, b) => caseNum(a) - caseNum(b)).forEach((v) => {
    const by = Object.fromEntries((v.items || []).map((i) => [i.label, cellOf(i)]));
    const st = visitStatus(v);
    rows.push([v.caseNo || "", v.visitDate || "", st.done ? `済（${st.result || ""}）` : "未", tsText(v.createdAt), v.authorEmail, ...labels.map((l) => by[l] || ""), v.demoUrl || ""]);
  });
  downloadCsv(`訪問リスト_${today()}.csv`, rows);
});

/* ---------- 集計（管理者のみ） ---------- */
const monthOf = (s) => (s || "").slice(0, 7);
// 集計の日付は「訪問日」を正にする（訪問日が分からない報告だけ、報告した日）。ホーム・集計・報告一覧の絞り込みで同じ基準
const statsDay = (r) => reportDay(r) || today();
// 成約率などの数え方は「案件」単位：同じ案件に報告が何件あっても、最新の1件だけを数える（検討中→成約で50%にならない）
function latestPerCase(list) {
  const m = new Map();
  for (const r of list) {
    const k = norm(caseNoOfReport(r)) || `id:${r.id}`;
    const cur = m.get(k);
    if (!cur || tsNum(r.createdAt) >= tsNum(cur.createdAt)) m.set(k, r);
  }
  return [...m.values()];
}
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() + n); return ymd(x); };
const weekStart = (d) => { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return ymd(x); }; // 月曜はじまり
const lastOfMonth = (m) => { const [y, mo] = m.split("-").map(Number); return ymd(new Date(y, mo, 0)); };
let statsAnchor = null; // 見ている日（単位に合わせて週・月・年に直す）
const anchor = () => statsAnchor || today();

/* いまの単位と日付から 期間 {from, to, text} を作る */
function statsRange() {
  const unit = $("#statsUnit").value;
  const d = anchor();
  if (unit === "day") return { unit, from: d, to: d, text: fmtDateJa(d) };
  if (unit === "week") { const f = weekStart(d), t = addDays(f, 6); return { unit, from: f, to: t, text: `${fmtDateJa(f)} 〜 ${fmtDateJa(t)}` }; }
  if (unit === "month") { const m = monthOf(d); return { unit, from: `${m}-01`, to: lastOfMonth(m), text: `${m.replace("-", "年")}月` }; }
  if (unit === "year") { const y = d.slice(0, 4); return { unit, from: `${y}-01-01`, to: `${y}-12-31`, text: `${y}年` }; }
  if (unit === "custom") {
    let f = $("#statsFrom").value || addDays(today(), -6), t = $("#statsTo").value || today();
    if (f > t) [f, t] = [t, f];
    return { unit, from: f, to: t, text: `${fmtDateJa(f)} 〜 ${fmtDateJa(t)}` };
  }
  return { unit: "all", from: "0000-00-00", to: "9999-99-99", text: "全期間" };
}
function syncStatsInputs() {
  const unit = $("#statsUnit").value;
  const d = anchor();
  const show = (sel, on) => $(sel).classList.toggle("hidden", !on);
  show("#statsDay", unit === "day"); show("#statsMonthIn", unit === "month"); show("#statsYear", unit === "year");
  show("#statsFrom", unit === "custom"); show("#statsTo", unit === "custom"); show("#statsTilde", unit === "custom");
  show("#statsPrev", ["day", "week", "month", "year"].includes(unit)); show("#statsNext", ["day", "week", "month", "year"].includes(unit));
  show("#statsNow", unit !== "all" && unit !== "custom");
  $("#statsRangeText").classList.toggle("hidden", !["week", "all"].includes(unit));
  if (unit === "day") $("#statsDay").value = d;
  if (unit === "month") $("#statsMonthIn").value = monthOf(d);
  if (unit === "year") {
    const thisY = Number(today().slice(0, 4));
    const years = new Set([thisY, Number(d.slice(0, 4)), ...visits.map((v) => Number((v.visitDate || "").slice(0, 4))), ...reports.map((r) => Number(statsDay(r).slice(0, 4)))].filter(Boolean));
    $("#statsYear").innerHTML = [...years].sort((x, y) => y - x).map((y) => `<option value="${y}">${y}年</option>`).join("");
    $("#statsYear").value = d.slice(0, 4);
  }
  if (unit === "custom" && !$("#statsFrom").value) { $("#statsFrom").value = addDays(today(), -6); $("#statsTo").value = today(); }
}
function stepStats(n) {
  const unit = $("#statsUnit").value, d = anchor();
  if (unit === "day") statsAnchor = addDays(d, n);
  else if (unit === "week") statsAnchor = addDays(d, 7 * n);
  else if (unit === "month") { const x = new Date(`${d.slice(0, 7)}-01T00:00:00`); x.setMonth(x.getMonth() + n); statsAnchor = ymd(x); }
  else if (unit === "year") statsAnchor = `${Number(d.slice(0, 4)) + n}-01-01`;
  renderStats();
}
$("#statsUnit").addEventListener("change", renderStats);
$("#statsPrev").addEventListener("click", () => stepStats(-1));
$("#statsNext").addEventListener("click", () => stepStats(1));
$("#statsNow").addEventListener("click", () => { statsAnchor = null; renderStats(); });
$("#statsDay").addEventListener("change", (e) => { if (e.target.value) { statsAnchor = e.target.value; renderStats(); } });
$("#statsMonthIn").addEventListener("change", (e) => { if (e.target.value) { statsAnchor = `${e.target.value}-01`; renderStats(); } });
$("#statsYear").addEventListener("change", (e) => { statsAnchor = `${e.target.value}-01-01`; renderStats(); });
$("#statsFrom").addEventListener("change", renderStats);
$("#statsTo").addEventListener("change", renderStats);

/* 成約率の決まり（集計・日報・日別推移・担当者別・地域別で同じ）：
   成約率 ＝ 成約 ÷ 報告。訪問が0件、または報告が0件のときは「—」（100%や0%と出さない）。
   表示は「75%」と、その下に「成約3 ／ 報告4」（分母が何か分かるように） */
const rateOf = (won, reports, visits) => (visits > 0 && reports > 0 ? Math.round((won / reports) * 100) : null);
const rateTxt = (won, reports, visits) => { const r = rateOf(won, reports, visits); return r === null ? "—" : `${r}%`; };
const rateHtml = (won, reports, visits) => `<span class="st-rate"><b>${rateTxt(won, reports, visits)}</b><small>成約${won} ／ 報告${reports}</small></span>`;
// 担当者別は、パーセントだけ（件数の行は出さない）
const rateOnlyHtml = (won, reports, visits) => `<span class="st-rate"><b>${rateTxt(won, reports, visits)}</b></span>`;
function statTable(rows, keyLabel, pctOnly = false) {
  if (!rows.length) return `<p class="empty">データがありません</p>`;
  const maxV = Math.max(1, ...rows.map((r) => r.visits));
  return `<div class="stat-table${pctOnly ? " person" : ""}"><div class="st-head"><span>${keyLabel}</span><span>訪問</span><span>報告</span><span>成約</span><span>成約率</span></div>` +
    rows.map((r) => `<div class="st-row"><span class="st-key">${esc(r.key)}</span>
      <span class="st-vis"><i class="bar" style="width:${Math.round((r.visits / maxV) * 36)}px"></i>${r.visits}</span>
      <span>${r.reports}</span><span class="st-won">${r.won}</span>
      ${pctOnly ? rateOnlyHtml(r.won, r.reports, r.visits) : rateHtml(r.won, r.reports, r.visits)}</div>`).join("") + "</div>";
}
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

/* 数字の日報：件数だけを並べる（結果ごとの件数・成約率・次回アクション） */
function dailyNumbers(from, to, vs, rs) {
  const results = [...new Set([...(formats.report.find((f) => f.id === "result")?.options || []), ...rs.map((r) => itemVal(r.items, "result")).filter(Boolean)])];
  const cnt = (list) => Object.fromEntries(results.map((k) => [k, list.filter((r) => itemVal(r.items, "result") === k).length]));
  return { results, cnt };
}
function dailyText(range, vs, rs) {
  const { results, cnt } = dailyNumbers(range.from, range.to, vs, rs);
  const c = cnt(rs);
  const won = c["成約"] || 0;
  const people = {};
  const P = (n) => (people[n || "（担当者なし）"] ||= { v: 0, r: 0, w: 0 });
  vs.forEach((v) => P(personOf(v)).v++);
  rs.forEach((r) => { const x = P(reportPerson(r)); x.r++; if (itemVal(r.items, "result") === "成約") x.w++; });
  return [
    `【日報】${range.text}`,
    `訪問予定：${vs.length}件`,
    `完了報告：${rs.length}件`,
    `成約：${won}件`,
    `成約率：${rateTxt(won, rs.length, vs.length)}（成約${won}件 ／ 報告${rs.length}件）`,
    results.filter((k) => k !== "成約").map((k) => `${k}：${c[k] || 0}件`).join("　"),
    `報告漏れ（訪問−報告）：${Math.max(0, vs.length - rs.length)}件`,
    "",
    "■担当者別（訪問／報告／成約）",
    ...Object.entries(people).sort((a, b) => b[1].w - a[1].w || b[1].r - a[1].r).map(([n, x]) => `${n}：${x.v}／${x.r}／${x.w}`)
  ].filter((l, i, arr) => !(l === "" && i === 4)).join("\n");
}
let lastDaily = "";

/* ---------- 日報（数字）：1週間ぶんを表示。日付が変わるたびに自動で更新 ---------- */
let dailyEnd = null;       // null＝今日までの7日間（日付が変わると自動で進む）
let dailyShownToday = today();
const slashDate = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}(${"日月火水木金土"[new Date(`${d}T00:00:00`).getDay()]})`; // 西暦なし
function renderDaily() {
  const box = $("#statsDaily");
  if (!box) return;
  const t = today();
  dailyShownToday = t;
  if (dailyEnd && dailyEnd > t) dailyEnd = null;
  const end = dailyEnd || t, start = addDays(end, -6);
  const days = Array.from({ length: 7 }, (_, i) => addDays(end, -i)); // 新しい日が上
  const dvs = visits.filter((v) => v.visitDate && v.visitDate >= start && v.visitDate <= end);
  const drs = latestPerCase(reports.filter((r) => { const d = statsDay(r); return d >= start && d <= end; }));
  const range = { from: start, to: end, text: `${slashDate(start)} 〜 ${slashDate(end)}` };
  const { results, cnt } = dailyNumbers(start, end, dvs, drs);

  // 年・日付の選択（年を選ぶと、その年の日付だけが選べる）
  const thisY = Number(t.slice(0, 4));
  const minY = Math.min(thisY, ...visits.map((v) => Number((v.visitDate || "").slice(0, 4))).filter(Boolean), ...reports.map((r) => Number(statsDay(r).slice(0, 4))).filter(Boolean));
  const selY = Number(end.slice(0, 4));
  const ySel = $("#dailyYear"), dSel = $("#dailyDate");
  if (ySel && dSel) {
    ySel.innerHTML = Array.from({ length: thisY - minY + 1 }, (_, i) => thisY - i).map((y) => `<option value="${y}">${y}年</option>`).join("");
    ySel.value = String(selY);
    const last = selY === thisY ? t : `${selY}-12-31`;
    const n = Math.round((new Date(`${last}T00:00:00`) - new Date(`${selY}-01-01T00:00:00`)) / 864e5) + 1;
    dSel.innerHTML = Array.from({ length: n }, (_, i) => addDays(last, -i)).map((d) => `<option value="${d}">${slashDate(d)}</option>`).join("");
    dSel.value = end;
    $("#dailyRange").textContent = `${range.text} の7日間`;
    $("#dailyToday").classList.toggle("hidden", !dailyEnd);
  }

  box.innerHTML = `<div class="stat-table daily" style="--cols:${results.length + 2}">
    <div class="st-head"><span>日付</span><span>訪問</span><span>報告</span>${results.map((k) => `<span>${esc(k)}</span>`).join("")}</div>` +
    days.map((d) => {
      const dv = dvs.filter((v) => v.visitDate === d), dr = drs.filter((r) => statsDay(r) === d), c = cnt(dr);
      return `<div class="st-row"><span class="st-key">${esc(slashDate(d))}</span><span>${dv.length}</span><span>${dr.length}</span>${results.map((k) => `<span${k === "成約" ? ' class="st-won"' : ""}>${c[k] || 0}</span>`).join("")}</div>`;
    }).join("") + "</div>";
  lastDaily = dailyText(range, dvs, drs);
}
$("#dailyYear")?.addEventListener("change", (e) => {
  const y = e.target.value, cur = dailyEnd || today();
  let d = `${y}-${cur.slice(5)}`;
  if (Number.isNaN(new Date(`${d}T00:00:00`).getTime()) || d.slice(0, 4) !== y) d = `${y}-12-31`;
  dailyEnd = d >= today() ? null : d;
  renderDaily();
});
$("#dailyDate")?.addEventListener("change", (e) => { dailyEnd = e.target.value >= today() ? null : e.target.value; renderDaily(); });
$("#dailyToday")?.addEventListener("click", () => { dailyEnd = null; renderDaily(); });
// 日付が変わったら、見ている日報を今日に合わせて更新する
setInterval(() => { if (today() !== dailyShownToday && isAdmin()) renderDaily(); }, 30000);

function renderStats() {
  if (!isAdmin() || !$("#statsPerson")) return;
  syncStatsInputs();
  const range = statsRange();
  $("#statsRangeText").textContent = range.text;
  const inP = (d) => !!d && d >= range.from && d <= range.to;
  const vs = visits.filter((v) => inP(v.visitDate));
  const rs = latestPerCase(reports.filter((r) => inP(statsDay(r))));
  const won = (r) => itemVal(r.items, "result") === "成約";
  const group = (keyV, keyR) => {
    const m = {};
    // 「山田 太郎」と「山田太郎」のように空白だけ違う名前は同じ人として数える
    const g = (k) => (m[k.replace(/[\s　]+/g, "")] ||= { key: k, visits: 0, reports: 0, won: 0 });
    vs.forEach((v) => g(keyV(v) || "（未設定）").visits++);
    rs.forEach((r) => { const x = g(keyR(r) || "（未設定）"); x.reports++; if (won(r)) x.won++; });
    return Object.values(m).sort((a, b) => b.won - a.won || b.reports - a.reports || b.visits - a.visits);
  };
  const totalWon = rs.filter(won).length;
  $("#statsSummary").innerHTML = `<div><b>${vs.length}</b><small>訪問</small></div><div><b>${rs.length}</b><small>報告</small></div><div class="st-won"><b>${totalWon}</b><small>成約</small></div><div class="st-rate-box"><b>${rateTxt(totalWon, rs.length, vs.length)}</b><small>成約率（成約${totalWon} ／ 報告${rs.length}）</small></div>`;

  renderDaily(); // 日報（数字）は上の集計の期間とは別に、1週間ずつ表示する

  $("#statsPerson").innerHTML = statTable(group(personOf, reportPerson), "担当者", true);
  const reportPlace = (r) => {
    const v = visitOfReport(r);
    if (!v) return "";
    const p = placeParts(v);
    return [p.prefecture, p.city || p.ward].join("");
  };
  $("#statsArea").innerHTML = statTable(group((v) => { const p = placeParts(v); return [p.prefecture, p.city || p.ward].join(""); }, reportPlace), "地域");

  // 推移：期間の大きさに合わせて 日別／月別／年別
  const spanDays = range.unit === "all" ? 9999 : Math.round((new Date(range.to) - new Date(range.from)) / 864e5) + 1;
  const bucket = spanDays <= 62 ? [(d) => d, (k) => slashDate(k), "日別"] : spanDays <= 800 ? [monthOf, (k) => k.replace("-", "年") + "月", "月別"] : [(d) => d.slice(0, 4), (k) => k + "年", "年別"];
  $("#statsTrendTitle").textContent = `${bucket[2]}の推移`;
  const tr = {};
  const T = (k) => (tr[k] ||= { key: k, visits: 0, reports: 0, won: 0 });
  vs.forEach((v) => { const k = bucket[0](v.visitDate); if (k) T(k).visits++; });
  rs.forEach((r) => { const k = bucket[0](statsDay(r)); if (k) { const x = T(k); x.reports++; if (won(r)) x.won++; } });
  $("#statsMonth").innerHTML = statTable(Object.values(tr).sort((a, b) => b.key.localeCompare(a.key)).slice(0, 62).map((x) => ({ ...x, key: bucket[1](x.key) })), bucket[2].replace("別", ""));
}
$("#copyDaily").addEventListener("click", () => { if (lastDaily) copyText(lastDaily); });

/* ---------- 訪問先の読み取り直し（管理者） ---------- */
const visitNeedsRepair = (v) => {
  const sn = textOf(v, "shopName");
  const hasMaps = (v.items || []).some((i) => i.type === "maps" && i.value);
  if (!hasMaps) return false;
  return /[\n〒]/.test(sn) || sn.length > 40 || !textOf(v, "prefecture") || !INDUSTRIES.includes(classifyIndustry(catOf(v), sn));   // 以前の分類名（美容院・不動産など）は新しい分類に直して判断する
};
$("#repairVisits").addEventListener("click", async () => {
  if (!isAdmin()) return;
  const targets = visits.filter(visitNeedsRepair);
  const out = $("#repairResult");
  if (!targets.length) { out.textContent = "読み取り直しが必要な訪問先はありません。"; return; }
  if (!(await askConfirm(`${targets.length}件の訪問先を、Googleマップから読み取り直します。店舗名・県・市・区・業種・営業時間が上書きされます。よろしいですか？`, { okText: "読み取り直す" }))) return;
  const btn = $("#repairVisits");
  btn.disabled = true;
  let ok = 0, ng = 0;
  for (const [n, v] of targets.entries()) {
    out.textContent = `読み取り中… ${n + 1} / ${targets.length}`;
    try {
      const url = (v.items.find((i) => i.type === "maps" && i.value) || {}).value;
      lookupCache.delete(url);
      const info = await mapsLookup(url);
      if (!info.ok) { ng++; continue; }
      const items = clone(v.items);
      // フォーマットの項目ごとに、マップの情報を入れる（無い項目は足す）
      formats.visit.filter((f) => f.type !== "maps").forEach((f) => {
        const key = LOOKUP_MAP[f.id] || autoKeyByLabel(f.label, f.type);
        if (!key || !info[key]) return;
        let it = items.find((i) => i.id === f.id);
        if (!it) { it = { id: f.id, label: f.label, type: f.type, value: "" }; items.push(it); }
        it.value = info[key];
      });
      await updateDoc(doc(db, "visits", v.id), { items, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
      ok++;
    } catch { ng++; }
  }
  btn.disabled = false;
  out.textContent = `完了：${ok}件を直しました${ng ? `（${ng}件は読み取れませんでした。カードの「編集」から手で直してください）` : ""}。`;
});

/* ---------- Claude Code：まとめて依頼 ---------- */
$("#copyClaudeBatch").addEventListener("click", () => {
  const t = tomorrow();
  const list = visits.filter((v) => v.visitDate === t).sort((a, b) => caseNum(a) - caseNum(b));
  const items = list.map((v) => ({ v, maps: (v.items || []).find((i) => i.type === "maps" && i.value)?.value })).filter((x) => x.maps);
  if (!items.length) { toast("明日の訪問先にGoogleマップのリンクがありません"); return; }
  const text = [
    `次の${items.length}件のGoogleマップのリンクから、それぞれデモサイトを作ってください。`,
    `作り終わったら、1件ずつ次のコマンドで公開URLを登録してください（「合言葉」の部分は INTEGRATION_TOKEN の値に置き換え）。`,
    `curl -sS -X POST ${location.origin}/api/demo-url -H "Content-Type: application/json" -d '{"caseNo":"案件番号","url":"公開URL","token":"合言葉"}'`,
    "",
    ...items.map(({ v, maps }) => `${v.caseNo}　${textOf(v, "shopName")}（${placeOf(v)}）\n${maps}`)
  ].join("\n");
  copyText(text);
});

/* ---------- まとめて再描画 ---------- */
// 画面に戻ってきた時は、いま見ているタブの一覧を必ず描き直す（古い表示が残って、同じ訪問が今日と明日の両方に見えるのを防ぐ）
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  try { renderLists(); renderAllExtras(); } catch { /* 描き直せなくても、そのまま使える */ }
});
function renderAllExtras() {
  if (!$("#tab-home").classList.contains("hidden")) renderHome();
  if (!$("#tab-today").classList.contains("hidden")) renderToday();
  if (!$("#tab-later").classList.contains("hidden")) renderLater();
  if (!$("#tab-stats").classList.contains("hidden")) renderStats();
  if (isAdmin()) renderMembers();
}


/* ---------- Claude Codeで登録されたデモサイトURL（Cloudflare側に保存）を訪問先に付ける ---------- */
// 保存した訪問先のGoogleマップのリンクを、デモサイト作成の依頼として預ける（Claude Codeが定期的に受け取って作る）
// 預けられなかった依頼は端末に残し、次にアプリを開いた時（や前面に戻った時）にもう一度送る
const DEMO_PENDING_KEY = "dcDemoPending";
const demoPending = () => { try { const v = JSON.parse(localStorage.getItem(DEMO_PENDING_KEY) || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
const setDemoPending = (arr) => { try { if (arr.length) localStorage.setItem(DEMO_PENDING_KEY, JSON.stringify(arr.slice(-100))); else localStorage.removeItem(DEMO_PENDING_KEY); } catch (e) { /* 保存できない端末では無視 */ } };
let demoSending = false;
async function queueDemos(list, { quiet = false } = {}) {
  const items = list.map(({ caseNo, visitDate, items }) => {
    const o = { caseNo, visitDate };
    for (const i of items || []) if (i.value) o[i.id] = i.value;
    return o;
  }).filter((o) => o.caseNo && o.mapsUrl);
  if (!items.length) return true;
  try {
    const t = await currentUser.getIdToken();
    const r = await fetch("/api/demo-queue", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
      body: JSON.stringify({ items })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || `HTTP ${r.status}`);
    // 預けられた分は、再送の控えから外す
    setDemoPending(demoPending().filter((p) => !items.some((o) => o.caseNo === p.caseNo)));
    // 預けは成功でも、GitHub への合図が失敗した分は、サーバー側が次回の掃除で再送する
    const bad = Object.values(j.dispatched || {}).filter((v) => v === "error" || String(v).startsWith("failed")).length;
    if (bad && !quiet) toast(`デモ作成の起動に失敗した案件が${bad}件あります（アプリを開き直すと、もう一度送ります）`);
    return true;
  } catch (e) {
    console.warn("デモ作成の依頼に失敗しました", e);
    const rest = demoPending().filter((p) => !items.some((o) => o.caseNo === p.caseNo));
    setDemoPending([...rest, ...items]);
    if (!quiet) toast("デモ作成の依頼を預けられませんでした。次にアプリを開いた時に、もう一度送ります");
    return false;
  }
}
// 起動時・前面に戻った時：預けられなかった分を送り直し、サーバー側の取りこぼし（取り消し・起動失敗）の再送と掃除を頼む
async function resendDemos() {
  if (demoSending || !currentUser || !dataLoaded) return;
  demoSending = true;
  try {
    const pend = demoPending();
    if (pend.length) await queueDemos(pend.map((o) => ({ caseNo: o.caseNo, visitDate: o.visitDate, items: Object.entries(o).filter(([k]) => k !== "caseNo" && k !== "visitDate").map(([id, value]) => ({ id, value })) })), { quiet: true });
    const t = await currentUser.getIdToken();
    await fetch("/api/demo-queue", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` }, body: JSON.stringify({ resend: true }) });
  } catch (e) { console.warn("デモ依頼の再送に失敗しました", e); }
  finally { demoSending = false; }
}

let demoUrls = {};
let demoTimer = null;
function applyDemoUrls() {
  visits.forEach((v) => {
    const d = v.caseNo && demoUrls[String(v.caseNo).toUpperCase()];
    const manual = itemVal(v.items, "demoUrl"); // 編集画面で入れたURLを優先
    if (manual) v.demoUrl = manual;
    else if (d?.url) { v.demoUrl = d.url; v.kvDemo = true; }
    else if (v.kvDemo) { delete v.demoUrl; delete v.kvDemo; }   // 登録が解除されたら、次の読み込みを待たず、すぐ「デモサイトを開く」を消す
  });
}
// KVの読み出し回数を減らすため、サーバーには「知りたい案件番号」だけを渡して読んでもらう（全件の一覧は読まない）。
//  - 起動時・引っ張って更新：デモURLの付いていない案件と、登録の解除を確かめるため、マップのリンクのある全案件（full）
//  - 定期の確認：まだデモURLが付いていない案件だけ（付いた案件は、解除の確認を起動時・引っ張って更新に任せる）
const DEMO_POLL_MS = 30 * 60 * 1000; // 定期の確認は30分ごと（以前は5分ごと）
let demoFullDone = false;
let demoRetry = 0;
function demoCases(full) {
  const seen = new Set();
  for (const v of [...visits, ...mlAllVisits]) {
    const c = String(v.caseNo || "").toUpperCase();
    if (!c || seen.has(c) || !itemVal(v.items, "mapsUrl") || itemVal(v.items, "demoUrl")) continue;
    if (!full && demoUrls[c]?.url) continue;
    seen.add(c);
  }
  return [...seen].slice(0, 400);
}
async function loadDemoUrls(full) {
  clearTimeout(demoTimer);
  if (!currentUser) return;
  if (!dataLoaded) { demoTimer = setTimeout(loadDemoUrls, 3000); return; } // 訪問の読み込みを待ってから（知りたい案件番号が分かってから）読む
  lastDemoPoll = Date.now();
  const all = full === true || !demoFullDone;
  try {
    const cases = demoCases(all);
    if (!cases.length && all && demoRetry < 10) { demoRetry++; demoTimer = setTimeout(loadDemoUrls, 4000); return; } // 訪問がまだ届いていない間は、少し待ってもう一度
    if (cases.length) {
      const t = await currentUser.getIdToken();
      const r = await fetch(`/api/demo-url?cases=${encodeURIComponent(cases.join(","))}`, { headers: { Authorization: `Bearer ${t}` }, cache: "no-store" });
      if (r.ok) {
        const j = await r.json();
        const before = JSON.stringify(demoUrls);
        if (all) { demoUrls = j.items || {}; demoFullDone = true; }
        else demoUrls = { ...demoUrls, ...(j.items || {}) };
        if (JSON.stringify(demoUrls) !== before) { applyDemoUrls(); renderList(); renderVisitList(); renderAllExtras(); }
      }
    }
  } catch { /* 取得できなくてもアプリは使える */ }
  syncStoreInfo();
  demoTimer = setTimeout(loadDemoUrls, DEMO_POLL_MS); // 30分ごとに確認
}
/* 店舗情報の書き戻し：デモ作成中に調べた営業時間・定休日・住所・特徴を、受け口（/api/demo-store-info）から取り込み、訪問の項目に反映する。
   反映の規則は store-info.js。反映したら受け口に「反映済み」と知らせる（二度取り込まない）。住所が変わったら、その住所からピンの位置を立て直す */
let storeSyncing = false, storeInfoWait = false;
async function syncStoreInfo() {
  if (storeSyncing || !currentUser || !dataLoaded) return;
  storeSyncing = true; storeInfoWait = false;
  try {
    const t = await currentUser.getIdToken();
    const auth = { "Content-Type": "application/json", Authorization: `Bearer ${t}` };
    const r = await fetch("/api/demo-store-info", { headers: auth, cache: "no-store" });
    if (!r.ok) return;
    const got = (await r.json()).items || {};
    for (const [caseNo, p] of Object.entries(got)) {
      const v = mlAllVisits.find((x) => String(x.caseNo || "").toUpperCase() === caseNo); // 後日訪問・訪問NGの案件にも反映する
      if (!v) { storeInfoWait = true; continue; } // 訪問が読み込まれるまでは未反映のまま預けておく（読み込まれたらもう一度試す）
      const res = applyStoreInfo(v.items, p);
      let items = res.items;
      if (res.repinAddress) items = await repinItems(items, res.repinAddress, (a) => geocodeAddress(a, placeOf(v)));
      if (res.changed) await updateDoc(doc(db, "visits", v.id), { items, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
      await fetch("/api/demo-store-info", { method: "POST", headers: auth, body: JSON.stringify({ caseNo, applied: true, at: p.at }) });
    }
  } catch (e) { console.warn("店舗情報の反映に失敗しました", e); }
  finally { storeSyncing = false; }
}
let lastDemoPoll = 0;   // 前面に戻った時は、前回の確認から30分以上たっている時だけ確認する（すぐ見たい時は「下に引っ張って更新」）
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && dataLoaded && Date.now() - lastDemoPoll > DEMO_POLL_MS) { loadDemoUrls(); resendDemos(); }
});

/* ---------- 下に引っ張って更新（全員が使える） ----------
   画面の一番上で下に引くと、報告一覧・訪問リスト・デモURLを最新に読み込み直す。
   入力中のフォームには触らない（入力欄や開いている窓の上では動かない） */
const pull = { startY: 0, dy: 0, active: false, busy: false, el: null };
function pullEl() {
  if (!pull.el) {
    pull.el = document.createElement("div");
    pull.el.id = "pullIndicator";
    pull.el.setAttribute("aria-live", "polite");
    document.body.appendChild(pull.el);
  }
  return pull.el;
}
function pullShow(dy, text, ready) {
  const el = pullEl();
  el.textContent = text;
  el.classList.toggle("ready", !!ready);
  el.style.transform = `translate(-50%, ${Math.min(dy, 90) - 60}px)`;
  el.style.opacity = String(Math.min(1, dy / 50));
}
function pullHide() {
  const el = pullEl();
  el.style.transform = "translate(-50%, -60px)";
  el.style.opacity = "0";
}
async function refreshAll() {
  if (pull.busy || !currentUser || !dataLoaded) return;
  pull.busy = true;
  pullShow(60, "更新中…", true);
  try {
    // 画面を読み直した時と同じになるよう、(1) アプリ本体の新しい版の確認（あれば自動で切り替わる）、(2) サーバーから全データの取り直し、
    // (3) 見張り（報告・訪問・利用申請・メンバー名簿）の張り直し、まで行う
    try { navigator.serviceWorker?.getRegistration?.().then((reg) => reg?.update()).catch(() => {}); } catch { /* 非対応でも続ける */ }
    const [rs, vs] = await Promise.all([
      getDocsFromServer(query(collection(db, "reports"), orderBy("createdAt", "desc"))),
      getDocsFromServer(query(collection(db, "visits"), orderBy("createdAt", "desc"))),
      loadDemoUrls(true)
    ]);
    setReports(rs.docs.map((d) => ({ id: d.id, ...d.data() })));
    setVisits(vs.docs.map((d) => ({ id: d.id, ...d.data() })));
    window.dispatchEvent(new Event("dc-visits-changed"));
    applyDemoUrls();
    renderList();
    renderVisitList();
    renderAllExtras();
    watchData();                 // 止まっていた見張りがあっても、ここで張り直してサーバーから読み直す
    watchMembers(currentUser);   // メンバー名簿も読み直す
    toast("更新しました");
  } catch (err) {
    showBanner(err, "最新の情報の読み込み");
  } finally {
    pull.busy = false;
    pullHide();
  }
}
function pullBlocked(target) {
  if (!document.body.classList.contains("logged-in") || $("#appView").classList.contains("hidden")) return true;
  if (window.scrollY > 0 || document.documentElement.scrollTop > 0) return true;
  // 三本線ボタン（動かせる）とメニューの上の操作は、引っ張って更新の対象にしない（ボタンのドラッグを更新と取り違えない）
  if (target && target.closest && target.closest("input, textarea, select, [contenteditable], dialog, .modal, .overlay, .lightbox, .menu-btn, #menuLayer")) return true;
  return false;
}
document.addEventListener("touchstart", (e) => {
  if (pull.busy || e.touches.length !== 1 || pullBlocked(e.target)) { pull.active = false; return; }
  pull.active = true;
  pull.startY = e.touches[0].clientY;
  pull.dy = 0;
}, { passive: true });
document.addEventListener("touchmove", (e) => {
  if (!pull.active) return;
  if (window.scrollY > 0) { pull.active = false; pullHide(); return; }
  pull.dy = e.touches[0].clientY - pull.startY;
  if (pull.dy <= 0) { pullHide(); return; }
  pullShow(pull.dy * 0.6, pull.dy * 0.6 >= 50 ? "指をはなして更新" : "下に引いて更新", pull.dy * 0.6 >= 50);
}, { passive: true });
function pullEnd() {
  if (!pull.active) return;
  pull.active = false;
  if (pull.dy * 0.6 >= 50) refreshAll(); else pullHide();
}
document.addEventListener("touchend", pullEnd, { passive: true });
document.addEventListener("touchcancel", () => { pull.active = false; pullHide(); }, { passive: true });

/* ---------- アプリの切り替え：完了報告 ⇄ マップリスト ----------
   同じ画面・同じログイン・同じ Firestore（visits・vla_blocks）を使う。
   マップリストの画面は、この画面の中の影の根（shadow root）に入る（CSS と ID が混ざらない） */
let curApp = "dc";
const APP_NAMES = { dc: "DC 完了報告", ml: "マップリスト" };
let mlMounted = false;

function setAppTitle(mode) {
  const name = document.getElementById("appName");
  if (name) name.textContent = APP_NAMES[mode];
  document.getElementById("appLogo")?.classList.toggle("hidden", mode === "ml");
  document.getElementById("appLogoMl")?.classList.toggle("hidden", mode !== "ml");
}

function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error("マップリストを読み込めませんでした。時間をおいてもう一度お試しください"));
    document.body.appendChild(s);
  });
}

// マップリストの画面を、初めて開くときだけ組み込む（以後は同じ画面を出し入れするだけ。入力中の内容も残る）
async function mountMaplist() {
  if (mlMounted) return;
  const host = document.getElementById("mlHost");
  const sr = host.shadowRoot || host.attachShadow({ mode: "open" });
  const css = await (await fetch("/maplist/style.css")).text();
  const style = document.createElement("style");
  // マップリストの CSS は、この中（:host）だけに効かせる。body は完了報告アプリ側の画面なので :host に読み替える
  style.textContent = css.replace(/body\.lock/g, ":host(.lock)").replace(/:root\b/g, ":host").replace(/\bbody\b/g, ":host");
  sr.appendChild(style);
  sr.appendChild(document.getElementById("mlTpl").content.cloneNode(true));
  window.__mlRoot = sr;
  await loadScriptOnce("/maplist/chain-list.js");   // チェーンの一覧（候補の店の名前を比べる）。data.js と app.js より先に
  await loadScriptOnce("/maplist/data.js");
  await loadScriptOnce("/maplist/app.js");
  mlMounted = true;
}

window.dcSwitchApp = async function (mode) {
  if (mode === curApp) return;
  if (mode === "ml" && !document.body.classList.contains("member")) return; // メンバーだけ
  if (mode === "ml") {
    try { await mountMaplist(); } catch (e) { toast(e.message || "切り替えられませんでした"); return; }
  }
  curApp = mode;
  document.body.classList.toggle("mode-ml", mode === "ml");
  document.querySelectorAll(".app-switch [data-app]").forEach((b) => {
    const on = b.dataset.app === mode;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", String(on));
  });
  setAppTitle(mode);
  setTabsMode(mode);
  setMenu(false);
  window.scrollTo(0, 0); // 画面は再読み込みしない（同じページの中で切り替える）
};

/* 下のタブの棒は、完了報告とマップリストで同じもの（#mainNav）。
   マップリストのときは棒を body に出し、完了報告の6つは隠して、マップリストの4つを出す */
let mlTabName = "search"; // マップリストで選ばれている画面
let dcTabName = "home";  // 完了報告で選ばれているタブ（戻ったときに使う）
function setTabsMode(mode) {
  const nav = document.getElementById("mainNav");
  if (!nav) return;
  if (mode === "ml") {
    // 集計・管理・このアプリについて（右上メニューから開く画面）は下のタブにないので、開いている画面から拾う
    const cur = nav.querySelector(":scope > .tab.active:not(.ml-tab)")?.dataset.tab
      || ["stats", "admin", "about", "trash"].find((n) => document.getElementById(`tab-${n}`) && !document.getElementById(`tab-${n}`).classList.contains("hidden"));
    if (cur) dcTabName = cur;
    nav.querySelectorAll(":scope > .tab:not(.ml-tab)").forEach((b) => b.classList.remove("active"));
    document.body.appendChild(nav);
    setMlActive(mlTabName);
  } else {
    document.getElementById("tab-today")?.before(nav);
    showTab(dcTabName); // 完了報告に戻るときは、離れたタブを開き直す
  }
  requestAnimationFrame(() => layoutNav(true));
}
function setMlActive(name) {
  mlTabName = name;
  document.querySelectorAll("#mainNav .ml-tab").forEach((b) => b.classList.toggle("active", b.dataset.mlNav === name));
  requestAnimationFrame(() => layoutNav(true));
}
// 下のタブ（マップリストの4つ）を押したら、マップリストの画面を切り替える
document.getElementById("mainNav")?.addEventListener("click", (e) => {
  const b = e.target.closest(".ml-tab");
  if (!b || curApp !== "ml") return;
  if (b.dataset.mlNav === "home") { dcTabName = "home"; window.dcSwitchApp("dc"); return; }
  if (!window.mlActions) return;
  setMlActive(b.dataset.mlNav);
  window.mlActions.go(b.dataset.mlNav);
});
// マップリストの中で画面が変わったら（上のボタンなど）、下のタブの印も合わせる
window.addEventListener("ml-screen", (e) => {
  // 提案リストを開いているときだけ、上のバーに並び替えを出す（body.ml-proposal。完了報告に戻れば隠れる）
  document.body.classList.toggle("ml-proposal", e.detail === "proposal");
  // 画面の名前は、マップリストに切り替わる前（起動時の組み込み中）に変わったときも覚えておく。
  // 切り替えのときに、覚えた画面の印を出すため（覚えないと「検索」の印のまま残る）
  mlTabName = e.detail;
  if (curApp === "ml") setMlActive(e.detail);
});
// 提案リストの並び順が変わったら、上のバーの印を合わせる
window.addEventListener("ml-proposal", (e) => {
  document.querySelectorAll("#mlSortBar [data-ml-sort]").forEach((b) => b.classList.toggle("on", b.dataset.mlSort === e.detail.sort));
});
// 上のバーの並び替えを押したら、マップリストの並び順を変える
document.getElementById("mlSortBar")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-ml-sort]");
  if (b && window.mlActions && window.mlActions.sort) window.mlActions.sort(b.dataset.mlSort);
});
// 三本線メニューの一番上：もう一方のモードへ行く（メニューを閉じてから切り替える）
document.querySelectorAll("[data-app-go]").forEach((b) => {
  b.addEventListener("click", () => { setMenu(false); window.dcSwitchApp(b.dataset.appGo); });
});
document.querySelectorAll(".app-switch [data-app]").forEach((b) => {
  b.addEventListener("click", () => window.dcSwitchApp(b.dataset.app));
});
// 三本線メニューの「訪問NG一覧」（マップリストの機能）
document.querySelectorAll("[data-ml-act]").forEach((b) => {
  b.addEventListener("click", () => {
    setMenu(false);
    if (!window.mlActions) return;
    if (b.dataset.mlAct === "block") window.mlActions.blockList();
  });
});

/* ---------- マップリスト → 訪問リスト（完了報告の visits）の窓口 ----------
   マップリストの画面（public/maplist/app.js）から呼ばれる。訪問リストは別のデータを持たず、この visits をそのまま使う。
   マップリスト用の項目は ml_ で始まる（完了報告の画面では出さない）。 */
const JP_DAY = { "日": "sun", "月": "mon", "火": "tue", "水": "wed", "木": "thu", "金": "fri", "土": "sat" };
const DAY_LABEL = { mon: "月", tue: "火", wed: "水", thu: "木", fri: "金", sat: "土", sun: "日" };
const WEEK_ORDER = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

// 営業時間の文字（「月：11:30〜14:00」の行）を、曜日ごとの形にする。曜日の無い文字は全部の曜日に出す
function hoursFromText(txt) {
  const hours = { sun: null, mon: null, tue: null, wed: null, thu: null, fri: null, sat: null };
  const text = String(txt || "").trim();
  let any = false;
  for (const line of text.split("\n")) {
    const m = line.match(/^(日|月|火|水|木|金|土)[^：:]*[：:]\s*(.*)$/);
    if (m) { hours[JP_DAY[m[1]]] = m[2].trim() || null; any = true; }
  }
  if (!any) for (const k of Object.keys(hours)) hours[k] = text || "時間不明";
  return hours;
}

// 店の営業時間（曜日ごと）を、完了報告の「営業時間」の文字にする
function hoursText(h) {
  return WEEK_ORDER.map((k) => `${DAY_LABEL[k]}：${h && h[k] ? h[k] : "定休日"}`).join("\n");
}

// 完了報告の訪問 → マップリストの店（ml_shop があればそのまま。手で入れた訪問は、項目から作る）
function shopFromVisit(v) {
  const it = (id) => (v.items || []).find((i) => i.id === id);
  const ml = it("ml_shop");
  if (ml && ml.value) { try { return JSON.parse(ml.value); } catch (e) { /* 壊れていたら下で作り直す */ } }
  const rating = Number(it("rating")?.value);
  return {
    id: it("ml_placeId")?.value || v.id,
    name: it("shopName")?.value || "（店舗名なし）",
    industry: it("category")?.value || "",
    address: it("address")?.value || "",
    lat: null, lng: null,
    rating: Number.isFinite(rating) ? rating : 0,
    reviews: 0, opened: null, staff: null, insta: "",
    hours: hoursFromText(it("hours")?.value || ""),
    visited: false,
  };
}

// 店 → 完了報告の訪問の項目（マップリストの店を、訪問リストに入れるときの中身）
function buildShopItems(s) {
  return [
    { id: "shopName", label: "店舗名", type: "text", value: s.name || "" },
    { id: "mapsUrl", label: "GoogleマップのURL", type: "maps", value: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${s.name || ""} ${s.address || ""}`.trim())}` }, // 店の id は OpenStreetMap のもの（osm:node/…）で、Google の場所IDではない。マップリストの「Map URLコピー」と同じ、店名＋住所の検索
    // 業種欄の選択肢（飲食店・美容院…の7つ）に合う値にする。細かいジャンル（寿司・割烹 など）は ml_shop の中に残る
    { id: "category", label: "業種", type: "select", value: s.industry ? classifyIndustry(s.industry, s.name || "") : classifyIndustry("", s.name || "") },
    { id: "address", label: "住所", type: "text", value: s.address || "" },
    { id: "hours", label: "営業時間", type: "textarea", value: hoursText(s.hours) },
    { id: "ml_placeId", label: "マップリストID", type: "text", value: String(s.id) },
    { id: "ml_shop", label: "マップリストの店情報", type: "text", value: JSON.stringify(s) },
  ];
}

// 後で訪問：visits の項目に ml_later の印を付ける（完了報告の画面では出さない）
const isLaterVisit = (v) => (v.items || []).some((i) => i.id === "ml_later");
// マップリストから入れた訪問か（店の場所IDの印 ml_placeId は、マップリストから入れるときだけ付く。手で入れた訪問には付かない）
const isMlVisit = (v) => (v.items || []).some((i) => i.id === "ml_placeId");
const LATER_ITEM = { id: "ml_later", label: "後で訪問", type: "text", value: "1" };
// 訪問NG：visits の項目に ml_ng の印を付ける（予定・訪問リスト・後日訪問・集計には出さず、訪問NGリストにだけ出す）
const isNgVisit = (v) => (v.items || []).some((i) => i.id === "ml_ng");
const NG_ITEM = { id: "ml_ng", label: "訪問NG", type: "text", value: "1" };
const LATER_LOCAL = "vla:later"; // 以前の端末内の「後で訪問」（一度だけ visits に移す）

// 店の id（Googleの場所ID）か、訪問の id から、完了報告の訪問を探す（後で訪問も含む全部から）
const bridgeDoc = (id) => mlAllVisits.find((v) => v.id === id || (v.items || []).some((i) => i.id === "ml_placeId" && i.value === id));
const visitItem = (v) => { const shop = shopFromVisit(v); return { id: shop.id, shop, visitDate: v.visitDate || "" }; };

// 店を visits に作る。書類の番号は場所IDから決めて、同じ店が二重に入らないようにする（別の端末から入れても）
async function createVisitFromShop(shop, visitDate, later) {
  const ref = doc(db, "visits", "ml_" + encodeURIComponent(String(shop.id)));
  const counterRef = doc(db, "counters", "caseNo");
  return runTransaction(db, async (tx) => {
    const exists = await tx.get(ref);
    if (exists.exists()) return false;
    const snap = await tx.get(counterRef);
    const last = snap.exists() ? (snap.data().last || 0) : 0;
    const items = buildShopItems(shop);
    if (later) items.push({ ...LATER_ITEM });
    tx.set(counterRef, { last: last + 1, updatedAt: serverTimestamp() });
    tx.set(ref, {
      caseNo: fmtCaseNo(last + 1), visitDate: visitDate || "", items, order: 0,
      authorUid: currentUser.uid,
      authorEmail: currentUser.email,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    return true;
  });
}

// 以前の端末内の「後で訪問」を、一度だけ visits に移す（移せたら端末内の分は消す）
let laterMigrated = false;
async function migrateLaterFromLocal() {
  if (laterMigrated || !currentUser) return;
  let list = null;
  try { list = JSON.parse(localStorage.getItem(LATER_LOCAL) || "null"); } catch (e) { list = null; }
  if (!Array.isArray(list)) { laterMigrated = true; return; }
  try {
    for (const it of list) {
      if (it && it.shop && it.shop.id) await createVisitFromShop(it.shop, it.visitDate || "", true);
    }
    localStorage.removeItem(LATER_LOCAL);
    laterMigrated = true;
  } catch (e) { console.warn("後で訪問の移行をもう一度行います", e); }
}

/* ---------- 同じ店の判定（本体の予定・詳細とマップリストで共通） ----------
   店名だけに頼らず、マップリストID・GoogleマップのURL・座標・住所の市区町村を組み合わせて同じ店か見る（提案リストの除外と同じ決まり） */
const dupNameKey = (n) => String(n || "").normalize("NFKC").toLowerCase().replace(/[\s・･·\-‐−―ー()（）「」『』\[\]【】,，、.。'’"”“]/g, "").replace(/(本店|支店)$/, "");
const dupSimilar = (a, b) => {
  const x = dupNameKey(a), y = dupNameKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [sh, lo] = x.length <= y.length ? [x, y] : [y, x];
  return sh.length >= 3 && lo.includes(sh);
};
const dupCity = (a) => { const t = String(a || "").normalize("NFKC"); const m = t.match(/[都道府県]\s*([^\d\s]+?[市区町村])/) || t.match(/^\s*([^\d\s]+?[市区町村])/); return m ? m[1] : ""; };
const dupDist = (a, b) => {
  const R = 6371000, r = (x) => (x * Math.PI) / 180;
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const coordOfUrl = (url) => {
  const u = String(url || "");
  const m = u.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || u.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || u.match(/[?&](?:q|query|ll|destination)=(-?\d+\.\d+)(?:,|%2C)(-?\d+\.\d+)/);
  return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
};
// 訪問 → 照合用の手がかり
function knownEntry(v) {
  const it = (id) => (v.items || []).find((i) => i.id === id);
  let shop = null;
  try { shop = it("ml_shop")?.value ? JSON.parse(it("ml_shop").value) : null; } catch (e) { shop = null; }
  const pin = it("address")?.pin;
  let pos = shop && Number.isFinite(shop.lat) && Number.isFinite(shop.lng) ? { lat: shop.lat, lng: shop.lng } : null;
  if (!pos && pin && Number.isFinite(pin.lat) && Number.isFinite(pin.lng)) pos = { lat: pin.lat, lng: pin.lng };
  const fixedM = String((v.items || []).find((i) => i.id === "ml_pin")?.value || "").match(/^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/);
  if (fixedM) pos = { lat: Number(fixedM[1]), lng: Number(fixedM[2]) };   // 手で直した位置が最優先
  const mapsUrl = (v.items || []).find((i) => i.type === "maps" && i.value)?.value || "";
  if (!pos) pos = coordOfUrl(mapsUrl);
  return { id: v.id, placeId: it("ml_placeId")?.value || "", name: it("shopName")?.value || (shop && shop.name) || "", address: it("address")?.value || (shop && shop.address) || "", lat: pos ? pos.lat : null, lng: pos ? pos.lng : null, url: mapsUrl ? normMapsUrl(mapsUrl) : "" };
}
function sameKnown(a, b) {
  if (a.placeId && b.placeId && a.placeId === b.placeId) return true;
  if (a.url && b.url && a.url === b.url) return true;
  const ap = Number.isFinite(a.lat) && Number.isFinite(a.lng), bp = Number.isFinite(b.lat) && Number.isFinite(b.lng);
  const sim = dupSimilar(a.name, b.name);
  if (ap && bp) { const d = dupDist(a, b); return d <= 25 || (d <= 150 && sim); }
  if (!sim) return false;
  const c1 = dupCity(a.address), c2 = dupCity(b.address);
  return !(c1 && c2 && c1 !== c2);
}
// 予定に入っている案件（後日訪問・訪問NG・報告済みは除く）。同じ店が別の案件でも入っているものを探す
let _dupKey = null, _dupMap = new Map();
function dupMap() {
  const key = visits;
  if (_dupKey && _dupKey.v === key && _dupKey.n === key.length && _dupKey.r === reports && _dupKey.rn === reports.length) return _dupMap;
  const act = visits.filter((v) => !visitStatus(v).done).map((v) => ({ v, k: knownEntry(v) }));
  const m = new Map();
  for (let i = 0; i < act.length; i++) {
    for (let j = i + 1; j < act.length; j++) {
      if (sameKnown(act[i].k, act[j].k)) {
        (m.get(act[i].v.id) || m.set(act[i].v.id, []).get(act[i].v.id)).push(act[j].v);
        (m.get(act[j].v.id) || m.set(act[j].v.id, []).get(act[j].v.id)).push(act[i].v);
      }
    }
  }
  _dupKey = { v: key, n: key.length, r: reports, rn: reports.length }; _dupMap = m;
  return m;
}
const dupOthersOf = (v) => (v && dupMap().get(v.id)) || [];
const dupFlagText = (others) => `すでに同じお店が別案件であります：${others.slice(0, 3).map((o) => `${o.caseNo || "案件"}（${o.visitDate ? fmtDateJa(o.visitDate) : "日付未定"}）`).join("、")}${others.length > 3 ? ` ほか${others.length - 3}件` : ""}`;
const dupFlagHtml = (v) => { const o = dupOthersOf(v); return o.length ? `<p class="dup-flag">${ic("alert")}<span>${esc(dupFlagText(o))}</span></p>` : ""; };

// 訪問NG（本体の訪問NGリストとマップリストの訪問NG一覧は、同じ visits の ml_ng の印を見る）。
// 店の書類が無ければ NG 専用で作り（ml_ngonly。解除したらゴミ箱へ）、あれば NG の印だけ付ける。ゴミ箱の中なら戻す
const NG_REASON_ID = "ml_ngreason", NG_ONLY_ID = "ml_ngonly";
let visitsLoaded = false;
async function ngUpsert(shop, reason) {
  const ref = doc(db, "visits", "ml_" + encodeURIComponent(String(shop.id)));
  const counterRef = doc(db, "counters", "caseNo");
  const ngItems = () => [{ ...NG_ITEM }, { id: NG_REASON_ID, label: "訪問NGの理由", type: "text", value: reason || "" }];
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists()) {
      const items = (snap.data().items || []).filter((i) => i.id !== "ml_ng" && i.id !== NG_REASON_ID).concat(ngItems());
      tx.update(ref, { items, trashedAt: deleteField(), trashedBy: deleteField(), updatedAt: serverTimestamp(), updatedBy: currentUser.email });
      return "updated";
    }
    const cs = await tx.get(counterRef);
    const last = cs.exists() ? (cs.data().last || 0) : 0;
    const items = buildShopItems(shop).concat(ngItems(), [{ id: NG_ONLY_ID, label: "NG専用", type: "text", value: "1" }]);
    tx.set(counterRef, { last: last + 1, updatedAt: serverTimestamp() });
    tx.set(ref, { caseNo: fmtCaseNo(last + 1), visitDate: "", items, order: 0, authorUid: currentUser.uid, authorEmail: currentUser.email, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    return "created";
  });
}

window.dcVisitBridge = {
  // 訪問予定の一覧（マップリストから入れた訪問だけ。後で訪問は入らない。完了報告の画面の予定には、手で入れた訪問も出る）
  list() {
    return visits.filter(isMlVisit).map(visitItem);
  },

  // すでに登録されている店の手がかり（提案リストに出さないための照合用）。ゴミ箱以外の全部：
  // 訪問予定・後で訪問・完了報告（訪問済み）・訪問NG。手で入れた訪問（マップリストを通っていないもの）も含む。
  // 手がかり：店名・住所・座標（店情報／住所の印のピン／GoogleマップのURLの中の座標）・マップリストID
  knownShops() {
    const coordOf = (url) => {
      const u = String(url || "");
      let m = u.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || u.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || u.match(/[?&](?:q|query|ll|destination)=(-?\d+\.\d+)(?:,|%2C)(-?\d+\.\d+)/);
      return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
    };
    // 訪問が消えて（ゴミ箱・7日後の完全削除）報告だけ残っている店も、完了報告済みとして含める
    const orphans = (reports || []).filter((r) => !visitOfReport(r)).map((r) => {
      const addr = itemVal(r.items, "address") || itemVal(r.items, "storeAddress") || "";
      return { id: "r:" + r.id, placeId: "", name: itemVal(r.items, "caseName") || itemVal(r.items, "visitTo") || "", address: addr, lat: null, lng: null };
    }).filter((k) => k.name);
    return orphans.concat(mlAllVisits.map((v) => { const k = knownEntry(v); return { id: k.id, placeId: k.placeId, name: k.name, address: k.address, lat: k.lat, lng: k.lng }; }));
  },

  // 同じ店が別の案件でも予定に入っているか（本体の予定・詳細と同じ判定）。戻り値：[{ caseNo, visitDate }]
  dupOf(id) { const v = bridgeDoc(id); return v ? dupOthersOf(v).map((o) => ({ caseNo: o.caseNo || "", visitDate: o.visitDate || "" })) : []; },

  // 訪問NGの一覧（本体の訪問NGリストと同じ。visits の ml_ng の印が付いたもの）。visitsLoaded：訪問の読み込みが済んだか
  ngReady() { return visitsLoaded; },
  ngList() {
    return mlAllVisits.filter(isNgVisit).map((v) => {
      const it = (id) => (v.items || []).find((i) => i.id === id);
      const t = v.createdAt && typeof v.createdAt.toMillis === "function" ? v.createdAt.toMillis() : 0;
      return { id: it("ml_placeId")?.value || v.id, name: it("shopName")?.value || "", reason: it(NG_REASON_ID)?.value || "", at: t };
    });
  },
  async addNg(shop, reason) {
    if (!currentUser) throw new Error("訪問NGの登録には、ログインしてください");
    const v = bridgeDoc(shop.id);
    if (v) {
      const items = (v.items || []).filter((i) => i.id !== "ml_ng" && i.id !== NG_REASON_ID).concat([{ ...NG_ITEM }, { id: NG_REASON_ID, label: "訪問NGの理由", type: "text", value: reason || "" }]);
      await updateDoc(doc(db, "visits", v.id), { items, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
      return;
    }
    await ngUpsert(shop, reason);
  },
  async removeNg(id) {
    const v = bridgeDoc(id);
    if (!v || !isNgVisit(v)) return;
    if ((v.items || []).some((i) => i.id === NG_ONLY_ID)) { await moveToTrash("visits", v); return; }   // NG専用の書類は、解除したらゴミ箱へ
    const items = (v.items || []).filter((i) => i.id !== "ml_ng" && i.id !== NG_REASON_ID);
    await updateDoc(doc(db, "visits", v.id), { items, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
  },

  // 後で訪問の一覧（visits のうち ml_later の印が付いたもの）
  laterList() {
    return laterVisits().map(visitItem);
  },

  // 店を訪問リストに入れる（案件番号は完了報告と同じ共通の連番）
  async add(shop, visitDate) {
    if (!currentUser) throw new Error("訪問リストに入れるには、ログインしてください");
    if (bridgeDoc(shop.id)) return; // 入っている店は重ねて入れない
    await createVisitFromShop(shop, visitDate, false);
  },

  // 後で訪問に移す（on=true）／訪問リストに戻す（on=false）。訪問日はそのまま残す
  async setLater(id, on) {
    const v = bridgeDoc(id);
    if (!v) throw new Error("この訪問が見つかりません。画面を読み直してください");
    if (isLaterVisit(v) === !!on) return;
    const base = (v.items || []).filter((i) => i.id !== "ml_later");
    const items = on ? [...base, { ...LATER_ITEM }] : base;
    await updateDoc(doc(db, "visits", v.id), { items, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
  },

  // 訪問日を変える（空にすると「日付未定」）
  async setDate(id, visitDate) {
    const v = bridgeDoc(id);
    if (!v) throw new Error("この訪問が見つかりません。画面を読み直してください");
    const next = visitDate || "";
    await updateDoc(doc(db, "visits", v.id), { visitDate: next, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
  },

  // 住所を入れる（座標から求めた住所。「住所」の項目と、マップリストの店情報の中の住所の両方）。空のときだけ入れ、入っている住所は変えない
  async setAddress(id, address) {
    const v = bridgeDoc(id);
    if (!v || !address) return;
    const cur = (v.items || []).find((i) => i.id === "address");
    if (cur && String(cur.value || "").trim()) return;
    let found = false;
    const items = (v.items || []).map((i) => {
      if (i.id === "address") { found = true; return { ...i, value: address }; }
      if (i.id === "ml_shop") { try { const s = JSON.parse(i.value); if (!String(s.address || "").trim()) return { ...i, value: JSON.stringify({ ...s, address }) }; } catch (e) { /* 壊れていたらそのまま */ } }
      return i;
    });
    if (!found) items.push({ id: "address", label: "住所", type: "text", value: address });
    await updateDoc(doc(db, "visits", v.id), { items, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
  },

  // 確認で分かった詳しい情報（住所・営業時間）を入れる。空欄は埋める。入っている住所は、番地まで無いときだけ詳しい住所に置き換える（番地まである住所は変えない）。
  // 入っている営業時間（手で入れたもの）は変えない
  async setDetails(id, d) {
    const v = bridgeDoc(id);
    if (!v || !d) return;
    const hasNo = (a) => /(\d+\s*[-−]\s*\d+|\d+\s*番地?|丁目\s*\d+)/.test(String(a || "").normalize("NFKC"));
    const it = (k) => (v.items || []).find((i) => i.id === k);
    const curAddr = String(it("address")?.value || "").trim();
    const curHours = String(it("hours")?.value || "").trim();
    const hoursEmpty = !curHours || /^(月|火|水|木|金|土|日)[^：:]*[：:]\s*(時間不明)?\s*$/m.test(curHours) && !/\d{1,2}:\d{2}/.test(curHours);
    const newAddr = d.a && (!curAddr || (!hasNo(curAddr) && hasNo(d.a))) ? d.a : "";
    const newHours = d.h && hoursEmpty && Object.values(d.h).some((x) => x) ? d.h : null;
    if (!newAddr && !newHours) return;
    const setItem = (items, k, label, type, value) => (items.some((i) => i.id === k) ? items.map((i) => (i.id === k ? { ...i, value } : i)) : [...items, { id: k, label, type, value }]);
    let items = (v.items || []).slice();
    if (newAddr) items = setItem(items, "address", "住所", "text", newAddr);
    if (newHours) items = setItem(items, "hours", "営業時間", "textarea", hoursText(newHours));
    items = items.map((i) => {
      if (i.id !== "ml_shop") return i;
      try { const s = JSON.parse(i.value); if (newAddr) s.address = newAddr; if (newHours) { s.hours = newHours; s.hasHours = true; } return { ...i, value: JSON.stringify(s) }; } catch (e) { return i; }
    });
    await updateDoc(doc(db, "visits", v.id), { items, updatedAt: serverTimestamp(), updatedBy: currentUser.email });
  },

  // 訪問リストから外す（ゴミ箱に7日間残り、その間は元に戻せる）
  async remove(id) {
    const v = bridgeDoc(id);
    if (!v) return;
    await moveToTrash("visits", v);
  },
};

// 資料をアプリ内で全面表示するビューア（PDFは自前描画でGoogleビューアの枠を出さない）
(function () {
  const viewer = document.getElementById("docViewer");
  const frame = document.getElementById("docFrame");
  const scroll = document.getElementById("docScroll");
  const loading = document.getElementById("docLoading");
  if (!viewer || !frame || !scroll) return;
  let pdfJsPromise = null;
  let pdfZoom = 1, lastPdf = null, lastImg = null, pendingScroll = null, pendingScrollAbs = null, pdfWrap = null;
  window.dcDocSwipeState = () => ({ zoom: pdfZoom, left: scroll.scrollLeft });
  const zoomBar = document.createElement("div");
  zoomBar.className = "doc-zoom hidden";
  zoomBar.innerHTML = "<button type=\"button\" class=\"doc-zoom-btn\" data-z=\"out\">−</button><span class=\"doc-zoom-label\">100%</span><button type=\"button\" class=\"doc-zoom-btn\" data-z=\"in\">＋</button>";
  viewer.appendChild(zoomBar);
  const zoomLabel = zoomBar.querySelector(".doc-zoom-label");
  const zoomStyle = document.createElement("style");
  zoomStyle.textContent = ".doc-zoom{position:absolute;right:12px;bottom:calc(16px + env(safe-area-inset-bottom));z-index:6;display:flex;align-items:center;gap:8px}.doc-zoom.hidden{display:none}.doc-zoom-btn{width:42px;height:42px;border-radius:50%;border:1px solid rgba(255,255,255,.25);background:rgba(13,16,32,.78);color:#fff;font-size:20px;font-weight:700;cursor:pointer;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:0 8px 20px rgba(0,0,0,.4)}.doc-zoom-label{color:#fff;font-size:12px;font-weight:700;background:rgba(13,16,32,.78);border:1px solid rgba(255,255,255,.25);border-radius:999px;padding:6px 10px}.doc-scroll{overflow-x:auto}";
  document.head.appendChild(zoomStyle);
  function setZoomUi() { zoomLabel.textContent = Math.round(pdfZoom * 100) + "%"; zoomBar.classList.toggle("hidden", !lastPdf && !lastImg); }
  zoomBar.addEventListener("click", (e) => {
    const b = e.target.closest("[data-z]"); if (!b || (!lastPdf && !lastImg)) return;
    const nz = b.dataset.z === "in" ? Math.min(3, pdfZoom + 0.5) : Math.max(1, pdfZoom - 0.5);
    if (nz === pdfZoom) return;
    pendingScroll = { x: scroll.scrollWidth ? scroll.scrollLeft / scroll.scrollWidth : 0, y: scroll.scrollHeight ? scroll.scrollTop / scroll.scrollHeight : 0 };
    pdfZoom = nz;
    if (lastPdf) applyPdfZoom(); // 読み直さず、表示の拡大率だけを変える（「読み込み中」は出ない）
    else applyImgZoom();
  });
  function applyPdfZoom() {
    if (!pdfWrap) return;
    pdfWrap.style.width = (pdfZoom * 100) + "%";
    if (pendingScrollAbs) { scroll.scrollLeft = pendingScrollAbs.left; scroll.scrollTop = pendingScrollAbs.top; pendingScrollAbs = null; pendingScroll = null; }
    else if (pendingScroll) { scroll.scrollLeft = pendingScroll.x * scroll.scrollWidth; scroll.scrollTop = pendingScroll.y * scroll.scrollHeight; pendingScroll = null; }
    setZoomUi();
  }
  function applyImgZoom() {
    if (!lastImg) return;
    lastImg.style.width = (pdfZoom * 100) + "%";
    if (pendingScrollAbs) { scroll.scrollLeft = pendingScrollAbs.left; scroll.scrollTop = pendingScrollAbs.top; pendingScrollAbs = null; pendingScroll = null; }
    else if (pendingScroll) { scroll.scrollLeft = pendingScroll.x * scroll.scrollWidth; scroll.scrollTop = pendingScroll.y * scroll.scrollHeight; pendingScroll = null; }
    setZoomUi();
  }
  let pinch = null;
  scroll.addEventListener("touchstart", (e) => {
    const pinchEl = lastPdf ? pdfWrap : lastImg;
    if (e.touches.length === 2 && pinchEl) {
      const r = scroll.getBoundingClientRect();
      const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2, my = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      pinch = { el: pinchEl, d0: d, z0: pdfZoom, ox: scroll.scrollLeft + mx - r.left, oy: scroll.scrollTop + my - r.top, vx: mx - r.left, vy: my - r.top, nz: pdfZoom };
      pinchEl.style.transformOrigin = pinch.ox + "px " + pinch.oy + "px";
    }
  }, { passive: true });
  scroll.addEventListener("touchmove", (e) => {
    if (pinch && e.touches.length === 2) {
      e.preventDefault();
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      pinch.nz = Math.min(3, Math.max(1, pinch.z0 * d / pinch.d0));
      pinch.el.style.transform = "scale(" + (pinch.nz / pinch.z0) + ")";
    }
  }, { passive: false });
  const pinchEnd = (e) => {
    if (!pinch || e.touches.length >= 2) return;
    const p = pinch; pinch = null;
    if (p.el) p.el.style.transform = "";
    if (Math.abs(p.nz - p.z0) > 0.01) {
      const ratio = p.nz / p.z0;
      pendingScrollAbs = { left: p.ox * ratio - p.vx, top: p.oy * ratio - p.vy };
      pdfZoom = Math.round(p.nz * 20) / 20;
      if (lastPdf) applyPdfZoom();
      else applyImgZoom();
    }
  };
  scroll.addEventListener("touchend", pinchEnd);
  scroll.addEventListener("touchcancel", pinchEnd);
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve();
    if (!pdfJsPromise) {
      pdfJsPromise = new Promise((res, rej) => {
        const sc = document.createElement("script");
        sc.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
        sc.onload = res; sc.onerror = rej;
        document.head.appendChild(sc);
      }).then(() => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js"; });
    }
    return pdfJsPromise;
  }
  function setLoading(on) { loading.classList.toggle("hidden", !on); }
  // iframe の URL を変える時は、履歴を増やさない location.replace を使う。
  // （frame.src の書き換えだと、iPhone では iframe の履歴が積まれ、左端スワイプ＝「戻る」で iframe が空白に戻って、白い画面に「← 資料一覧」だけが残ってしまう）
  let frameWanted = "", frameShown = false;
  function setFrameUrl(u) {
    const abs = new URL(u, location.href).href;
    frameWanted = u === "about:blank" ? "" : abs;
    frameShown = false;
    try { frame.contentWindow.location.replace(u === "about:blank" ? "about:blank" : abs); } catch (e) { frame.src = u; }
  }
  // 万一、端末の「戻る」で iframe が空白に戻された時（開いているはずなのに about:blank）は、白い画面のまま残さず、ホームへ戻る
  frame.addEventListener("load", () => {
    if (!frameWanted || viewer.classList.contains("hidden")) return;
    let href = ""; try { href = frame.contentWindow.location.href; } catch (e) { return; }
    if (href !== "about:blank") { frameShown = true; return; }
    if (!frameShown) return;   // 開く前の空白ページの読み込み完了は無視する
    document.getElementById("docBack")?.click();
    showTab(window.dcPrevScreen()); // 白い画面のまま残さず、開く直前の画面へ（履歴が無ければホーム）
  });
  function showFrame(src) { scroll.classList.add("hidden"); scroll.innerHTML = ""; setFrameUrl(src); frame.classList.remove("hidden"); setLoading(false); }
  const PDF_RENDER_ZOOM = 2;
  async function renderPdf(url, altUrl) {
    lastPdf = { url, altUrl }; setZoomUi();
    frame.classList.add("hidden"); setFrameUrl("about:blank");
    scroll.classList.remove("hidden"); scroll.innerHTML = ""; scroll.scrollTop = 0; setLoading(true);
    try {
      await loadPdfJs();
      const fetchPdf = async (u) => {
        const r = await fetch(u);
        if (!r.ok) throw new Error("fetch");
        const b = await r.arrayBuffer();
        const head = new Uint8Array(b.slice(0, 4));
        if (!(head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46)) throw new Error("not-pdf");
        return b;
      };
      let buf;
      try { buf = await fetchPdf(url); }
      catch (e1) { if (!altUrl) throw e1; buf = await fetchPdf(altUrl); }
      const pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
      const wrap = document.createElement("div");
      wrap.style.width = (pdfZoom * 100) + "%";
      scroll.appendChild(wrap);
      pdfWrap = wrap;
      // 描く解像度は、拡大率に関係なく一定（画面幅の2倍）。拡大・縮小は、描いたものの表示の大きさを変えるだけ（読み直さない）
      const W = (scroll.clientWidth || window.innerWidth) * PDF_RENDER_ZOOM;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const STRIP = 1400;
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const v1 = page.getViewport({ scale: 1 });
        const scale = W / v1.width;
        const cssH = v1.height * scale;
        const strips = Math.max(1, Math.ceil(cssH / STRIP));
        const vpFull = page.getViewport({ scale: scale * dpr });
        for (let k = 0; k < strips; k++) {
          const topCss = k * STRIP;
          const hCss = Math.min(STRIP, cssH - topCss);
          const cv = document.createElement("canvas");
          cv.className = "doc-page" + (k > 0 ? " cont" : "");
          cv.width = Math.floor(vpFull.width);
          cv.height = Math.floor(hCss * dpr);
          cv.style.height = "auto"; // 幅（表示の拡大率）に合わせて高さも自動で変わる
          wrap.appendChild(cv);
          const ctx = cv.getContext("2d");
          await page.render({ canvasContext: ctx, viewport: vpFull, transform: [1, 0, 0, 1, 0, -Math.floor(topCss * dpr)] }).promise;
        }
      }
      if (pendingScrollAbs) { scroll.scrollLeft = pendingScrollAbs.left; scroll.scrollTop = pendingScrollAbs.top; pendingScrollAbs = null; pendingScroll = null; }
      else if (pendingScroll) { scroll.scrollLeft = pendingScroll.x * scroll.scrollWidth; scroll.scrollTop = pendingScroll.y * scroll.scrollHeight; pendingScroll = null; }
      setLoading(false);
    } catch (e) {
      setLoading(false);
      scroll.innerHTML = "";
      const d = document.createElement("div");
      d.className = "doc-error";
      d.innerHTML = "読み込めませんでした<br>";
      const b = document.createElement("button");
      b.type = "button"; b.className = "doc-retry"; b.textContent = "再読み込み";
      b.addEventListener("click", () => renderPdf(url, altUrl));
      d.appendChild(b);
      scroll.appendChild(d);
    }
  }
  function openDoc(b) {
    const type = b.dataset.docType, src = b.dataset.docSrc, fb = b.dataset.docFallback;
    pdfZoom = 1; lastPdf = null; lastImg = null; setZoomUi();
    if (typeof setMenu === "function") setMenu(false);
    window.dcViewerFrom = curTabName; // ビューアを開く直前にいた画面（閉じたら、ここへ戻る）
    if (type === "link") { window.open(src, "_blank", "noopener"); return; }
    if (type === "tab") { document.getElementById("docBack")?.click(); showTab(src); return; }
    viewer.classList.remove("hidden");
    document.body.style.overflow = "hidden";
    if (type === "pdf") renderPdf(src, fb);
    else if (type === "img") {
      frame.classList.add("hidden"); setFrameUrl("about:blank");
      scroll.classList.remove("hidden"); scroll.innerHTML = ""; scroll.scrollTop = 0; setLoading(true);
      const img = new Image();
      img.className = "doc-img";
      lastImg = img; setZoomUi();
      img.onload = () => setLoading(false);
      img.onerror = () => { if (fb && img.src !== fb) img.src = fb; else setLoading(false); };
      img.src = src;
      scroll.appendChild(img);
    } else showFrame(src);
  }
  document.querySelectorAll(".doc-item[data-doc-src], [data-doc-open][data-doc-src]").forEach((b) => b.addEventListener("click", () => openDoc(b)));
  // 請求書・領収書メーカー：他の資料と同じ全画面ビューアの中に出す（カードは初回に移すだけで、入力欄・計算・印刷の仕組みはそのまま）
  const makerBox = document.getElementById("docMaker");
  let makerOpen = false;
  window.dcMakerOpen = () => makerOpen;
  window.dcOpenMaker = () => {
    const card = document.querySelector("#tab-docs > .card") || (makerBox && makerBox.querySelector(":scope > .card"));
    if (!makerBox || !card) return false;
    if (card.parentNode !== makerBox) makerBox.appendChild(card);
    if (typeof setMenu === "function") setMenu(false);
    lastPdf = null; setZoomUi();
    frame.classList.add("hidden"); setFrameUrl("about:blank");
    scroll.classList.add("hidden"); scroll.innerHTML = ""; setLoading(false);
    makerBox.classList.remove("hidden"); makerBox.scrollTop = 0;
    viewer.classList.remove("hidden");
    document.body.style.overflow = "hidden";
    makerOpen = true;
    makerApplyCase();
    return true;
  };
  document.getElementById("docBack")?.addEventListener("click", () => {
    const wasMaker = makerOpen;
    makerOpen = false;
    if (makerBox) makerBox.classList.add("hidden");
    if (wasMaker) showTab("materials");   // メーカーから戻る時は、資料一覧（資料タブ）へ
    lastPdf = null; lastImg = null; pdfZoom = 1; setZoomUi();
    viewer.classList.add("hidden");
    setFrameUrl("about:blank");
    scroll.innerHTML = "";
    document.body.style.overflow = "";
  });
  // 中に開いたページ（/hearing/ など同じサイトのiframe）の左端スワイプは、親へ「閉じる」が届く（iframeの中のタッチは親では拾えないため）
  window.addEventListener("message", (e) => {
    if (e.origin !== location.origin || !e.data || (e.data.type !== "dc-close-doc" && e.data.type !== "dc-go-home")) return;
    if (viewer.classList.contains("hidden")) return;
    document.getElementById("docBack")?.click();
    if (e.data.type === "dc-go-home") showTab("home");   // 契約アプリの「ホームへ戻る」：どこから開いても、ホーム画面に戻る
  });
})();

document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-case-pick]");
  if (!t) return;
  e.preventDefault();
  setCurrentCase(t.dataset.casePick, t.dataset.caseShop);
  toast("案件を選択しました：" + t.dataset.casePick + (t.dataset.caseShop ? " " + t.dataset.caseShop : ""));
});
{ const mcc = $("#menuCaseClear"); if (mcc) mcc.addEventListener("click", () => { setCurrentCase(null); toast("案件の選択を解除しました"); }); }
renderMenuCase();

/* ---------- 請求書・領収書メーカー（アプリ内蔵） ---------- */
// 担当者欄：ログイン中の人の名前（固定した名前 myName）を、空のときだけ自動で入れる。入った後も書き換えられる
function makerApplyStaff() {
  if (typeof myName === "undefined" || !myName) return;
  document.querySelectorAll('#mkInvForm [name="co-staff"], #mkRecForm [name="co2-staff"]').forEach((el) => { if (!el.value) el.value = myName; });
  if (window.mkSchedulePrint) window.mkSchedulePrint();
}
function makerApplyCase() {
  makerApplyStaff();
  if (window.mkSchedulePrint) window.mkSchedulePrint();   // 案件番号・宛名・担当者が入るので、印刷用シートを組み立て直す
  const cur = currentCase();
  if (!cur || !cur.caseNo) return;
  const invNo = document.getElementById("mkInvNo");
  const recNo = document.getElementById("mkRecNo");
  if (invNo) invNo.value = cur.caseNo;
  if (recNo) recNo.value = cur.caseNo;
  if (cur.shop) {
    const ia = document.querySelector('#mkInvForm [name="inv-atena"]');
    const ra = document.querySelector('#mkRecForm [name="rec-atena"]');
    if (ia && !ia.value) ia.value = cur.shop;
    if (ra && !ra.value) ra.value = cur.shop;
  }
}
(function initMaker() {
  const invF = document.getElementById("mkInvForm");
  if (!invF) return;
  const recF = document.getElementById("mkRecForm");
  const pad = (n) => String(n).padStart(2, "0");
  const todayStr = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  const addDays = (dateStr, days) => { const p = String(dateStr).split("-"); if (p.length !== 3) return ""; const d = new Date(+p[0], +p[1] - 1, +p[2] + days); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  const parseAmt = (str) => { const t = String(str || "").replace(/[^0-9.-]/g, ""); if (t === "" || t === "-" || t === ".") return null; const n = Number(t); return isNaN(n) ? null : n; };
  const splitTax = (total) => { const net = Math.floor((total * 10) / 11); return { net, tax: total - net }; };
  const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const yen = (n) => (n < 0 ? "-¥" : "¥") + fmt(Math.abs(n));
  const q = (root, name) => root.querySelector('[name="' + name + '"]');
  const tbody = document.getElementById("mkInvItems");
  // 品目の行：初めは4行。「項目を追加」で増やせる
  // 各行の×で消せる（確認なし。最後の1行は消せない）
  const DEL_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const rowHtml = (i) => "<tr><td class=\"mk-ctr\">" + (i + 1) + "</td><td><input type=\"text\" placeholder=\"品目・内容" + (i + 1) + "\" value=\"" + (i === 0 ? "MISERU＋〇万円プラン" : "") + "\" aria-label=\"品目・内容" + (i + 1) + "\"></td><td><input type=\"text\" class=\"mk-num\" placeholder=\"¥0\" aria-label=\"金額" + (i + 1) + "\"></td><td class=\"mk-del-cell\"><button type=\"button\" class=\"mk-del\" aria-label=\"この行を削除\">" + DEL_SVG + "</button></td></tr>";
  // 行の番号・入力欄の名前を振り直し、行が1つだけの時は削除ボタンを押せなくする
  function refreshRows() {
    [...tbody.rows].forEach((tr, i) => {
      tr.cells[0].textContent = String(i + 1);
      const ins = tr.querySelectorAll("input");
      ins[0].placeholder = "品目・内容" + (i + 1); ins[0].setAttribute("aria-label", "品目・内容" + (i + 1));
      ins[1].setAttribute("aria-label", "金額" + (i + 1));
      tr.querySelector(".mk-del").disabled = tbody.rows.length <= 1;
    });
  }
  let rowsHtml = "";
  for (let i = 0; i < 4; i++) rowsHtml += rowHtml(i);
  tbody.innerHTML = rowsHtml;
  refreshRows();
  document.getElementById("mkAddRow").addEventListener("click", () => {
    const n = tbody.rows.length;
    tbody.insertAdjacentHTML("beforeend", rowHtml(n));
    refreshRows();
    tbody.rows[n].querySelector("input")?.focus();
  });
  tbody.addEventListener("click", (e) => {
    const b = e.target.closest(".mk-del");
    if (!b || tbody.rows.length <= 1) return;
    b.closest("tr").remove();
    refreshRows();
    calcInvoice();   // ご請求金額・小計・税率内訳を計算し直す
    schedulePrep();  // 印刷用シートも組み立て直す
  });
  q(invF, "inv-date").value = todayStr();
  q(invF, "inv-due").value = addDays(todayStr(), 7);
  q(recF, "rec-date").value = todayStr();
  q(invF, "inv-date").addEventListener("change", (e) => { q(invF, "inv-due").value = addDays(e.target.value, 7); });
  function auto(el) { const f = { el, manual: false }; el.addEventListener("input", () => { f.manual = el.value.trim() !== ""; if (!f.manual) recalcAll(); }); return f; }
  const invBox = auto(q(invF, "inv-total-box")), invSub = auto(q(invF, "inv-subtotal")), invBrk = auto(q(invF, "inv-tax-breakdown")), invTot = auto(q(invF, "inv-total"));
  const recNet = auto(q(recF, "rec-net")), recTax = auto(q(recF, "rec-taxamt"));
  const recTotal = q(recF, "rec-total");
  const put = (f, v) => { if (!f.manual) f.el.value = v; };
  function calcInvoice() {
    const inputs = invF.querySelectorAll("#mkInvItems tr td:nth-child(3) input");
    let sum = 0, any = false;
    inputs.forEach((el) => { const n = parseAmt(el.value); if (n !== null) { sum += n; any = true; } });
    if (!any) { put(invBox, ""); put(invSub, ""); put(invBrk, ""); put(invTot, ""); return; }
    const r = splitTax(sum);
    put(invBox, fmt(sum));
    put(invSub, yen(r.net));
    put(invBrk, "10%対象 " + yen(r.net) + "（消費税 " + yen(r.tax) + "）");
    put(invTot, yen(sum));
  }
  function calcReceipt() {
    const n = parseAmt(recTotal.value);
    if (n === null) { put(recNet, ""); put(recTax, ""); return; }
    const r = splitTax(n);
    put(recNet, yen(r.net));
    put(recTax, yen(r.tax));
  }
  function recalcAll() { calcInvoice(); calcReceipt(); }
  tbody.addEventListener("input", calcInvoice);
  recTotal.addEventListener("input", calcReceipt);
  let mkCurrent = "invoice";
  const tabInv = document.getElementById("mkTabInv"), tabRec = document.getElementById("mkTabRec");
  function mkShow(which) {
    mkCurrent = which;
    invF.hidden = which !== "invoice";
    recF.hidden = which !== "receipt";
    tabInv.classList.toggle("active", which === "invoice");
    tabRec.classList.toggle("active", which === "receipt");
  }
  tabInv.addEventListener("click", () => mkShow("invoice"));
  tabRec.addEventListener("click", () => mkShow("receipt"));
  // 印刷・PDF：A4・1枚に収める。印刷の見た目は .pv で決め、画面と同じ向きの余白・文字を詰めたレイアウトにする。
  // 項目が多いときは、1枚に入る大きさまで縮小して（zoom）から印刷する（測るのは画面の外に置いた同じ幅の複製）
  const PV_W = 718, PV_H = 1000;   // A4の印刷範囲（幅190mm・高さ277mm）をpxにしたもの。高さは少し余裕を見る
  function ensurePrintStyle() {
    if (document.getElementById("printSheetStyle")) return;
    const st = document.createElement("style");
    st.id = "printSheetStyle";
    st.textContent = "@media screen{#printSheet{display:none}}"
      + "@media print{@page{size:A4;margin:10mm}html{color-scheme:light!important}html,body{background:#fff!important;margin:0!important;padding:0!important;overflow:visible!important;height:auto!important}body>*:not(#printSheet){display:none!important}#printSheet{display:block!important}}"
      + ".pv{font-family:sans-serif;color:#1a1a1a;background:#fff;font-size:12px;line-height:1.45}"
      + ".pv .mk-sheet{background:#fff;color:#1a1a1a;padding:0;border-radius:0;font-size:12px;line-height:1.45}"
      + ".pv .mk-title{text-align:center;font-size:20px;letter-spacing:.45em;margin:0 0 4px;font-weight:700}"
      + ".pv .mk-rule{border:none;border-top:2px solid #1a1a1a;margin:0 0 8px}"
      + ".pv .mk-meta{display:flex;gap:20px;justify-content:space-between}"
      + ".pv .mk-meta-left{flex:1 1 50%}.pv .mk-meta-right{flex:0 1 46%;margin-left:auto}"
      + ".pv .mk-atena-row{display:flex;gap:6px;border-bottom:1.5px solid #1a1a1a;padding-bottom:3px;font-size:14px;font-weight:600}"
      + ".pv .mk-block{margin-top:8px}.pv .mk-label{font-size:10px;color:#555;margin-bottom:2px;font-weight:700}"
      + ".pv .mk-no-row{margin-top:4px;font-weight:600}.pv .mk-issuer{margin-top:6px;display:grid;gap:1px}"
      + ".pv .mk-lbl{display:flex;gap:4px}.pv .mk-fixed{padding:0}"
      + ".pv .mk-greeting{margin:8px 0 4px}.pv .mk-subject{margin:4px 0}.pv .mk-tadashi,.pv .mk-confirm{margin:8px 0 4px}"
      + ".pv .mk-total-box{display:flex;justify-content:center;gap:8px;border:2px solid #1a1a1a;padding:6px;font-size:15px;font-weight:700;margin:8px 0}"
      + ".pv .mk-rec-amount{display:flex;justify-content:center;gap:8px;border-bottom:2px solid #1a1a1a;padding:8px 0 6px;font-size:17px;font-weight:700}"
      + ".pv table{width:100%;border-collapse:collapse;margin:8px 0}"
      + ".pv th,.pv td{border:1px solid #999;padding:4px 6px;text-align:left}.pv th{background:#f2f2f2;font-weight:700}"
      + ".pv .pv-dense td,.pv .pv-dense th{padding:2px 6px}"
      + ".pv .mk-summary{width:56%;margin-left:auto}.pv .mk-grand th,.pv .mk-grand td{font-weight:800;background:#ececec}"
      + ".pv .mk-num{text-align:right}.pv .mk-ctr{text-align:center;color:#555}.pv .mk-rate{text-align:right}"
      + ".pv .mk-bank{white-space:pre-line;background:#f7f7f7;border:1px solid #ddd;padding:6px 8px;margin-bottom:4px}"
      + ".pv .mk-pv{white-space:pre-wrap}"
      + "#printMeasure{position:fixed;left:-10000px;top:0;visibility:hidden}";
    document.head.appendChild(st);
  }
  // 印刷用の複製を作る（入力欄は文字に置き換え、画面だけのボタン・空の補足欄は外す）
  function buildPrintClone(form) {
    const clone = form.cloneNode(true);
    const srcEls = form.querySelectorAll("input, textarea, select");
    const dstEls = clone.querySelectorAll("input, textarea, select");
    srcEls.forEach((el, i) => { const span = document.createElement("span"); span.textContent = el.value || ""; span.className = "mk-pv"; dstEls[i].replaceWith(span); });
    clone.removeAttribute("hidden");
    clone.removeAttribute("id");
    clone.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));   // 先に組み立てた複製が画面に残るので、IDを重複させない
    clone.querySelectorAll(".mk-add, .mk-del-cell, .mk-del-col").forEach((el) => el.remove());   // 画面だけのボタン・削除の列は印刷に出さない
    if (clone.querySelectorAll(".mk-table tbody tr").length > 6) clone.classList.add("pv-dense");
    return clone;
  }
  // 1枚に入る倍率を決める（1.0から少しずつ縮める。下限0.55）
  function fitToPage(clone) {
    let m = document.getElementById("printMeasure");
    if (m) m.remove();
    m = document.createElement("div");
    m.id = "printMeasure"; m.className = "pv"; m.style.width = PV_W + "px";
    m.appendChild(clone);
    document.body.appendChild(m);
    let z = 1;
    clone.style.zoom = "1";
    while (m.offsetHeight > PV_H && z > 0.55) { z = Math.round((z - 0.02) * 100) / 100; clone.style.zoom = String(z); }
    clone.remove(); m.remove();
    return z;
  }
  // 印刷用シートは、入力の変更・表示の切り替えのあとに先に組み立てておく。ボタンを押したときは、すぐ印刷画面を開くだけ
  // （押した時に組み立てると、複製・縮小の計算の分だけ遅れるため）
  let builtSig = null, prepTimer = null;
  const printSig = () => mkCurrent + "\u0001" + (mkCurrent === "invoice" ? invF : recF).querySelectorAll("tbody tr").length + "\u0001" + [...(mkCurrent === "invoice" ? invF : recF).querySelectorAll("input, textarea, select")].map((el) => el.value).join("\u0001");
  // 組み立て済みで、中身が今と同じで、シートが実際に画面に在って中身も入っている時だけ true
  function printReady() {
    const sheet = document.getElementById("printSheet");
    return builtSig !== null && builtSig === printSig() && !!sheet && sheet.isConnected && sheet.childElementCount > 0 && sheet.textContent.length > 0;
  }
  function prepPrint(force) {
    prepTimer = null;
    ensurePrintStyle();
    const sig = printSig();
    if (!force && printReady()) return;
    builtSig = null;
    const clone = buildPrintClone(mkCurrent === "invoice" ? invF : recF);
    try { fitToPage(clone); } catch (e) { console.warn("fitToPage", e); }
    let sheet = document.getElementById("printSheet");
    if (!sheet) { sheet = document.createElement("div"); sheet.id = "printSheet"; sheet.className = "pv"; }
    if (!sheet.isConnected) document.body.appendChild(sheet);
    sheet.innerHTML = "";
    sheet.appendChild(clone);
    builtSig = sig;
  }
  function schedulePrep() {
    clearTimeout(prepTimer);
    prepTimer = setTimeout(() => {
      const run = () => { try { prepPrint(); } catch (e) { builtSig = null; console.warn("prepPrint", e); } };
      if (window.requestIdleCallback) requestIdleCallback(run, { timeout: 1500 }); else run();
    }, 250);
  }
  window.mkSchedulePrint = schedulePrep;   // 案件の切り替えなど、入力以外で中身が変わったときに呼ぶ
  [invF, recF].forEach((f) => { f.addEventListener("input", schedulePrep); f.addEventListener("change", schedulePrep); });
  document.getElementById("mkAddRow").addEventListener("click", schedulePrep);
  tabInv.addEventListener("click", schedulePrep);
  tabRec.addEventListener("click", schedulePrep);
  // 押したら必ず印刷画面を開く。準備が済んでいればすぐ開く。無い・古い・失敗していた時は、その場で組み立ててから開く
  document.getElementById("mkPrint").addEventListener("click", () => {
    clearTimeout(prepTimer);
    let ready = false;
    try { ready = !!printReady(); } catch (e) { ready = false; }
    if (ready) { window.print(); return; }
    try { prepPrint(true); } catch (e) {
      console.warn("print build failed", e);
      try { const sh = document.getElementById("printSheet"); if (sh) sh.remove(); builtSig = null; prepPrint(true); } catch (e2) { console.warn(e2); }
    }
    setTimeout(() => window.print(), 50);   // その場で組み立てた時は、描画が済むのを少し待ってから開く
  });
  schedulePrep();
  makerApplyCase();
})();

/* ---------- スワイプで開いているものを閉じる ---------- */
/* 資料ビューアは指についてきて、離したら滑って閉じる（または元に戻る）。
   ズーム中は画像の横スクロールを優先し、左端まで戻した時だけ閉じられる。 */
{ let swX = null, swY = null, swTrack = false, swLastX = 0, swLastT = 0, swVx = 0, swClosing = false;
  const viewerEl = () => document.getElementById("docViewer");
  const canSwipeViewer = () => {
    const v = viewerEl();
    if (!v || v.classList.contains("hidden")) return false;
    if (menuLayer.classList.contains("open")) return false;
    const st = window.dcDocSwipeState ? window.dcDocSwipeState() : { zoom: 1, left: 0 };
    return st.zoom <= 1.01 || st.left <= 0;
  };
  const closeViewer = () => {
    const wasMaker = window.dcMakerOpen && window.dcMakerOpen();
    document.getElementById("docBack")?.click();
    if (wasMaker) showTab(window.dcPrevScreen());   // 請求書・領収書メーカーは、左端スワイプで開く直前の画面へ戻る（履歴が無ければホーム）
  };
  const resetViewerTransform = () => {
    const v = viewerEl(); if (!v) return;
    v.style.transition = ""; v.style.transform = ""; v.style.opacity = "";
  };
  document.addEventListener("touchstart", (e) => {
    if (swClosing || e.touches.length !== 1) { swTrack = false; return; }
    const t = e.changedTouches[0]; swX = t.clientX; swY = t.clientY; swLastX = swX; swLastT = performance.now(); swVx = 0;
    const maker = window.dcMakerOpen && window.dcMakerOpen();
    swTrack = canSwipeViewer() && (!maker || swX <= 40);
  }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (!swTrack || swClosing || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - swX, dy = t.clientY - swY;
    const now = performance.now();
    swVx = (t.clientX - swLastX) / Math.max(1, now - swLastT); swLastX = t.clientX; swLastT = now;
    if (dx < 0) { swTrack = false; resetViewerTransform(); return; }
    if (dx > 12 && Math.abs(dy) < dx * 0.7) {
      e.preventDefault();
      const v = viewerEl(); if (!v) return;
      v.style.transition = "none";
      v.style.transform = "translateX(" + dx + "px)";
      v.style.opacity = String(Math.max(0.35, 1 - dx / (window.innerWidth * 1.2)));
    }
  }, { passive: false });
  document.addEventListener("touchend", (e) => {
    if (swX === null) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - swX, dy = t.clientY - swY, startX = swX;
    const wasTracking = swTrack; swX = null; swTrack = false;
    // メニューが開いている時は、右へのスワイプで閉じる（始めた場所は問わない）
    if (menuLayer.classList.contains("open")) {
      if (dx >= 48 && Math.abs(dy) <= 60) setMenu(false);
      return;
    }
    const v = viewerEl();
    if (v && !v.classList.contains("hidden")) {
      if (wasTracking) {
        if ((dx >= 90 || (dx >= 50 && swVx > 0.4)) && Math.abs(dy) < 80) {
          swClosing = true;
          v.style.transition = "transform .22s ease-out, opacity .22s ease-out";
          v.style.transform = "translateX(100%)";
          v.style.opacity = "0";
          setTimeout(() => { closeViewer(); resetViewerTransform(); swClosing = false; }, 230);
        } else {
          v.style.transition = "transform .2s ease-out, opacity .2s ease-out";
          v.style.transform = ""; v.style.opacity = "";
          setTimeout(resetViewerTransform, 220);
        }
        return;
      }
      // 従来の判定（タッチの動きを拾えなかった時の予備）
      if (startX <= 28 && dx >= 64 && Math.abs(dy) <= 42) closeViewer();
    }
  }, { passive: true });
  document.addEventListener("touchcancel", () => { swX = null; swTrack = false; if (!swClosing) resetViewerTransform(); }, { passive: true });
}

/* ---------- 他アプリから戻る時のタブ指定 ---------- */
{ let rt = ""; try { rt = sessionStorage.getItem("dcReopenTab") || ""; sessionStorage.removeItem("dcReopenTab"); } catch { /* なし */ }
  if (rt && rt !== "home" && document.getElementById("tab-" + rt)) showTab(rt);
  try { if (sessionStorage.getItem("dcReopenToast")) { sessionStorage.removeItem("dcReopenToast"); toast("更新しました"); } } catch { /* なし */ } } // 新しい版への自動切り替えで再読み込みした時に、直前のタブへ戻す
{ const ot = localStorage.getItem("dcOpenTab"); if (ot) { localStorage.removeItem("dcOpenTab"); if (document.getElementById("tab-" + ot)) showTab(ot); } }
