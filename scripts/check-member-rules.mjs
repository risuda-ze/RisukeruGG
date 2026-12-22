// teams/{teamId}/members の Security Rules 自己チェック（権限昇格の回帰防止）。
// 実行: firebase emulators:exec --only firestore --project demo-risukeru "node scripts/check-member-rules.mjs"
import assert from 'node:assert/strict';

// 既定値を置かない: 開発用 Emulator（pnpm emulators）に向くと、下の全消去で開発データが消える
const HOST = process.env.FIRESTORE_EMULATOR_HOST;
if (!HOST) throw new Error('FIRESTORE_EMULATOR_HOST が無い。firebase emulators:exec から実行する');
const BASE = `http://${HOST}/v1/projects/demo-risukeru/databases/(default)/documents`;

// 前に流したスクリプトのデータが残ると期待が食い違うため、始める前に Emulator のデータを全消去する
assert.equal(
  (
    await fetch(`http://${HOST}/emulator/v1/projects/demo-risukeru/databases/(default)/documents`, {
      method: 'DELETE',
    })
  ).status,
  200
);

// Emulator は署名なし JWT を受け付ける
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (uid) =>
  `${b64({ alg: 'none' })}.${b64({ sub: uid, user_id: uid, iat: 0, exp: 9999999999 })}.`;

async function patch(path, fields, auth, mask) {
  const q = mask ? '?' + mask.map((f) => `updateMask.fieldPaths=${f}`).join('&') : '';
  const body = {
    fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { stringValue: v }])),
  };
  const res = await fetch(`${BASE}/${path}${q}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth}` },
    body: JSON.stringify(body),
  });
  return res.status;
}
// 文字列以外（配列・null）も送れる版。担当分野・ひとこと（TE-014）の検証用
async function patchRaw(path, fields, auth) {
  const q = Object.keys(fields)
    .map((f) => `updateMask.fieldPaths=${f}`)
    .join('&');
  const res = await fetch(`${BASE}/${path}?${q}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth}` },
    body: JSON.stringify({ fields }),
  });
  return res.status;
}
const arr = (...v) => ({ arrayValue: { values: v.map((x) => ({ stringValue: x })) } });
const str = (v) => ({ stringValue: v });
const del = async (path, auth) =>
  (
    await fetch(`${BASE}/${path}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${auth}` },
    })
  ).status;

// 'owner' は rules を迂回する（seed と同じ）
assert.equal(
  await patch('teams/t1/members/op', { role: 'member', displayName: 'op' }, 'owner'),
  200
);
assert.equal(
  await patch('teams/t1/members/mem', { role: 'staff', displayName: 'mem' }, 'owner'),
  200
);

const mem = token('mem');
const op = token('op');
const outsider = token('outsider');

// 拒否されるべき操作
assert.equal(
  await patch('teams/t1/members/mem', { role: 'member' }, mem, ['role']),
  403,
  '本人の role 書き換え'
);
assert.equal(
  await patch('teams/t1/members/mem', { plan: 'pro' }, mem, ['plan']),
  403,
  '本人の plan 書き換え'
);
assert.equal(
  await patch('teams/t1/members/outsider', { role: 'member' }, outsider),
  403,
  '部外者の自己追加'
);
assert.equal(
  await patch('teams/t1/members/op', { displayName: 'x' }, mem, ['displayName']),
  403,
  '他人の更新'
);
assert.equal(
  await patch('teams/t1/members/mem', { role: 'member' }, op, ['role']),
  403,
  'メンバーでも role は Functions 経由'
);
assert.equal(await del('teams/t1/members/mem', mem), 403, '本人の直接削除');
assert.equal(
  await patchRaw('teams/t1/members/mem', { duties: arr('dancer') }, mem),
  403,
  '候補外の担当分野'
);
assert.equal(
  await patchRaw('teams/t1/members/mem', { note: str('あ'.repeat(101)) }, mem),
  403,
  '101 字のひとこと'
);
assert.equal(await patchRaw('teams/t1/members/op', { note: str('x') }, mem), 403, '他人のひとこと');

// 許可されるべき操作
assert.equal(
  await patch('teams/t1/members/mem', { displayName: 'new' }, mem, ['displayName']),
  200,
  '本人の表示名'
);
assert.equal(
  await patch('teams/t1/members/mem', { discordUsername: 'd' }, op, ['discordUsername']),
  200,
  'メンバーの Discord 名'
);

assert.equal(
  await patchRaw(
    'teams/t1/members/mem',
    { duties: arr('cast', 'edit'), note: str('よろしく') },
    mem
  ),
  200,
  '本人の担当分野・ひとこと'
);
assert.equal(
  await patchRaw('teams/t1/members/mem', { note: { nullValue: null } }, op),
  200,
  'メンバーがひとことを消す'
);

console.log('members rules: OK');
