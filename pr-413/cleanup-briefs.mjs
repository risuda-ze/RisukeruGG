// レビュー用（git 管理外）: 自分の確認で作った「PR413 一次レビュー確認」のブリーフと配下を、共有 Emulator から消す
const B = 'http://localhost:8080/v1/projects/demo-risukeru/databases/(default)/documents';
const H = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const j = async (u, o = {}) => (await fetch(u, { headers: H, ...o })).json();
const rel = (n) => n.split('/documents/')[1];
async function wipe(path) {
  const { collectionIds = [] } = await j(`${B}/${path}:listCollectionIds`, { method: 'POST', body: '{}' });
  for (const c of collectionIds) {
    const { documents = [] } = await j(`${B}/${path}/${c}?pageSize=300&showMissing=true`);
    for (const d of documents) await wipe(rel(d.name));
  }
  const r = await fetch(`${B}/${path}`, { method: 'DELETE', headers: H });
  console.log('deleted', path, r.status);
}
const extra = process.argv.slice(2);
for (const p of extra) await wipe(p);
const { documents = [] } = await j(`${B}/teams/teamAlpha/briefs?pageSize=300`);
for (const d of documents)
  if (d.fields?.title?.stringValue?.startsWith('PR413 一次レビュー確認')) await wipe(rel(d.name));
