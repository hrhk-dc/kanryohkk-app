// GitHub Actions（dc-demo-lp の site-check）で動く：店ごとに Google マップのウェブサイト欄を調べ、最終結果（own/none）を /api/ml-site-check に送る。
// 環境変数：SHOPS（[[key,name,address,lat,lng],…] のJSON）、DC_INTEGRATION_TOKEN、APP_URL（省略可）
import { checkShopSite } from "../lib/google-site.js";
const APP = process.env.APP_URL || "https://kanryohkk-app.pages.dev";
const shops = JSON.parse(process.env.SHOPS || "[]").slice(0, 20);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const out = [];
for (const [key, name, address, lat, lng] of shops) {
  let r = await checkShopSite({ name, address, lat, lng });
  if (r.status === "unknown" && /429/.test(r.why || "")) { await wait(20000); r = await checkShopSite({ name, address, lat, lng }); }
  console.log(name, r.status, r.why || "");
  if (r.status === "own" || r.status === "none") out.push({ key, status: r.status, url: r.url || "" });
  await wait(3000);
}
if (out.length) {
  const res = await fetch(APP + "/api/ml-site-check", { method: "POST", headers: { "Content-Type": "application/json", "X-Integration-Token": process.env.DC_INTEGRATION_TOKEN || "" }, body: JSON.stringify({ results: out }) });
  console.log("保存", res.status, (await res.text()).slice(0, 100));
  if (!res.ok) process.exit(1);
}
