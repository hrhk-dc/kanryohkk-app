// 業種ごとの実在のチェーン名（表記のゆれ込み）が、候補から必ず外れるか。サーバー側（publishable）と画面側（VLA_IS_CHAIN）の両方で
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import vm from "node:vm";
import { publishable } from "./osm-search.js";
import { websiteOf } from "./osm.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// 業種ごとの店の名前（支店名つき・表記のゆれ・英字・全角半角を含む）。どれも必ず外れる
const CHAIN_SAMPLES = {
  "飲食店": ["すき家 新宿店", "吉野家 池袋東口店", "マクドナルド 渋谷店", "マクド 上野店", "スターバックスコーヒー 新宿店", "ＣｏＣｏ壱番屋 上野店", "ココイチ 赤羽店",
    "サイゼリヤ 川崎店", "ガスト 目黒店", "餃子の王将 八王子店", "スシロー 大宮店", "くら寿司 池袋店", "丸亀製麺 横浜店", "モスバーガー 渋谷店", "ドトールコーヒーショップ 東京駅店",
    "コメダ珈琲店 名古屋栄店", "ケンタッキーフライドチキン 新宿店", "KFC 六本木店", "ミスタードーナツ 池袋店", "ローソン 渋谷道玄坂店", "セブン-イレブン 上野店", "セブンイレブン 渋谷店",
    "ファミリーマート 新橋店", "吉野家 大宮店", "一蘭 渋谷店", "天下一品 八王子店", "ワタミ 高田馬場店", "和民 池袋店", "はま寿司 所沢店", "やよい軒 上野店",
    "スエヒロ館 池袋店", "焼肉スエヒロ館 本店", "スエヒロ館 新宿店", "レストランスエヒロ館 横浜店", "あみやき亭 新宿店", "感動の肉と米 渋谷店", "かるび家 池袋店", "美濃路 大宮店", "ほるたん屋 船橋店", "感激どんどん 錦糸町店"],
  "美容室・ネイル・エステ": ["ミュゼプラチナム 新宿店", "ミュゼ 池袋店", "キレイモ 池袋店", "TBC 銀座店", "エルセーヌ 赤羽店", "銀座カラー 横浜店", "ネイルクイック 仙台店", "脱毛ラボ 梅田店", "ラ・パルレ 大宮店"],
  "理容室": ["QBハウス 渋谷店", "QB HOUSE 新宿店", "ＱＢハウス 池袋店"],
  "整体・リラク": ["てもみん 錦糸町店", "もみの木 船橋店"],
  "アパレル": ["ユニクロ 新宿店", "UNIQLO 渋谷店", "ジーユー 池袋店", "しまむら 高崎店", "ファッションセンターしまむら 上尾店", "紳士服のアオキ", "紳士服のアオキ 新宿店",
    "紳士服のAOKI 池袋店", "ＡＯＫＩ 渋谷店", "はるやま 池袋店", "洋服の青山 渋谷店", "ORIHICA 二子玉川店", "コナカ 大宮店", "スーツスクエア 上野店", "スーツセレクト 横浜店",
    "ハニーズ 鹿児島店", "ライトオン 町田店", "アベイル 千葉店", "ジーンズメイト 府中店", "ワークマン 町田店", "西松屋 八王子店", "ユナイテッドアローズ 表参道店"],
  "教室・スクール": ["明光義塾 大宮教室", "個別教室のトライ 吉祥寺教室", "東京個別指導学院 池袋校", "ＩＴＴＯ個別指導塾 高田馬場校", "学研教室 船橋校", "公文式 中野教室", "KUMON 中野教室",
    "早稲田塾 高田馬場校", "ヒューマンアカデミー 池袋校", "河合塾 名古屋校", "東進ハイスクール 町田校", "ユーキャン", "ベルリッツ 銀座校", "ECCジュニア 浦和校"],
  "不動産": ["アパマンショップ 大宮店", "ピタットハウス 千葉店", "三井のリハウス 池袋店", "住友不動産販売 新宿店", "東急リバブル 渋谷店", "ハウスドゥ 高崎店", "センチュリー21 船橋店",
    "エイブル 市川店", "オープンハウス 川口店"],
  "住宅・建築": ["タマホーム 宇都宮店", "一条工務店 東京店", "積水ハウス 大宮支店", "大和ハウス工業 千葉支店", "ダイワハウス 横浜店", "セキスイハイム 所沢店", "住友林業 大宮店", "ミサワホーム 川越店", "ヘーベルハウス 池袋店"],
  "清掃・クリーニング": ["ダスキン 川崎店", "おそうじ本舗 池袋店", "ポニークリーニング 渋谷店", "ホワイト急便 町田店"],
  "日用品・その他": ["ダイソー 池袋店", "ニトリ 大宮店", "ドン・キホーテ 渋谷店", "ヤマダ電機 池袋店", "ビックカメラ 新宿店", "ツルハドラッグ 上野店", "マツモトキヨシ 新宿店", "ウエルシア 池袋店",
    "スギ薬局 赤羽店", "ブックオフ 府中店", "ハードオフ 高崎店", "セカンドストリート 船橋店", "オートバックス 新宿店", "カーブス 池袋店", "ティップネス 上野店", "ゴールドジム 新宿店", "ライザップ 渋谷店"],
};

// チェーンではない店（似た名前・独立店）は、残る
const KEEP = ["ラーメン大将", "ひとりの寿司店", "アオキ電器", "鮨 ひら井", "ちぇっくしーと", "青山ベーカリー", "ルーシーのカフェ"];

test("チェーン：業種ごとの実在の店名（表記のゆれ・英字・全角半角・支店名つき）は、サーバー側でも画面側でも必ず外れる", async () => {
  const win = {};
  vm.runInNewContext(readFileSync(path.join(root, "public/maplist/chain-list.js"), "utf8"), { window: win });
  const all = Object.entries(CHAIN_SAMPLES).flatMap(([ind, names]) => names.map((n) => ({ ind, n })));
  // サーバー側：候補を入れて、残るものを見る（サイトもブランドも無い、ただの店の形）
  const shops = all.map((x, i) => ({ id: "c" + i, name: x.n, website: "", brand: "", industry: x.ind }));
  const kept = new Set(publishable(shops).map((s) => s.id));
  const leaked = all.filter((x, i) => kept.has("c" + i)).map((x) => `${x.ind}:${x.n}`);
  assert.deepEqual(leaked, [], "チェーンが残った（サーバー側）");
  // 画面側
  const leakedClient = all.filter((x) => !win.VLA_IS_CHAIN(x.n)).map((x) => `${x.ind}:${x.n}`);
  assert.deepEqual(leakedClient, [], "チェーンが残った（画面側）");
});

test("チェーンではない店は、残る（サーバー側・画面側とも）", async () => {
  const win = {};
  vm.runInNewContext(readFileSync(path.join(root, "public/maplist/chain-list.js"), "utf8"), { window: win });
  const shops = KEEP.map((n, i) => ({ id: "k" + i, name: n, website: "", brand: "", industry: "その他" }));
  assert.deepEqual(publishable(shops).map((s) => s.name), KEEP);
  for (const n of KEEP) assert.equal(win.VLA_IS_CHAIN(n), false, n);
});

test("サイト：表記のゆれ（website・contact:website・url・homepage・言語つき・番号つき）は、どれも「サイトあり」", () => {
  const keys = ["website", "contact:website", "url", "contact:url", "homepage", "contact:homepage", "web", "website:ja", "website:en", "url:ja", "contact:website:ja", "website_2", "contact:homepage:ja"];
  for (const k of keys) assert.equal(websiteOf({ [k]: "https://shop.example" }), "https://shop.example", k);
  // サイトではない印は拾わない
  assert.equal(websiteOf({ "source:url": "https://data.example" }), "");
  assert.equal(websiteOf({ "wikipedia": "ja:店" }), "");
});
