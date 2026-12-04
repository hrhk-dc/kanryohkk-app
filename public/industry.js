// 業種の選別（アプリとサーバーの両方で使う）
// 8分類：飲食店／美容・理容／整体・整骨院／アパレル／住まい・建築／教室・スクール／小売・販売店／その他。
// 「その他」は、どの分類にも近づけられない時だけ。情報がなければ空欄。
// 以前の分類（美容院・不動産・建築・土木）で保存された値は、classifyIndustry に通すと新しい分類に直る。
export const INDUSTRIES = ["飲食店", "美容・理容", "整体・整骨院", "アパレル", "住まい・建築", "教室・スクール", "小売・販売店", "その他"];

// 上から順に当てはめる（先に合ったものが採用される）。Googleの業種名・OpenStreetMap のタグ・店名の言葉のどれにも使う
const RULES = [
  ["整体・整骨院", /physiotherap|chiropract|massage|acupunct|osteopath|整体|整骨|接骨|鍼灸|はり灸|カイロ|マッサージ|治療院|リラクゼーション|ほぐし|リフレ|もみほぐ|足つぼ|療術|ボディケア|矯正院/i],
  ["美容・理容", /hair[_ ]salon|hair[_ ]care|hairdresser|beauty[_ ]salon|beauty|barber|nail[_ ]salon|nail|spa\b|eyelash|cosmetic|tanning|美容|ヘア|理容|理髪|床屋|ネイル|エステ|まつげ|まつ毛|アイラッシュ|マツエク|サロン|脱毛|ブライダルエステ|ヘッドスパ|カット専門|バーバー|眉/i],
  ["教室・スクール", /school|tutoring|language_school|music_school|dancing_school|driving_school|kindergarten|training|yoga|pilates|fitness|gym\b|swimming|martial|教室|スクール|学習塾|進学塾|個別指導|塾|学院|予備校|英会話|語学|習い事|ピアノ|音楽教室|バレエ|ダンス|書道|習字|そろばん|珠算|プログラミング|幼児教室|保育|学童|ヨガ|ピラティス|スイミング|フィットネス|スポーツクラブ|ジム|空手|柔道|剣道|合気道|ゴルフ練習|ゴルフスクール|料理教室|料理スクール|カルチャー|アカデミー|academy|ドライビング|自動車学校/i],
  ["住まい・建築", /real_estate|estate_agent|property|contractor|electrician|plumber|painter|roofing|roofer|home_builder|builder|carpenter|hvac|construction|architect|furniture|interior|不動産|賃貸|住宅|マンション|分譲|宅建|アパート|売買・買取|ハウジング|ハウス|建築|建設|土木|工務店|リフォーム|工事|設計事務所|塗装|解体|電気工事|設備|内装|外構|造園|左官|大工|ハウスメーカー|板金|防水|屋根|インテリア|家具|不動産仲介|管工|配管|水道|空調|エクステリア|住まい|すまい|住建|施工/i],
  ["アパレル", /clothing|clothes|shoe_store|shoes|apparel|boutique|jewelry_store|jewelry|bag|fashion|tailor|アパレル|洋服|衣料|衣類|ブティック|古着|ファッション|靴|シューズ|服飾|呉服|着物|セレクトショップ|婦人服|紳士服|子供服|バッグ|鞄|ジュエリー|宝飾|アクセサリー|洋品|仕立|洋裁|テーラー|メンズ|レディース/i],
  ["小売・販売店", /store\b|florist|flower|bookstore|book_shop|stationery|gift|souvenir|liquor|alcohol|convenience|supermarket|grocery|greengrocer|butcher|market\b|department|variety|hardware|doityourself|home_goods|electronics|appliance|bicycle|toys|optician|eyewear|雑貨|文具|文房具|書店|本屋|古書|ブックス|酒屋|酒店|酒販|リカー|花屋|花店|生花|フラワー|園芸|ペットショップ|ペット用品|家電|電器|日用品|小売|販売店|百貨店|スーパー|コンビニ|商店|青果|八百屋|精肉|鮮魚|米穀|食料品|食品|玩具|おもちゃ|自転車|サイクル|メガネ|眼鏡|ホームセンター|ドラッグ|薬局|ストア|マーケット|ギフト|リサイクル/i],
  ["飲食店", /restaurant|cafe|coffee|bakery|\bbar\b|meal_|food|ramen|sushi|izakaya|pub\b|diner|ice_cream|dessert|fast_food|biergarten|patisserie|confectionery|レストラン|飲食|カフェ|喫茶|居酒屋|ラーメン|らーめん|食堂|寿司|鮨|焼肉|焼鳥|焼き鳥|そば|うどん|蕎麦|ベーカリー|パン屋|酒場|料理|弁当|ケーキ|スイーツ|洋菓子|和菓子|洋食|和食|中華|イタリアン|フレンチ|ファストフード|ハンバーガー|ハンバーグ|定食|ダイニング|ビストロ|お好み焼|たこ焼|天ぷら|とんかつ|カレー|餃子|スナック|ラウンジ|バル|珈琲|コーヒー|酒房|酒処|(^|[\s・（(])バー($|[\s・）)])/i]
];

// text: Googleの業種名・タグなど／name: 店舗名（業種名で決まらないときの補助）
// 戻り値：INDUSTRIESのどれか。まったく情報がないときは ""（未入力）。情報があるのに合うものが無いときだけ「その他」
export function classifyIndustry(text, name = "") {
  const t = String(text || "").trim();
  const hit = (s) => RULES.find(([, re]) => re.test(s))?.[0] || "";
  if (t) return hit(t) || hit(String(name || "")) || "その他";
  const n = String(name || "").trim();
  return n ? hit(n) : "";
}
