// GitHub Actions（dc-demo-lp の site-check）で動く：店ごとに Google マップの店ページの情報を読み、1店ずつ結果（own/none＋住所・座標・業種・営業時間）を /api/ml-site-check に送る。
// 環境変数：SHOPS（[[key,name,address,lat,lng],…] のJSON）、DC_INTEGRATION_TOKEN、APP_URL（省略可）
import { checkShopSite } from "../lib/google-site.js";
import { shapePlace } from "../lib/google-place.js";
const APP = process.env.APP_URL || "https://kanryohkk-app.pages.dev";
const shops = JSON.parse(process.env.SHOPS || "[]").slice(0, 20);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = false;
for (const [key, name, address, lat, lng] of shops) {
  let r = await checkShopSite({ name, address, lat, lng });
  if (r.status === "unknown" && /429/.test(r.why || "")) { await wait(8000); r = await checkShopSite({ name, address, lat, lng }); }
  console.log(name, r.status, r.why || "");
  if (r.status === "own" || r.status === "none") {
    const row = { key, status: r.status, url: r.url || "" };
    if (r.status === "none" && r.place) {
      const sp = shapePlace({ ...r.place, hoursList: r.place.hoursList });
      row.p = { a: sp.address, la: sp.lat, ln: sp.lng, c: sp.industry ? sp.industry.category : "", d: sp.industry ? sp.industry.detail : "", h: sp.hours || null };
    }
    try {
      const res = await fetch(APP + "/api/ml-site-check", { method: "POST", headers: { "Content-Type": "application/json", "X-Integration-Token": process.env.DC_INTEGRATION_TOKEN || "" }, body: JSON.stringify({ results: [row] }) });
      if (!res.ok) { failed = true; console.log("保存できず", res.status); }
    } catch (e) { failed = true; console.log("保存できず", e.message); }
  }
  await wait(2000);
}
if (failed) process.exit(1);
