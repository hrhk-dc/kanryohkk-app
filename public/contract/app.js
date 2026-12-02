// MISERU+ 契約（営業用）
// 営業マンがログイン → 申込書兼契約書を作る → お客様にリンクを送る（LINE・メール・QR）→ お客様がスマホで署名。
// ログインとメンバー管理は完了報告アプリ（Firebase: dc-report-8e1d1）と同じものを使う。
import {
  initializeApp, getAuth, onAuthStateChanged, signInWithRedirect, getRedirectResult, GoogleAuthProvider,
  signInWithEmailAndPassword, signOut,
  getFirestore, doc, getDoc, setDoc, updateDoc, collection, query, where, getDocs, serverTimestamp, deleteDoc
} from "./firebase.js";
import { firebaseConfig } from "./firebase-config.js";
import { PLANS, PAY_METHODS, TERMS, APPLICANT_FIELDS, TERMS_VERSION, renderContract, esc, jpDate, jpDateTime, yen } from "./contract.js";

const OWNER_EMAIL = "hrhk@dc-hm.com";
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const $ = (s, el = document) => el.querySelector(s);
const view = $("#view");
let user = null;
let members = { emails: [], admins: [] };
let myName = "";

const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  share: '<path d="M12 15V4M8 8l4-4 4 4"/><path d="M5 12v6.5A1.5 1.5 0 006.5 20h11a1.5 1.5 0 001.5-1.5V12"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="3"/><path d="M16 8V6.5A2.5 2.5 0 0013.5 4h-7A2.5 2.5 0 004 6.5v7A2.5 2.5 0 006.5 16H8"/>',
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="3"/><path d="M4.5 7.5l7.5 5.5 7.5-5.5"/>',
  chat: '<path d="M4.5 6.5a2 2 0 012-2h11a2 2 0 012 2v8a2 2 0 01-2 2H10l-4.5 3.5V16.5h1a2 2 0 01-2-2z"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 17.5h2"/>',
  qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/>',
  print: '<path d="M7 9V4h10v5"/><rect x="4" y="9" width="16" height="7" rx="2"/><path d="M7 14h10v6H7z"/>',
  left: '<path d="M14.5 6l-6 6 6 6"/>',
  edit: '<path d="M4.5 19.5h4l10-10-4-4-10 10z"/><path d="M13 7l4 4"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 01-13 5.1M4.5 12a7.5 7.5 0 0113-5.1"/><path d="M17.5 3.5v3.6h-3.6M6.5 20.5v-3.6h3.6"/>',
  google: '<circle cx="12" cy="12" r="8.5"/><path d="M12.2 11.6h5.3a5.6 5.6 0 11-1.6-4"/>'
};
const ic = (n) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ""}</svg>`;

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2200);
}
const myEmail = () => (user?.email || "").toLowerCase();
const isOwner = () => !!user && user.emailVerified && myEmail() === OWNER_EMAIL;
const isAdmin = () => isOwner() || (!!user && user.emailVerified && (members.admins || []).includes(myEmail()));
const isMember = () => isAdmin() || (!!user && user.emailVerified && (members.emails || []).includes(myEmail()));
const signUrl = (id) => `${location.origin}/contract/sign.html?k=${id}`;
const todayYmd = () => { const d = new Date(Date.now() + (9 * 60 + new Date().getTimezoneOffset()) * 60000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
function newId(len = 24) {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const r = crypto.getRandomValues(new Uint8Array(len));
  return [...r].map((b) => abc[b % abc.length]).join("");
}
const STATUS = { sent: ["署名待ち", "wait"], signed: ["締結済み", "ok"], cancelled: ["取り消し", "off"] };
const badge = (s) => `<span class="badge ${(STATUS[s] || ["", ""])[1]}">${(STATUS[s] || [s])[0]}</span>`;

/* ---------- ログイン ---------- */
getRedirectResult(auth).catch((e) => { console.error(e); sessionStorage.setItem("loginErr", "Googleログインに失敗しました。もう一度お試しください。"); });
$("#logoutBtn").onclick = () => signOut(auth);

onAuthStateChanged(auth, async (u) => {
  user = u;
  $("#logoutBtn").classList.toggle("hidden", !u);
  $("#who").textContent = u ? (u.email || "") : "";
  if (!u) return showLogin();
  try {
    const m = await getDoc(doc(db, "settings", "members"));
    members = m.exists() ? { emails: [], admins: [], ...m.data() } : { emails: [], admins: [] };
  } catch (e) { console.error(e); }
  if (!u.emailVerified) return showMsg("メールアドレスの確認が済んでいません", "登録したメールに届いた確認のリンクを開いてから、もう一度ログインしてください（完了報告アプリと同じアカウントです）。");
  if (!isMember()) return showMsg("利用の許可がまだありません", "このアプリは完了報告アプリと同じメンバーが使えます。完了報告アプリで「利用を申請」し、管理者に許可してもらってください。");
  try { const me = await getDoc(doc(db, "users", u.uid)); myName = me.exists() ? (me.data().name || "") : ""; } catch { myName = ""; }
  route();
});

function showLogin() {
  const err = sessionStorage.getItem("loginErr") || ""; sessionStorage.removeItem("loginErr");
  view.innerHTML = `<section class="card">
    <h2>ログイン</h2>
    <p class="muted">完了報告アプリと同じアカウントでログインしてください。</p>
    <button id="googleBtn" class="pill primary block" type="button">${ic("google")}Googleでログイン</button>
    <h3>メールアドレスでログイン</h3>
    <form id="loginForm">
      <label class="field"><span>メールアドレス</span><input name="email" type="email" autocomplete="username" required></label>
      <label class="field"><span>パスワード</span><input name="pw" type="password" autocomplete="current-password" required></label>
      <button class="pill block" type="submit">ログイン</button>
    </form>
    <p class="err" id="loginErr">${esc(err)}</p>
  </section>`;
  $("#googleBtn").onclick = async () => {
    const p = new GoogleAuthProvider(); p.setCustomParameters({ prompt: "select_account" });
    try { await signInWithRedirect(auth, p); } catch (e) { $("#loginErr").textContent = "Googleログインを始められませんでした。"; }
  };
  $("#loginForm").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try { await signInWithEmailAndPassword(auth, f.email.value.trim(), f.pw.value); }
    catch { $("#loginErr").textContent = "メールアドレスかパスワードが違います。"; }
  };
}
function showMsg(title, body) {
  view.innerHTML = `<section class="card"><h2>${esc(title)}</h2><p class="muted">${esc(body)}</p></section>`;
}

/* ---------- 画面の切り替え（#/ 一覧, #/new 作成, #/c/ID 詳細, #/edit/ID 修正） ---------- */
window.addEventListener("hashchange", () => user && isMember() && route());
function route() {
  const h = location.hash.replace(/^#/, "") || "/";
  window.scrollTo(0, 0);
  let m;
  if (h === "/new") return showEdit(null);
  if ((m = /^\/c\/([A-Za-z0-9]+)$/.exec(h))) return showDetail(m[1]);
  if ((m = /^\/edit\/([A-Za-z0-9]+)$/.exec(h))) return showEdit(m[1]);
  return showList();
}

/* ---------- 一覧 ---------- */
let listFilter = "all", listScope = "mine";
async function showList() {
  view.innerHTML = `
    <section class="card">
      <h2>申込書兼契約書</h2>
      <p class="muted">作った契約書のリンクをお客様に送ると、お客様がスマホで内容を確認して署名できます。</p>
      <a class="pill primary block" href="#/new">${ic("plus")}新しい契約書を作る</a>
    </section>
    <div class="row">
      <div class="seg" id="filterSeg">
        <button data-f="all">すべて</button><button data-f="sent">署名待ち</button><button data-f="signed">締結済み</button><button data-f="cancelled">取り消し</button>
      </div>
      ${isAdmin() ? `<div class="seg" id="scopeSeg"><button data-s="mine">自分の分</button><button data-s="all">全員分</button></div>` : ""}
      <span class="grow"></span>
      <button class="pill small" id="reloadBtn" type="button">${ic("refresh")}更新</button>
    </div>
    <div class="list" id="list" style="margin-top:12px"><div class="faint">読み込んでいます…</div></div>`;
  const paint = () => {
    view.querySelectorAll("#filterSeg button").forEach((b) => b.classList.toggle("on", b.dataset.f === listFilter));
    view.querySelectorAll("#scopeSeg button").forEach((b) => b.classList.toggle("on", b.dataset.s === listScope));
  };
  paint();
  view.querySelectorAll("#filterSeg button").forEach((b) => (b.onclick = () => { listFilter = b.dataset.f; paint(); draw(); }));
  view.querySelectorAll("#scopeSeg button").forEach((b) => (b.onclick = () => { listScope = b.dataset.s; paint(); load(); }));
  $("#reloadBtn").onclick = () => load();

  let rows = [];
  const draw = () => {
    const list = $("#list");
    const r = rows.filter((c) => listFilter === "all" || c.status === listFilter);
    if (!r.length) { list.innerHTML = `<div class="faint">まだありません。</div>`; return; }
    list.innerHTML = r.map((c) => `<a class="item" href="#/c/${c.id}">
      <div class="main"><div class="name">${esc(c.applicant?.storeName || "（店舗名未入力）")}</div>
      <div class="meta">${esc(PLANS[c.plan]?.name || "")}　申込日 ${esc(jpDate(c.applyDate))}${listScope === "all" ? `　担当 ${esc(c.sales?.name || c.authorEmail || "")}` : ""}${c.status === "signed" ? `　署名 ${esc(jpDateTime(c.signedAt))}` : ""}</div></div>
      ${badge(c.status)}</a>`).join("");
  };
  const load = async () => {
    $("#list").innerHTML = `<div class="faint">読み込んでいます…</div>`;
    try {
      const col = collection(db, "contracts");
      const q = isAdmin() && listScope === "all" ? query(col) : query(col, where("authorUid", "==", user.uid));
      const snap = await getDocs(q);
      rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const t = (x) => (x?.toMillis ? x.toMillis() : 0);
      rows.sort((a, b) => t(b.createdAt) - t(a.createdAt));
      draw();
    } catch (e) {
      console.error(e);
      $("#list").innerHTML = `<div class="err">読み込めませんでした。データベースの設定（ルール）が済んでいるか、管理者に確認してください。</div>`;
    }
  };
  load();
}

/* ---------- 作成・修正 ---------- */
async function showEdit(id) {
  let c = null;
  if (id) {
    try { const s = await getDoc(doc(db, "contracts", id)); if (s.exists()) c = { id, ...s.data() }; } catch (e) { console.error(e); }
    if (!c) return showMsg("見つかりません", "この契約書は見つかりませんでした。");
    if (c.status !== "sent") { location.hash = `#/c/${id}`; return; }
  }
  let a = c?.applicant || {};
  if (!id && !c) {
    try {
      const cur = JSON.parse(localStorage.getItem("dcCurrentCase") || "null");
      if (cur && cur.caseNo) a = { caseNo: cur.caseNo, storeName: cur.shop || "" };
    } catch (e) {}
  }
  const sp = c?.special || {};
  const plan = c?.plan || "p3";
  view.innerHTML = `
    <div class="row no-print"><a class="pill small" href="${id ? `#/c/${id}` : "#/"}">${ic("left")}戻る</a></div>
    <form id="f">
      <section class="card">
        <h2>${id ? "契約書を直す" : "新しい契約書"}</h2>
        <p class="muted">お客様の情報は空欄でも作れます（お客様が署名の前に入力・確認します）。</p>
        <label class="field"><span>申込日</span><input name="applyDate" type="date" value="${esc(c?.applyDate || todayYmd())}" required></label>
      </section>

      <section class="card">
        <h2>申込者</h2>
        ${APPLICANT_FIELDS.map(([k, label]) => `<label class="field"><span>${label}<em>お客様も入力できます</em></span>
          <input name="a_${k}" value="${esc(a[k] || "")}" ${k === "email" ? 'type="email" inputmode="email"' : k === "tel" ? 'type="tel" inputmode="tel"' : 'type="text"'}></label>`).join("")}
      </section>

      <section class="card">
        <h2>担当者</h2>
        <div class="grid2">
          <label class="field"><span>担当者（営業担当）</span><input name="salesName" value="${esc(c?.sales?.name || myName || "")}" required></label>
          <label class="field"><span>電話番号（営業担当）</span><input name="salesTel" type="tel" inputmode="tel" value="${esc(c?.sales?.tel || localStorage.getItem("salesTel") || "")}" required></label>
        </div>
      </section>

      <section class="card">
        <h2>申込プラン</h2>
        <div class="choices three">
          ${Object.entries(PLANS).map(([k, p]) => `<label class="choice"><input type="radio" name="plan" value="${k}" ${plan === k ? "checked" : ""}>
            <span class="box"><span class="t">${p.name}</span><span class="d">プラン料 ${p.feeText}／月<br>${p.total[0]}・${p.total[1]}</span></span></label>`).join("")}
        </div>
      </section>

      <section class="card">
        <h2>支払条件</h2>
        <h3>支払方法</h3>
        <div class="choices three">
          ${Object.entries(PAY_METHODS).map(([k, v]) => `<label class="choice"><input type="radio" name="payMethod" value="${k}" ${(c?.payMethod || "transfer") === k ? "checked" : ""}><span class="box"><span class="t">${v}</span></span></label>`).join("")}
        </div>
        <label class="field"><span>初回の支払日<em>契約締結後、約1週間以内</em></span><input name="firstPayDate" type="date" value="${esc(c?.firstPayDate || "")}"></label>
      </section>

      <section class="card">
        <h2>特記事項</h2>
        <div class="grid2">
          <label class="field"><span>プラン料（月額・税込）</span><input name="planFee" type="number" inputmode="numeric" min="0" step="1" value="${esc(sp.planFee ?? PLANS[plan].fee)}"></label>
          <label class="field"><span>着手金（税込）</span><input name="deposit" type="number" inputmode="numeric" min="0" step="1" value="${esc(sp.deposit ?? 50000)}"></label>
        </div>
        <h3>契約期間</h3>
        <div class="choices">
          ${Object.entries(TERMS).map(([k, v]) => `<label class="choice"><input type="radio" name="term" value="${k}" ${(sp.term || "normal") === k ? "checked" : ""}><span class="box"><span class="t">${v}</span></span></label>`).join("")}
        </div>
        <p class="warn" id="warn"></p>
        <label class="field"><span>その他（ロゴデザインのオプション金額など）<em>空欄なら載りません</em></span><textarea name="note">${esc(sp.note || "")}</textarea></label>
      </section>

      <section class="card no-print">
        <button class="pill primary block" type="submit" id="saveBtn">${id ? "直した内容で保存する" : "作成して送る準備をする"}</button>
        <p class="err" id="err"></p>
      </section>
    </form>`;

  const f = $("#f");
  // プランを変えたら、プラン料の初期値もそのプランの金額にする（手で変えていなければ）
  let feeTouched = !!c;
  f.planFee.addEventListener("input", () => (feeTouched = true));
  f.querySelectorAll('input[name="plan"]').forEach((r) => r.addEventListener("change", () => { if (!feeTouched) f.planFee.value = PLANS[f.plan.value].fee; checkRules(); }));
  ["planFee"].forEach((n) => f[n].addEventListener("input", checkRules));
  f.querySelectorAll('input[name="term"]').forEach((r) => r.addEventListener("change", checkRules));
  // 社内の値引きルールのお知らせ（お客様の契約書には出ない）
  function checkRules() {
    const p = PLANS[f.plan.value];
    const fee = Number(f.planFee.value);
    const w = [];
    if (f.planFee.value !== "" && fee < p.fee) {
      const off = p.fee - fee;
      if (f.plan.value === "p1") w.push("月額1万円プランは値引きできません。");
      if (fee < p.fee / 2) w.push("値引きは半額までです。");
      if (off >= 10000 && f.term.value !== "year") w.push("値引きが1万円以上のときは、契約期間を「1年間」にします。");
      if (off < 10000 && f.term.value === "year") w.push("1万円未満の値引きは、契約期間「通常」と同じ扱いです。");
    }
    $("#warn").textContent = w.join(" ");
  }
  checkRules();

  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("#saveBtn"); btn.disabled = true;
    const applicant = Object.fromEntries(APPLICANT_FIELDS.map(([k]) => [k, f[`a_${k}`].value.trim()]));
    const num = (v) => (v === "" ? null : Math.round(Number(v)));
    const data = {
      applyDate: f.applyDate.value,
      applicant,
      sales: { name: f.salesName.value.trim(), tel: f.salesTel.value.trim() },
      plan: f.plan.value,
      payMethod: f.payMethod.value,
      firstPayDate: f.firstPayDate.value || "",
      special: { planFee: num(f.planFee.value), deposit: num(f.deposit.value), term: f.term.value, note: f.note.value.trim() },
      updatedAt: serverTimestamp()
    };
    localStorage.setItem("salesTel", data.sales.tel);
    try {
      if (id) {
        await updateDoc(doc(db, "contracts", id), data);
        toast("保存しました");
        location.hash = `#/c/${id}`;
      } else {
        const nid = newId();
        const d = todayYmd().replace(/-/g, "").slice(2);
        await setDoc(doc(db, "contracts", nid), {
          ...data,
          no: `K${d}-${nid.slice(0, 4).toUpperCase()}`,
          status: "sent",
          termsVersion: TERMS_VERSION,
          authorUid: user.uid, authorEmail: user.email, authorName: data.sales.name,
          createdAt: serverTimestamp()
        });
        location.hash = `#/c/${nid}`;
      }
    } catch (err) {
      console.error(err);
      btn.disabled = false;
      $("#err").textContent = "保存できませんでした。通信の状態か、データベースの設定（ルール）をご確認ください。";
    }
  };
}

/* ---------- 詳細・共有 ---------- */
async function showDetail(id) {
  let c = null;
  try { const s = await getDoc(doc(db, "contracts", id)); if (s.exists()) c = { id, ...s.data() }; } catch (e) { console.error(e); }
  if (!c) return showMsg("見つかりません", "この契約書は見つかりませんでした。");
  const url = signUrl(id);
  const canEdit = c.status === "sent" && (c.authorUid === user.uid || isAdmin());
  const store = c.applicant?.storeName || "";
  const msg = `${store ? store + " 様\n" : ""}MISERU+ 申込書兼契約書のご確認とご署名のお願いです。\n下のリンクから内容をご確認のうえ、ご署名をお願いいたします。\n${url}\n\n株式会社DC 担当：${c.sales?.name || ""}`;
  const subject = "MISERU+ 申込書兼契約書のご確認とご署名のお願い";
  const email = c.applicant?.email || "";
  const tel = (c.applicant?.tel || "").replace(/[^\d+]/g, "");

  view.innerHTML = `
    <div class="row no-print"><a class="pill small" href="#/">${ic("left")}一覧へ</a><span class="grow"></span>
      <button class="pill small" id="reload" type="button">${ic("refresh")}最新にする</button></div>
    <section class="card no-print">
      <div class="row"><h2 class="grow">${esc(store || "（店舗名未入力）")}</h2>${badge(c.status)}</div>
      <p class="muted">契約番号 ${esc(c.no || "")}${c.applicant?.caseNo ? `　案件番号 ${esc(c.applicant.caseNo)}` : ""}　${esc(PLANS[c.plan]?.name || "")}　申込日 ${esc(jpDate(c.applyDate))}</p>
      ${c.status === "sent" ? `
        <h3>お客様にリンクを送る</h3>
        <div class="linkbox"><code>${esc(url)}</code><button class="pill small" id="copyBtn" type="button">${ic("copy")}コピー</button></div>
        <div class="share-grid">
          <button class="pill primary" id="shareBtn" type="button">${ic("share")}送る（LINE・メールなど）</button>
          <a class="pill" href="https://line.me/R/share?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">${ic("chat")}LINEで送る</a>
          <a class="pill" href="mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(msg)}">${ic("mail")}メールで送る</a>
          <a class="pill" href="sms:${esc(tel)}?&body=${encodeURIComponent(msg)}">${ic("phone")}SMSで送る</a>
          <button class="pill" id="qrBtn" type="button">${ic("qr")}QRコードを出す</button>
        </div>
        <div id="qrBox" class="hidden"><div class="qr"><div class="qr-inner" id="qr"></div></div><p class="faint" style="text-align:center">お客様のスマホのカメラで読み取ると、署名ページが開きます。</p></div>
        <p class="faint">お客様が署名すると、この画面と一覧が「締結済み」になります（「最新にする」で確認できます）。</p>
        ${canEdit ? `<div class="row" style="margin-top:12px"><a class="pill" href="#/edit/${id}">${ic("edit")}内容を直す</a><span class="grow"></span><button class="pill danger" id="cancelBtn" type="button">取り消す</button></div>` : ""}
      ` : c.status === "signed" ? `
        <p>${esc(jpDateTime(c.signedAt))}にお客様（${esc(c.signerName || "")}）が署名し、締結しました。</p>
        <div class="linkbox"><code>${esc(url)}</code><button class="pill small" id="copyBtn" type="button">${ic("copy")}コピー</button></div>
        <p class="faint">このリンクはお客様の控えです。お客様が控えをなくしたときは、このリンクを送り直してください。</p>
        <button class="pill" id="printBtn" type="button">${ic("print")}控えを保存する（PDF・印刷）</button>
      ` : `<p class="muted">この契約書は取り消されています。お客様がリンクを開いても署名できません。</p>
        ${isAdmin() ? `<button class="pill danger" id="deleteBtn" type="button">完全に削除する</button>` : ""}`}
    </section>
    <div class="doc-wrap">${renderContract(c, { sigPlaceholder: "（お客様の署名待ち）" })}</div>`;

  $("#reload").onclick = () => showDetail(id);
  const copy = async () => { try { await navigator.clipboard.writeText(url); toast("リンクをコピーしました"); } catch { prompt("このリンクをコピーしてください", url); } };
  $("#copyBtn") && ($("#copyBtn").onclick = copy);
  $("#printBtn") && ($("#printBtn").onclick = () => window.print());
  $("#shareBtn") && ($("#shareBtn").onclick = async () => {
    if (navigator.share) { try { await navigator.share({ title: subject, text: msg.replace(url, "").trim(), url }); } catch {} }
    else copy();
  });
  $("#qrBtn") && ($("#qrBtn").onclick = () => {
    const box = $("#qrBox"); box.classList.toggle("hidden");
    if (!box.classList.contains("hidden") && window.qrcode) {
      const q = window.qrcode(0, "M"); q.addData(url); q.make();
      $("#qr").innerHTML = q.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
    } else if (!window.qrcode) { $("#qr").textContent = "QRコードを作れませんでした。リンクのコピーをお使いください。"; }
  });
  $("#cancelBtn") && ($("#cancelBtn").onclick = async () => {
    if (!confirm("この契約書を取り消します。お客様はリンクを開いても署名できなくなります。よろしいですか？")) return;
    try { await updateDoc(doc(db, "contracts", id), { status: "cancelled", updatedAt: serverTimestamp() }); toast("取り消しました"); showDetail(id); }
    catch (e) { console.error(e); toast("取り消せませんでした"); }
  });
  $("#deleteBtn") && ($("#deleteBtn").onclick = async () => {
    if (!confirm("この契約書を完全に削除します。元に戻せません。よろしいですか？")) return;
    try { await deleteDoc(doc(db, "contracts", id)); toast("削除しました"); location.hash = "#/"; }
    catch (e) { console.error(e); toast("削除できませんでした"); }
  });
}
