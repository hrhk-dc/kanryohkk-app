// DC 完了報告：ホーム画面アプリ用のサービスワーカー
// 画面のファイルは「ネット優先・つながらない時だけ保存版」を使う（更新がすぐ反映されるように）
// 報告データ（Firebase）は保存しない
const CACHE = "dc-report-v253";
// 完了報告とマップリストは、このサービスワーカー1つで扱う（マップリストの sw.js は使わない）
const SHELL = [
  "/", "/index.html", "/style.css", "/app.js", "/industry.js", "/firebase-config.js", "/visit-map.js", "/visit-route.js", "/jp-geocode.js", "/store-info.js", "/pos-pick.js",
  "/maplist/app.js", "/maplist/draw-map.js","/maplist/data.js", "/maplist/style.css",
  "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/icon.svg", "/icons/apple-touch-icon.png",
  "/icons/maplist-icon.png"
];
// 現場で電波が悪くても開けるように、契約書・ヒアリングシートも事前に保存する（1つ失敗しても、ほかの保存や更新は止めない）
const EXTRA = [
  "/contract/", "/contract/app.js", "/contract/contract.js", "/contract/firebase.js", "/contract/firebase-config.js",
  "/contract/pad.js", "/contract/style.css", "/contract/contract.css", "/contract/icon.svg", "/hearing/"
];
const NET_WAIT_MS = 4000; // ネットが遅い時、保存版があれば4秒で保存版を出す（読み込みで止まらないように）

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then(async (c) => {
    await c.addAll(SHELL);
    await Promise.allSettled(EXTRA.map((u) => c.add(u)));
  }).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Firebaseなど外部への通信は触らない
  // API（マップ読み取りなど）・ログイン用ページは触らない・保存しない。ただし資料のPDF（/api/drive-pdf）だけは、オフラインでも開けるよう保存する
  if ((url.pathname.startsWith("/api/") && url.pathname !== "/api/drive-pdf") || url.pathname.startsWith("/__/")) return;

  const net = fetch(req).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  });
  e.respondWith(
    caches.match(req).then((hit) => {
      // 保存版がある時だけ、ネットの待ち時間に上限を付ける（保存版が無ければ、ネットを待つ）
      const wait = hit ? Promise.race([net, new Promise((r) => setTimeout(() => r(hit), NET_WAIT_MS))]) : net;
      return wait.catch(() => hit || caches.match("/index.html"));
    })
  );
});
