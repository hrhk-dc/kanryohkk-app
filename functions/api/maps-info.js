// Googleマップのリンクから店舗の情報を読み取る（Cloudflare Pages Functions：GET /api/maps-info?url=…）
// データは OpenStreetMap（座標の住所：Nominatim、店のタグ：Overpass）。Google は呼ばない。
//
// 短縮リンク（maps.app.goo.gl・goo.gl/maps）は、Googleのリダイレクトをたどって長いURLにしてから読む（lib/maps-url.js）。
//   長いURLは、通信せずそのまま読む。
import { overpassQuery, overpassFetch, shopsOfElements, hoursText } from "../../lib/osm.js";
import { expandMapsUrl, isMapsUrl } from "../../lib/maps-url.js";
import { parseMapsUrl, pickShop, industryOfLookup, mergeAddress } from "../../lib/maps-lookup.js";
import { geocodeOsm, reverseAddressOsm } from "../../lib/nominatim.js";
import { cachedSearch } from "../../lib/search-cache.js";

async function handle(req) {
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
  const hits = [];
  try {
    const given = new URL(req.url).searchParams.get("url") || "";
    if (!isMapsUrl(given)) {
      return new Response(JSON.stringify({ ok: false, error: "GoogleマップのURLではありません" }), { status: 400, headers });
    }
    // 短縮URL（maps.app.goo.gl など）は、リダイレクトをたどって長いURLにしてから読む。長いURLはそのまま
    let link = given;
    try {
      link = (await expandMapsUrl(given)).url;
    } catch (e) {
      return new Response(JSON.stringify({ ok: false, finalUrl: given, notes: [], error: e.message }), { status: 200, headers });
    }

    const info = parseMapsUrl(link);
    const notes = [];
    const cache = typeof caches !== "undefined" ? caches.default : null;
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const out = { name: info.name || "", lat: info.lat ?? null, lng: info.lng ?? null, prefecture: "", city: "", ward: "", town: "", area: "", address: "", category: "", categoryDetail: "", categoryGuess: false, categoryRaw: "", categorySource: "", phone: "", hours: "", website: "", insta: "" };

    // 1) 座標がないリンク（検索の形・?q=店名 など）は、店名から場所を探す（OpenStreetMap の Nominatim）。
    //    「店名 住所」の形のこともあるので、全体 → 最初の2語 の順に試す。見つかった場所は目安なので、その旨を知らせる
    let geocoded = false;
    if (out.lat == null && out.name) {
      const words = out.name.split(/\s+/).filter(Boolean);
      // リンクに住所が入っていれば、住所で探すのが一番確か（店名は OpenStreetMap に無いことが多い）
      const tries = [...new Set([info.addressHint || "", info.addressHint ? `${out.name} ${info.addressHint}` : "", out.name, words.length > 2 ? words.slice(0, 2).join(" ") : ""].filter(Boolean))].slice(0, 3);
      for (const q of tries) {
        try {
          if (geocoded === false && tries.indexOf(q) > 0) await pause(1100); // Nominatim は1秒に1回まで
          const g = await cachedSearch({ cache, key: `https://cache.local/nominatim-q/v1?q=${encodeURIComponent(q)}`, run: () => geocodeOsm(q) }, hits);
          if (g.data && Number.isFinite(g.data.lat)) { out.lat = g.data.lat; out.lng = g.data.lng; geocoded = true; break; }
        } catch { /* 次の試し方へ */ }
      }
      if (geocoded) notes.push("リンクに座標がなかったので、店名から場所を探しました（違うときは手で直してください）");
    }

    if (out.lat != null && out.lng != null) {
      try {
        if (geocoded) await pause(1100);
        const a = await cachedSearch({ cache, key: `https://cache.local/nominatim-addr/v1?k=${out.lat.toFixed(4)},${out.lng.toFixed(4)}`, run: () => reverseAddressOsm(out.lat, out.lng) }, hits);
        Object.assign(out, { prefecture: a.data.prefecture, city: a.data.city, ward: a.data.ward, town: a.data.town });
        // 住所は「県・市・区・町」をつなげる（Nominatim の表示名は、近くの別の店の名前が先頭に付くことがある）
        out.address = [a.data.prefecture, a.data.city, a.data.ward, a.data.town].filter(Boolean).join("") || a.data.display;
      } catch { notes.push("住所（県・市区）を取得できませんでした"); }

      // 2) 周り（150m）の店のデータから、店名が合う店を選ぶ。合う店が無ければ、別の店のデータは使わない
      let shop = null;
      try {
        const key = `https://cache.local/osm-near/v2?k=${out.lat.toFixed(4)},${out.lng.toFixed(4)}`;
        const near = await cachedSearch({ cache, key, run: async () => {
          const els = await overpassFetch(overpassQuery({ center: { lat: out.lat, lng: out.lng }, radius: 150 }));
          return { els: els.map((e) => ({ el: e, tags: e.tags || {} })) };
        } }, hits);
        const shops = shopsOfElements(near.data.els.map((x) => x.el));
        const s = pickShop(shops, out.name, out.lat, out.lng);
        if (s) {
          shop = s;
          const tags = near.data.els.find((x) => `osm:${x.el.type}/${x.el.id}` === s.id)?.tags || {};
          out.categoryRaw = [tags.cuisine, tags.shop, tags.amenity, tags.healthcare, tags.craft, tags.office].filter(Boolean).join(" ");
          out.phone = s.phone || "";
          out.website = s.website || "";
          out.insta = s.insta || "";
          if (s.hasHours) out.hours = hoursText(s.hours);
          if (s.address) out.address = mergeAddress(out.address, s.address);   // 番地だけの住所で、県・市を消さない
          // 検索の形のリンクは、店名に住所が混ざる（「店名 住所」）ので、見つかった店の名前を使う
          if (!out.name || info.nameFrom === "query") out.name = s.name;
        } else {
          notes.push("営業時間・電話番号は、OpenStreetMap にこの店のデータがありませんでした（手で入れてください）");
        }
      } catch { notes.push("店のデータ（OpenStreetMap）を取得できませんでした。時間をおいてもう一度お試しください"); }

      // 3) 業種：見つかった店のジャンル → なければ店名の言葉から
      const c = industryOfLookup(shop, out.name);
      out.category = c.category;
      out.categoryDetail = c.detail;
      out.categorySource = c.detail ? `${c.source}：${c.detail}` : c.source;
      out.categoryGuess = c.guess;
    } else {
      notes.push("リンクに場所（座標）がありませんでした");
      const c = industryOfLookup(null, out.name);
      out.category = c.category;
      out.categorySource = c.source;
      out.categoryGuess = c.guess;
    }

    if (!out.address && info.addressHint) out.address = info.addressHint;   // リンクに書かれていた住所
    out.area = [out.prefecture, out.city, out.ward].filter(Boolean).join("");
    if (!out.address && out.area) out.address = out.area + (out.town || "");
    const found = !!(out.name || out.area);
    if (hits.length) headers["X-Cache"] = hits.join(",");
    return new Response(JSON.stringify({ ok: found, ...out, finalUrl: link, notes, error: found ? "" : "このリンクから店舗の情報を読み取れませんでした" }), { status: 200, headers });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: "読み取り中にエラーが起きました：" + e.message }), { status: 200, headers });
  }
}

export const onRequestGet = ({ request }) => handle(request);
