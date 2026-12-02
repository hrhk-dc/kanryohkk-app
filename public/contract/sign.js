// お客様の署名ページ：/sign.html?k=契約のリンク番号
// ログインは不要。リンクを知っている人だけが、その1件を開ける（推測できない長い番号）。
import { initializeApp, getFirestore, doc, getDoc, updateDoc, serverTimestamp } from "./firebase.js";
import { firebaseConfig } from "./firebase-config.js";
import { renderContract, APPLICANT_FIELDS, REFUND_TEXT, AGREE_TEXT, ELECTRONIC_TEXT, canonical, sha256Hex, esc, jpDateTime } from "./contract.js";
import { createPad } from "./pad.js";

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const main = document.getElementById("main");
const key = new URLSearchParams(location.search).get("k") || "";

function message(title, body) {
  main.innerHTML = `<div class="sg-msg"><h2>${title}</h2><p>${body}</p></div>`;
}

async function load() {
  if (!/^[A-Za-z0-9]{20,64}$/.test(key)) return message("リンクが正しくありません", "担当者から届いたリンクを、もう一度そのまま開いてください。");
  let snap;
  try {
    snap = await getDoc(doc(db, "contracts", key));
  } catch (e) {
    console.error(e);
    return message("読み込めませんでした", "通信の状態をご確認のうえ、ページを開き直してください。");
  }
  if (!snap.exists()) return message("この契約書は見つかりません", "リンクの期限が切れたか、取り消された可能性があります。担当者にお問い合わせください。");
  const c = snap.data();
  if (c.status === "cancelled") return message("この契約書は取り消されました", "担当者にお問い合わせください。");
  if (c.status === "signed") return showSigned(c, false);
  showForm(c);
}

function showSigned(c, justNow) {
  main.innerHTML = `
    <div class="sg-msg sg-done no-print">
      <h2>${justNow ? "お申し込みありがとうございました" : "署名済みの契約書です"}</h2>
      <p>${esc(jpDateTime(c.signedAt))}に電子署名で締結しました。下の契約書が控えです。<br>
      「控えを保存する」から、PDFで保存または印刷できます。このページのリンクからも、いつでも見られます。</p>
    </div>
    ${renderContract(c)}
    <div class="sg-savebar no-print"><button class="sg-btn ghost" id="printBtn" type="button">控えを保存する（PDF・印刷）</button></div>`;
  document.getElementById("printBtn").onclick = () => window.print();
}

function showForm(c) {
  const a = c.applicant || {};
  const fields = APPLICANT_FIELDS.map(([k, label, req]) => `
    <label class="sg-field"><span>${label}${req ? "<em>必須</em>" : ""}</span>
      <input name="${k}" value="${esc(a[k] || "")}" ${k === "email" ? 'type="email" autocomplete="email" inputmode="email"' : k === "tel" ? 'type="tel" autocomplete="tel" inputmode="tel"' : 'type="text"'}></label>`).join("");

  main.innerHTML = `
    <div class="sg-steps no-print">
      <strong>${esc((c.applicant || {}).storeName || "お客様")} 様</strong>　担当：${esc((c.sales || {}).name || "")}<br>
      お申し込みは次の3つで完了します。
      <ol><li>申込者の情報を確認・入力する</li><li>契約書の内容を最後まで読む</li><li>同意して署名する</li></ol>
    </div>

    <section class="sg-card no-print" id="infoCard">
      <h2>1. 申込者の情報</h2>
      <p class="sg-sub">担当者が入力した内容が入っています。違うところは直してください。</p>
      <form id="infoForm" autocomplete="on">${fields}</form>
    </section>

    <section class="sg-card no-print"><h2>2. 契約書の内容</h2><p class="sg-sub">下の契約書を最後までお読みください。入力した情報はそのまま反映されます。</p></section>
    <div id="preview"></div>

    <section class="sg-card no-print" id="signCard">
      <h2>3. 同意と署名</h2>
      <label class="sg-check"><input type="checkbox" id="agRefund"><span>${REFUND_TEXT}</span></label>
      <label class="sg-check"><input type="checkbox" id="agTerms"><span>${AGREE_TEXT}</span></label>
      <label class="sg-check"><input type="checkbox" id="agElec"><span>${ELECTRONIC_TEXT}</span></label>
      <label class="sg-field"><span>署名する方のお名前<em>必須</em></span><input id="signerName" type="text" autocomplete="name" value="${esc(a.repName || "")}"></label>
      <div class="sg-field"><span>署名（指でお名前を書いてください）<em>必須</em></span>
        <div class="sg-pad-wrap"><canvas class="sg-pad" id="pad"></canvas><div class="sg-pad-hint" id="padHint">ここに署名</div></div>
        <div class="sg-row"><span style="font-size:12px;color:#666">書き直すときは「消す」</span><button type="button" class="sg-btn ghost" id="clearPad">消す</button></div>
      </div>
      <button class="sg-btn primary" id="submitBtn" type="button">同意して署名する</button>
      <p class="sg-err" id="err"></p>
    </section>
    <div class="sg-jump no-print" id="jump"><button class="sg-btn primary" type="button" id="jumpBtn">署名へ進む</button></div>`;

  const form = document.getElementById("infoForm");
  const preview = document.getElementById("preview");
  const readApplicant = () => Object.fromEntries(APPLICANT_FIELDS.map(([k]) => [k, (form.elements[k].value || "").trim()]));
  const repaint = () => { preview.innerHTML = renderContract(c, { applicant: readApplicant(), sigPlaceholder: "（このあと下で署名します）" }); };
  repaint();
  form.addEventListener("input", repaint);

  const hint = document.getElementById("padHint");
  const pad = createPad(document.getElementById("pad"), () => { hint.style.display = pad && !pad.isEmpty() ? "none" : ""; });
  document.getElementById("clearPad").onclick = () => pad.clear();

  // 署名欄が見えたら下の「署名へ進む」を隠す
  const jump = document.getElementById("jump");
  document.getElementById("jumpBtn").onclick = () => document.getElementById("signCard").scrollIntoView({ behavior: "smooth" });
  new IntersectionObserver((es) => { jump.style.display = es[0].isIntersecting ? "none" : ""; }).observe(document.getElementById("signCard"));

  const err = document.getElementById("err");
  const btn = document.getElementById("submitBtn");
  btn.onclick = async () => {
    err.textContent = "";
    const ap = readApplicant();
    const missing = APPLICANT_FIELDS.filter(([k, , req]) => req && !ap[k]).map(([, l]) => l);
    if (missing.length) { err.textContent = `申込者の情報に未入力があります：${missing.join("、")}`; document.getElementById("infoCard").scrollIntoView({ behavior: "smooth" }); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ap.email)) { err.textContent = "メールアドレスの形をご確認ください。"; return; }
    const agree = { refund: document.getElementById("agRefund").checked, terms: document.getElementById("agTerms").checked, electronic: document.getElementById("agElec").checked };
    if (!agree.refund || !agree.terms || !agree.electronic) { err.textContent = "3つの確認欄すべてにチェックを入れてください。"; return; }
    const signerName = document.getElementById("signerName").value.trim();
    if (!signerName) { err.textContent = "署名する方のお名前を入力してください。"; return; }
    if (pad.isEmpty()) { err.textContent = "署名欄に、指でお名前を書いてください。"; return; }
    if (!window.confirm("この内容で署名して申し込みます。よろしいですか？")) return;

    btn.disabled = true; btn.textContent = "送信しています…";
    try {
      const signature = pad.toPng();
      const docHash = await sha256Hex(canonical({ ...c, applicant: ap, signerName, signature }));
      await updateDoc(doc(db, "contracts", key), {
        status: "signed", applicant: ap, signerName, signature, agree,
        signedAt: serverTimestamp(), signedUa: navigator.userAgent.slice(0, 300), docHash
      });
      const snap = await getDoc(doc(db, "contracts", key));
      showSigned(snap.data(), true);
      window.scrollTo(0, 0);
    } catch (e) {
      console.error(e);
      btn.disabled = false; btn.textContent = "同意して署名する";
      err.textContent = "送信できませんでした。通信の状態をご確認のうえ、もう一度お試しください。すでに署名済みの場合は、ページを開き直すと控えが表示されます。";
    }
  };
}

load();
