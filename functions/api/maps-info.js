// Googleマップのリンクから店舗の情報を読み取る（Cloudflare Pages Functions：GET /api/maps-info?url=…）
// データは OpenStreetMap（座標の住所：Nominatim、店のタグ：Overpass）。Google は呼ばない。
//
// 短縮リンク（maps.app.goo.gl・goo.gl/maps）は、Googleのリダイレクトをたどって長いURLにしてから読む（lib/maps-url.js）。
//   長いURLは、通信せずそのまま読む。
//
// ?quick=1：すぐ返す版。短縮リンクを長くして、リンクに書かれた店名・住所・座標を読む。リンクに住所が無いときだけ
//   座標から住所を1回引く（2.5秒まで）。店のデータ（Overpass）は見ない。
//   画面はまずこれで店名・住所を入れ、営業時間・電話などは通常版（?quick なし）で後から空欄に足す。
// 通常版も、外のサービス（Nominatim・Overpass）が遅いときに待ちすぎないよう、1回ごとに時間の上限を付けている。
import { overpassQuery, overpassFetch, shopsOfElements, hoursText, OVERPASS_MIRRORS } from "../../lib/osm.js";
import { expandMapsUrl, isMapsUrl } from "../../lib/maps-url.js";
import { quickInfo, parseMapsUrl, pickShop, industryOfLookup, splitNameAndAddress, splitAddress, composeAddress, resolveName } from "../../lib/maps-lookup.js";
import { geocodeOsm, reverseAddressOsm } from "../../lib/nominatim.js";
import { cachedSearch } from "../../lib/search-cache.js";
import { osmLevel, levelRank, sameMuni } from "../../lib/jp-geocode.js";
import { geocodeJpAddress as gsiGeocode } from "../../public/jp-geocode.js";
import { lookupGooglePlace, placeRef } from "../../lib/google-place.js";
import { hoursFromWebsite } from "../../lib/shop-hours.js";
import { withInfoLines, findNamedPlace, infoOfPlace, nominatimNamedPlace, hoursOfTags } from "../../lib/hours-finder.js";
import { withAddrLines, nearestAddress, detailAddress, gsiReverseTown, hasNumber } from "../../lib/house-number.js";

// 外のサービスを呼ぶときの時間の上限（ミリ秒）。超えたら、その手順はあきらめて次へ進む
const NOMINATIM_MS = 3000;
const OVERPASS_MS = 4000;
const EXPAND_MS = 4000;
const QUICK_REV_MS = 2500;
const GSI_MS = 2500;
const GOOGLE_MS = 4000;
const SITE_MS = 2500; // お店のサイトを開いて営業時間を読むとき
// 通常版全体の時間予算。これを使い切りそうなら、あとから足す手順（店名での再検索・サイトの読み取り・町名の補完）は省いて、いま分かっていることを返す
const BUDGET_MS = 7000;
const timedFetch = (ms) => (url, opts = {}) => fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });

async function handle(req) {
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
  const hits = [];
  const t0 = Date.now();
  const budgetLeft = () => BUDGET_MS - (Date.now() - t0);
  try {
    const given = new URL(req.url).searchParams.get("url") || "";
    if (!isMapsUrl(given)) {
      return new Response(JSON.stringify({ ok: false, error: "GoogleマップのURLではありません" }), { status: 400, headers });
    }
    // 短縮URL（maps.app.goo.gl など）は、リダイレクトをたどって長いURLにしてから読む。長いURLはそのまま
    let link = given;
    try {
      link = (await expandMapsUrl(given, timedFetch(EXPAND_MS))).url;
    } catch (e) {
      return new Response(JSON.stringify({ ok: false, finalUrl: given, notes: [], error: e.message }), { status: 200, headers });
    }

    const info = parseMapsUrl(link);
    if (new URL(req.url).searchParams.get("quick")) {
      const q = quickInfo(info);
      // リンクに住所が無く座標だけのとき（店のページのリンクはふつうこの形）は、座標から住所を1回だけ引く（2.5秒まで。
      // 通常版と同じ保存の鍵なので、後から来る通常版はこの結果を使い回す）。間に合わなければ住所は通常版にまかせる
      if (!q.address && q.lat != null && q.lng != null) {
        try {
          const c = typeof caches !== "undefined" ? caches.default : null;
          const a = await cachedSearch({ cache: c, key: `https://cache.local/nominatim-addr/v3?k=${q.lat.toFixed(5)},${q.lng.toFixed(5)}`, run: () => reverseAddressOsm(q.lat, q.lng, timedFetch(QUICK_REV_MS)) });
          const ad = composeAddress({ rev: a.data, tags: null, text: "" });
          Object.assign(q, { prefecture: a.data.prefecture || "", city: a.data.city || "", ward: a.data.ward || "", address: ad.address, addressSource: ad.source, addressGuess: ad.guess });
          q.area = [q.prefecture, q.city, q.ward].filter(Boolean).join("");
        } catch { /* 住所は通常版で */ }
      }
      const found = !!(q.name || q.address || q.lat != null);
      return new Response(JSON.stringify({ ok: found, quick: true, ...q, finalUrl: link, notes: [], error: found ? "" : "このリンクから店舗の情報を読み取れませんでした" }), { status: 200, headers });
    }
    const notes = [];
    // 0) リンクの展開先（Googleマップの店ページ）に書かれた店の情報を読む（店名・住所・座標・カテゴリ・営業時間。Google の API は使わない）。
    //    店のID（ftid）が同じ場所だけを使う。読めたら、座標の逆引きや周りの店のデータ（OpenStreetMap）は使わず、この結果で返す
    //    （建物名を店名にしたり、建物名から地域を取り違えたりしない）。読めない時だけ、下の従来の読み取りに進む
    // 読めた結果は店のID（ftid）ごとに2週間覚える（同じ店の「読み取り直す」は同じ結果になり、Googleにも聞き直さない）。
    // Googleが一時的に断った（429）ときは、1.2秒おいて1回だけやり直す
    const ref0 = placeRef(link);
    const gcache = typeof caches !== "undefined" && ref0 && ref0.ftid ? caches.default : null;
    const gkey = ref0 && ref0.ftid ? new Request(`https://cache.local/google-place/v1?f=${encodeURIComponent(ref0.ftid)}`) : null;
    let gp = null;
    try { const hit = gcache && await gcache.match(gkey); if (hit) gp = { place: await hit.json() }; } catch { /* 覚えていなければ聞く */ }
    if (!gp) {
      gp = await lookupGooglePlace(link, timedFetch(GOOGLE_MS)).catch(() => null);
      if (gp && /429/.test(gp.error || "")) { await new Promise((r) => setTimeout(r, 1200)); gp = await lookupGooglePlace(link, timedFetch(GOOGLE_MS)).catch(() => gp); }
      if (gp && gp.place && gcache) { try { await gcache.put(gkey, new Response(JSON.stringify(gp.place), { headers: { "Cache-Control": "public, max-age=1209600" } })); } catch { /* 覚えられなくても動く */ } }
    }
    if (gp && gp.place) {
      const pl = gp.place, where = splitAddress(pl.address);
      const ind = pl.industry;
      const out0 = {
        name: pl.name, lat: pl.lat, lng: pl.lng, ...where, town: "", area: [where.prefecture, where.city, where.ward].filter(Boolean).join(""),
        address: pl.address, nameGuess: false, nameSource: "Googleマップの店ページから" + (pl.alt ? `（${pl.alt}）` : ""),
        addressGuess: false, addressSource: "Googleマップの店ページから",
        category: ind ? ind.category : "その他", categoryDetail: ind ? ind.detail : "", categoryGuess: !ind || ind.category === "その他", categoryRaw: pl.categories.join(" "),
        categorySource: ind ? `Googleマップのカテゴリ：${ind.detail}` : "Googleマップにカテゴリがありませんでした",
        phone: pl.phone, hours: pl.hoursText, hoursSource: pl.hoursText ? "Googleマップの店ページから" : "", website: "", insta: ""
      };
      const nts = [];
      if (!pl.hoursText) nts.push("営業時間は見つかりませんでした（分かれば手で入れてください）");
      return new Response(JSON.stringify({ ok: true, ...out0, finalUrl: link, notes: nts, source: "google", error: "" }), { status: 200, headers });
    }
    const cache = typeof caches !== "undefined" ? caches.default : null;
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    // リンクの店名は、住所が混ざっていることがある（検索の形「店名 住所」・「店名, 住所」）。店名と住所に分けて使う
    const parts = splitNameAndAddress(info.name);
    if (info.addressHint && !parts.address) parts.address = info.addressHint; // 検索の形のリンクで、parseMapsUrl が分けておいた住所
    const out = { name: parts.name, lat: info.lat ?? null, lng: info.lng ?? null, prefecture: "", city: "", ward: "", town: "", area: "", address: "", nameGuess: false, nameSource: "", addressGuess: false, addressSource: "", category: "", categoryDetail: "", categoryGuess: false, categoryRaw: "", categorySource: "", phone: "", hours: "", hoursSource: "", website: "", insta: "" };

    // ?pos=1：地図の表示の中心（@ など）は店の場所ではないので使わず、住所・店名から探す（店そのものの座標 !3d!4d / q=緯度,経度 だけを信用）
    const viewOnly = new URL(req.url).searchParams.get("pos") && info.lat != null && !info.exactLl ? { lat: info.lat, lng: info.lng } : null;
    if (viewOnly) { out.lat = null; out.lng = null; }
    // 1) 座標がないリンクは、店名・住所から場所を探す（OpenStreetMap の Nominatim）。
    //    探す順（3回まで）：「店名 住所」→ 住所だけ（店は座標の近くから、店名で探す。店名は OpenStreetMap に無いことが多いので、住所が一番確か）
    //    → 番地を除いた住所（町名まで。番地までは見つからないことが多い）→ 店名だけ → 最初の2語。見つけた場所は目安なので、その旨を知らせる
    let geocoded = false;
    let geoLevel = ""; // 店名・住所から探したときの細かさ（addr / town / city）
    // 1-a) リンクに住所が書いてあれば、まず国土地理院の住所検索で番地・町名まで探す。
    //      Nominatim は日本の住所をつなげて書くと見つけにくく、市の真ん中になりがちなため
    if (out.lat == null && parts.address) {
      try {
        const g = await cachedSearch({ cache, key: `https://cache.local/jp-addr/v1?q=${encodeURIComponent(parts.address)}`, run: async () => {
          const h = await gsiGeocode(parts.address, { fetchImpl: timedFetch(GSI_MS), gsiHeaders: { "User-Agent": "dc-report/1.0 (kanryohkk-app)" } }); // 国土地理院だけ（Nominatim はこのあと）
          if (!h) throw new Error("not found"); // 見つからなかったことは覚えない
          return h;
        } }, hits);
        if (g.data && levelRank(g.data.level) >= 2) {
          out.lat = g.data.lat; out.lng = g.data.lng; geocoded = true; geoLevel = g.data.level;
          notes.push("リンクに座標がなかったので、リンクの住所から場所を探しました（違うときは手で直してください）");
        }
      } catch { /* 次の探し方へ */ }
    }
    if (out.lat == null && (parts.name || parts.address)) {
      const words = parts.name.split(/\s+/).filter(Boolean);
      const addrArea = parts.address.replace(/[0-9０-９].*$/, ""); // 最初の数字から後ろ（番地）を除く
      const tries = [...new Set([[parts.name, parts.address].filter(Boolean).join(" "), parts.address, addrArea.length >= 4 ? addrArea : "", parts.name, words.length > 2 ? words.slice(0, 2).join(" ") : ""].filter(Boolean))].slice(0, 3);
      for (const q of tries) {
        try {
          if (!geocoded && tries.indexOf(q) > 0) await pause(1100); // Nominatim は1秒に1回まで
          const g = await cachedSearch({ cache, key: `https://cache.local/nominatim-q/v1?q=${encodeURIComponent(q)}`, run: () => geocodeOsm(q, timedFetch(NOMINATIM_MS)) }, hits);
          // 店名だけで探すと、同じ名前の別の街の店に当たる（戸田市の店が板橋区に立つ）。リンクの住所の市区町村と食い違う結果は採用しない
          if (g.data && Number.isFinite(g.data.lat) && sameMuni(g.data.label, parts.address)) {
            out.lat = g.data.lat; out.lng = g.data.lng; geocoded = true;
            geoLevel = osmLevel(g.data.kind);
            if (q === addrArea && geoLevel === "addr") geoLevel = "town";
            break;
          }
        } catch { /* 次の試し方へ */ }
      }
      if (geocoded) notes.push("リンクに座標がなかったので、店名・住所から場所を探しました（違うときは手で直してください）");
    }

    // 住所・店名から探しても見つからなければ、地図の表示の中心（店の近く）で代用する（おおよその位置）
    if (viewOnly && out.lat == null) { out.lat = viewOnly.lat; out.lng = viewOnly.lng; geocoded = true; geoLevel = "view"; }
    // ?pos=1：位置（座標）だけを返す（予定の地図でピンを立てるため。住所・店のデータは調べない）
    if (new URL(req.url).searchParams.get("pos")) {
      const ok = out.lat != null && out.lng != null;
      if (hits.length) headers["X-Cache"] = hits.join(",");
      // addr：リンクに書かれていた住所（地図の側で、端末から国土地理院に聞き直すため）
      return new Response(JSON.stringify({ ok, lat: out.lat, lng: out.lng, approx: geocoded, level: geocoded ? geoLevel : "addr", addr: parts.address || "", error: ok ? "" : "このリンクから場所を読み取れませんでした" }), { status: 200, headers });
    }

    let rev = null;
    let shop = null;
    let shopTags = null;
    let nearEls = [];
    if (out.lat != null && out.lng != null) {
      // 2)と3)は、たがいに待つ必要がないので同時に進める（逆引きと周りの店の検索）
      const revStep = async () => {
      // 2) 座標 → 都道府県・市・区・町・番地（Nominatim）。近くの店の名前や表示名は使わない
      try {
        if (geocoded) await pause(1100);
        const a = await cachedSearch({ cache, key: `https://cache.local/nominatim-addr/v3?k=${out.lat.toFixed(5)},${out.lng.toFixed(5)}`, run: () => reverseAddressOsm(out.lat, out.lng, timedFetch(NOMINATIM_MS)) }, hits);
        rev = a.data;
        Object.assign(out, { prefecture: rev.prefecture, city: rev.city, ward: rev.ward, town: rev.town });
      } catch { notes.push("住所（県・市区）を取得できませんでした"); }
      };
      const shopStep = async () => {
      // 3) 周り（150m。目安の座標のときは400m）の店のデータから、店名が合う店を選ぶ。合う店が無ければ、別の店のデータは使わない
      //    （リンクに店名が無いときだけ、25m以内の店を使う。名前は推定として入れる）
      try {
        // 座標がリンクにあるときは150m。店名・住所から探した目安の座標のときは400m（店の照合は店名が合うものだけなので、広げても別の店は使わない）
        const radius = geocoded ? 400 : 150;
        const key = `https://cache.local/osm-near/v5?k=${out.lat.toFixed(5)},${out.lng.toFixed(5)}&r=${radius}`;
        const near = await cachedSearch({ cache, key, run: async () => {
          // 待ちすぎないよう、ミラーは2つまで・1つ5秒まで
          // 同じ問い合わせで、座標のすぐ近く（30m）の番地の付いた建物・点も取る（住所を番地まで補うため）
          const els = await overpassFetch(withInfoLines(withAddrLines(overpassQuery({ center: { lat: out.lat, lng: out.lng }, radius }), out.lat, out.lng), out.lat, out.lng, radius), timedFetch(OVERPASS_MS), OVERPASS_MIRRORS.slice(0, 2));
          return { els: els.map((e) => ({ el: e, tags: e.tags || {} })) };
        } }, hits);
        nearEls = near.data.els.map((x) => x.el);
        const shops = shopsOfElements(nearEls);
        // リンクに店名が無く、座標も店名・住所から探した目安のときは、近い店を「この店」とはしない（別の店の名前・業種を流用しない）
        const s = !parts.name && geocoded ? null : pickShop(shops, parts.name, out.lat, out.lng);
        if (s) {
          shop = s;
          shopTags = near.data.els.find((x) => `osm:${x.el.type}/${x.el.id}` === s.id)?.tags || {};
          out.categoryRaw = [shopTags.cuisine, shopTags.shop, shopTags.amenity, shopTags.healthcare, shopTags.craft, shopTags.office].filter(Boolean).join(" ");
          out.phone = s.phone || "";
          out.website = s.website || "";
          out.insta = s.insta || "";
          if (s.hasHours) { out.hours = hoursOfTags(shopTags) || hoursText(s.hours); out.hoursSource = "OpenStreetMap"; }
        } else {
          notes.push("電話番号は、OpenStreetMap にこの店のデータがありませんでした（手で入れてください）");
        }
      } catch { notes.push("店のデータ（OpenStreetMap）を取得できませんでした。時間をおいてもう一度お試しください"); }
      };
      await Promise.all([revStep(), shopStep()]);
    } else {
      notes.push("リンクに場所（座標）がありませんでした");
    }

    // 3a) 店の一覧に無い種類の店でも、店名が合う場所に営業時間・サイトがあれば使う（地図データ。無料）
    if (!out.hours && parts.name && out.lat != null) {   // ここから先の「あとから足す」手順は、時間予算が残っているときだけ
      const inf = infoOfPlace(findNamedPlace(nearEls, parts.name, out.lat, out.lng, geocoded ? 600 : 300));
      if (inf.hours) { out.hours = inf.hours; out.hoursSource = "OpenStreetMap"; }
      if (!out.website && inf.website) out.website = inf.website;
      if (!out.phone && inf.phone) out.phone = inf.phone;
      // まだ無ければ、店名を座標の近くに限って Nominatim で探す（1秒に1回までなので、前の問い合わせから間を空ける）
      if (!out.hours && budgetLeft() > 3800) {
        try {
          const n = await cachedSearch({ cache, key: `https://cache.local/nominatim-name/v1?k=${out.lat.toFixed(4)},${out.lng.toFixed(4)}&q=${encodeURIComponent(parts.name)}`, run: async () => { await pause(1100); return nominatimNamedPlace(parts.name, out.lat, out.lng, timedFetch(NOMINATIM_MS)); } }, hits);
          if (n.data?.hours) { out.hours = n.data.hours; out.hoursSource = "OpenStreetMap"; }
          if (!out.website && n.data?.website) out.website = n.data.website;
          if (!out.phone && n.data?.phone) out.phone = n.data.phone;
        } catch { /* 見つからなければ次へ */ }
      }
    }

    // 3b) 営業時間が無く、お店のサイトが分かっているときは、そのサイトを1回だけ開いて営業時間を読む（無料。4秒まで）
    if (!out.hours && out.website && budgetLeft() > 3000) {
      try {
        const h = await cachedSearch({ cache, key: `https://cache.local/shop-hours/v1?u=${encodeURIComponent(out.website)}`, run: () => hoursFromWebsite(out.website, timedFetch(SITE_MS)) }, hits);
        if (h.data && h.data.hours) { out.hours = h.data.hours; out.hoursSource = h.data.source; }
      } catch { /* 読めなければ空のまま */ }
    }
    if (!out.hours) notes.push(gp && /429/.test(gp.error || "") ? "Googleマップの店ページが一時的に読めませんでした。少し待って「読み取り直す」を押すと、営業時間・業種が入ります" : "営業時間は見つかりませんでした（分かれば手で入れてください）");

    // 4) 店名：リンクの店名（住所を除く）。検索の形は見つけた店の名前。リンクに店名が無いときだけ、25m以内の店から（推定）
    const nm = resolveName({ urlName: info.name, nameFrom: info.nameFrom, shop });
    out.name = nm.name;
    out.nameSource = nm.source;
    out.nameGuess = nm.guess;

    // 5) 住所：見つけた店の住所の印 → リンクに書かれていた住所 → 座標から引いた住所（取れる範囲で、番地まで）
    const ad = composeAddress({ rev, tags: shopTags, text: parts.address || nm.addressText });
    out.address = ad.address;
    out.addressSource = ad.source;
    out.addressGuess = ad.guess;
    // 5b) 住所が町名・丁目までで番地が無いとき（リンクに住所が書かれていない店のページなど）：
    //     座標のすぐ近く（30m以内）の建物の番地で「◯丁目◯番◯号」まで補う。町名は OSM → Nominatim → 国土地理院の順
    //     リンクに住所が書かれていても番地が無い（町名・丁目まで）ときも同じく補う。ただし、補った住所がリンクの住所（県を除く）を含むときだけ使う
    //     （町が食い違う番地は使わない）。座標が店名・住所から探した目安（番地までではない）のときは、近くの番地は当てにならないので補わない
    const givenAddr = String(parts.address || nm.addressText || "").replace(/^〒?\s*\d{3}-?\d{4}\s*/, "").replace(/^(東京都|北海道|京都府|大阪府|[^都道府県\d]{2,3}県)/, "").replace(/\s+/g, "");
    if (!hasNumber(out.address) && out.lat != null && rev && (!givenAddr || !geocoded || geoLevel === "addr")) {
      const near = nearestAddress(nearEls, out.lat, out.lng);
      let gsiTown = "";
      if (!rev.town && budgetLeft() > 3200) { try { gsiTown = await gsiReverseTown(out.lat, out.lng, timedFetch(GSI_MS)); } catch { /* 町名なし */ } }
      const d = detailAddress({ rev, near, gsiTown });
      if (d && (!givenAddr || d.address.includes(givenAddr))) {
        out.address = d.address;
        out.addressSource = `近くの建物の番地から（${d.dist}m・目安）`;
        out.addressGuess = true;
      } else if (!givenAddr && gsiTown && (rev.prefecture || rev.city)) {
        // 番地は取れなかったが、町丁目は国土地理院で分かった
        out.address = [rev.prefecture, rev.city, rev.ward, gsiTown].filter(Boolean).join("");
        out.addressSource = "座標から引いた住所（町丁目は国土地理院）";
        out.addressGuess = true;
      }
    }
    if (!out.prefecture && ad.address) Object.assign(out, splitAddress(ad.address), { town: out.town });

    // 6) 業種：見つかった店のジャンル → チェーン名 → 店名の言葉 → その他（店名は、住所を除いたものを使う）
    const c = industryOfLookup(shop, out.name || parts.name);
    out.category = c.category;
    out.categoryDetail = c.detail;
    out.categorySource = c.detail ? `${c.source}：${c.detail}` : c.source;
    out.categoryGuess = c.guess;

    out.area = [out.prefecture, out.city, out.ward].filter(Boolean).join("");
    const found = !!(out.name || out.area);
    if (hits.length) headers["X-Cache"] = hits.join(",");
    // 確認用：?debug=1 を付けると、展開後のURLと、URLの解析結果（店名・住所の切り分け）を返す
    const debug = new URL(req.url).searchParams.get("debug") ? { given, finalUrl: link, parsed: info, parts } : undefined;
    return new Response(JSON.stringify({ ok: found, ...out, finalUrl: link, notes, debug, error: found ? "" : "このリンクから店舗の情報を読み取れませんでした" }), { status: 200, headers });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: "読み取り中にエラーが起きました：" + e.message }), { status: 200, headers });
  }
}

export const onRequestGet = ({ request }) => handle(request);
