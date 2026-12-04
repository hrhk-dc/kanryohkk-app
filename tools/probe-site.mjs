import { checkShopSite } from "../lib/google-site.js";
const shops=[{name:"魚屋路 西台駅南店",lat:35.7855,lng:139.6745},{name:"salt moon",address:"戸田市",lat:35.8175,lng:139.6772},{name:"川上青果 ベジ太郎",lat:35.8175,lng:139.6772},{name:"136キッチン",address:"戸田",lat:35.8175,lng:139.6772}];
const out=[];
for(const s of shops){const r=await checkShopSite(s);out.push({name:s.name,...r});await new Promise(r=>setTimeout(r,3000));}
console.log(JSON.stringify(out,null,1));
