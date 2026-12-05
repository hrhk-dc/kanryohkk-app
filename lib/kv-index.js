// KV の「list（キーの一覧）」を使わずに、一覧が必要な場所（依頼の待ち行列・ヒアリング回答・店舗情報の預かり）を動かすための目次。
// 目次は1つのキー "idx:<名前>" に、ID（案件番号など）の配列として持つ。読むのは get 1回、変えるのは put 1回だけ。
// 目次がまだ無い時（切り替え直後の1回だけ）は、従来どおり list で集めて目次を作る。そのあとは list を使わない。

export async function readIds(kv, name, prefix) {
  const cur = await kv.get("idx:" + name, "json");
  if (Array.isArray(cur)) return cur;
  const ids = [];
  let cursor;
  do { // 目次を作る最初の1回だけ
    const page = await kv.list({ prefix, cursor });
    for (const k of page.keys) ids.push(k.name.slice(prefix.length));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  await kv.put("idx:" + name, JSON.stringify(ids));
  return ids;
}

export async function addId(kv, name, prefix, id) {
  const ids = await readIds(kv, name, prefix);
  if (ids.includes(id)) return;
  ids.push(id);
  await kv.put("idx:" + name, JSON.stringify(ids));
}

export async function dropId(kv, name, prefix, id) {
  const ids = await readIds(kv, name, prefix);
  if (!ids.includes(id)) return;
  await kv.put("idx:" + name, JSON.stringify(ids.filter((x) => x !== id)));
}
