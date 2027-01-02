// ロールと作成者に基づく編集権限の Security Rules 自己チェック（変更仕様 two-roles の権限表）。
// 実行: firebase emulators:exec --only firestore --project demo-risukeru "node scripts/check-role-rules.mjs"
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

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (uid) =>
  `${b64({ alg: 'none' })}.${b64({ sub: uid, user_id: uid, iat: 0, exp: 9999999999 })}.`;
const str = (v) => ({ stringValue: v });
/** 認証ヘッダー。auth を渡さなければ未認証 */
const bearer = (auth) => (auth ? { Authorization: `Bearer ${auth}` } : {});

/** 作成・全置換 */
async function put(path, fields, auth) {
  const res = await fetch(`${BASE}/${path}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...bearer(auth) },
    body: JSON.stringify({ fields }),
  });
  return res.status;
}
/** 指定フィールドだけの更新（updateMask） */
async function patch(path, fields, auth) {
  const q = Object.keys(fields)
    .map((f) => `updateMask.fieldPaths=${f}`)
    .join('&');
  const res = await fetch(`${BASE}/${path}?${q}&currentDocument.exists=true`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...bearer(auth) },
    body: JSON.stringify({ fields }),
  });
  return res.status;
}
/** 1 件（コレクションのパスなら一覧）の読み取り */
const get = async (path, auth) =>
  (await fetch(`${BASE}/${path}`, { headers: bearer(auth) })).status;
const del = async (path, auth) =>
  (
    await fetch(`${BASE}/${path}`, {
      method: 'DELETE',
      headers: bearer(auth),
    })
  ).status;

const OWNER = 'owner'; // rules を迂回する（seed と同じ）

// 所属者: 管理者（member）、スタッフ（staff。旧 operator / rom も staff 扱い）
const roles = { mem: 'member', op: 'operator', st: 'staff', st2: 'staff', rom: 'rom' };
for (const [uid, role] of Object.entries(roles)) {
  assert.equal(await put(`teams/t1/members/${uid}`, { role: str(role) }, OWNER), 200);
}
const t = Object.fromEntries(
  ['mem', 'op', 'st', 'st2', 'rom', 'out', 'gone'].map((u) => [u, token(u)])
);
const ok = (status, msg) => assert.equal(status, 200, msg);
const ng = (status, msg) => assert.equal(status, 403, msg);

// ── スケジュール: 作成は所属者全員、編集・削除はメンバーか作成者 ──
ok(
  await put('teams/t1/schedules/s_st', { title: str('x'), createdBy: str('st') }, t.st),
  'スタッフが自分名義で作成'
);
ng(
  await put('teams/t1/schedules/s_fake', { title: str('x'), createdBy: str('mem') }, t.st),
  '他人名義での作成'
);
ng(await put('teams/t1/schedules/s_nocreator', { title: str('x') }, t.st), '作成者なしでの作成');
ng(
  await put('teams/t1/schedules/s_out', { title: str('x'), createdBy: str('out') }, t.out),
  '部外者の作成'
);
ok(
  await patch('teams/t1/schedules/s_st', { title: str('y') }, t.st),
  '作成者が自分のスケジュールを編集'
);
ng(await patch('teams/t1/schedules/s_st', { title: str('z') }, t.st2), '他のスタッフは編集不可');
ng(await patch('teams/t1/schedules/s_st', { createdBy: str('st2') }, t.st), '作成者の書き換え');
ng(
  await patch('teams/t1/schedules/s_st', { createdBy: str('st2') }, t.mem),
  'メンバーでも作成者は書き換え不可'
);
ok(
  await patch('teams/t1/schedules/s_st', { title: str('m') }, t.mem),
  'メンバーは他人のスケジュールを編集'
);
ng(
  await patch('teams/t1/schedules/s_st', { title: str('o') }, t.op),
  '旧 operator は管理者ではない'
);
ng(await patch('teams/t1/schedules/s_st', { title: str('r') }, t.rom), '旧 rom は他人分を編集不可');
ng(await del('teams/t1/schedules/s_st', t.st2), '他のスタッフは削除不可');
ok(await del('teams/t1/schedules/s_st', t.st), '作成者は自分のスケジュールを削除');
// Discord 経由・作成者なし・退会者は、メンバーのみ
for (const [id, createdBy] of [
  ['s_discord', 'discord-bot'],
  ['s_legacy', null],
  ['s_gone', 'gone'],
]) {
  const fields = createdBy ? { title: str('x'), createdBy: str(createdBy) } : { title: str('x') };
  assert.equal(await put(`teams/t1/schedules/${id}`, fields, OWNER), 200);
  ng(
    await patch(`teams/t1/schedules/${id}`, { title: str('y') }, t.st),
    `${id} はスタッフが編集不可`
  );
  ng(await del(`teams/t1/schedules/${id}`, t.st), `${id} はスタッフが削除不可`);
  ok(
    await patch(`teams/t1/schedules/${id}`, { title: str('y') }, t.mem),
    `${id} はメンバーが編集可`
  );
}

// ── コラボ: 1 件の取得は誰でも（回答ページ）、一覧は所属者だけ、更新・削除はメンバーのみ ──
assert.equal(
  await put('teams/t1/collabSessions/c1', { title: str('x'), createdBy: str('st') }, OWNER),
  200
);
for (const [who, auth] of [
  ['未認証', undefined],
  ['チーム外のユーザー', t.out],
]) {
  ok(await get('teams/t1/collabSessions/c1', auth), `collabSessions: ${who}は 1 件を読める`);
  ng(await get('teams/t1/collabSessions', auth), `collabSessions: ${who}は一覧を読めない`);
}
for (const [who, auth] of [
  ['メンバー', t.mem],
  ['スタッフ', t.st],
]) {
  ok(await get('teams/t1/collabSessions/c1', auth), `collabSessions: ${who}は 1 件を読める`);
  ok(await get('teams/t1/collabSessions', auth), `collabSessions: ${who}は一覧を読める`);
}
ng(
  await patch('teams/t1/collabSessions/c1', { title: str('y') }, t.st),
  'collabSessions: スタッフは作成者でも編集不可'
);
ng(await del('teams/t1/collabSessions/c1', t.st), 'collabSessions: スタッフは削除不可');
ok(
  await patch('teams/t1/collabSessions/c1', { title: str('y') }, t.mem),
  'collabSessions: メンバーは編集可'
);
ok(await del('teams/t1/collabSessions/c1', t.mem), 'collabSessions: メンバーは削除可');

// ── 進め方・カテゴリ・状態・Discord・AI 設定: メンバーのみ ──
for (const path of ['ai/a1', 'discord/d1']) {
  ng(await put(`teams/t1/${path}`, { name: str('x') }, t.st), `${path}: スタッフは書けない`);
  ok(await put(`teams/t1/${path}`, { name: str('x') }, t.mem), `${path}: メンバーは書ける`);
}
// 作成者（createdBy）を持つ設定系: メンバーのみ。作成時は自分の uid、更新で createdBy は変更不可
for (const path of ['playbooks/p1', 'categories/c1', 'taskStatuses/k1']) {
  const doc = (by) => ({ name: str('x'), createdBy: str(by) });
  ng(await put(`teams/t1/${path}`, doc('st'), t.st), `${path}: スタッフは作成不可`);
  ng(
    await put(`teams/t1/${path}`, { name: str('x') }, t.mem),
    `${path}: createdBy なしでは作成不可`
  );
  ng(await put(`teams/t1/${path}`, doc('st'), t.mem), `${path}: 他人名義では作成不可`);
  ok(await put(`teams/t1/${path}`, doc('mem'), t.mem), `${path}: メンバーが自分名義で作成`);
  ok(
    await patch(`teams/t1/${path}`, { name: str('y'), updatedBy: str('mem') }, t.mem),
    `${path}: メンバーは編集可`
  );
  ng(
    await patch(`teams/t1/${path}`, { createdBy: str('st') }, t.mem),
    `${path}: createdBy は書き換え不可`
  );
  ng(await patch(`teams/t1/${path}`, { name: str('z') }, t.st), `${path}: スタッフは編集不可`);
  ng(await del(`teams/t1/${path}`, t.st), `${path}: スタッフは削除不可`);
}

// ── チーム設定: 変更はメンバーのみ。削除はクライアントから誰もできない（Admin SDK のみ） ──
assert.equal(await put('teams/t1', { name: str('t') }, OWNER), 200);
ng(await del('teams/t1', t.mem), 'メンバーでもチームのドキュメントは削除不可');
ng(await del('teams/t1', t.st), 'スタッフはチームのドキュメントを削除不可');
ng(await del('teams/t1', t.out), '部外者はチームのドキュメントを削除不可');
ng(await patch('teams/t1', { name: str('y') }, t.st), 'スタッフはチーム設定を変更不可');
// patch は currentDocument.exists=true 付き。削除の拒否のあともドキュメントが残っていることも確かめる
ok(await patch('teams/t1', { name: str('y') }, t.mem), 'メンバーはチーム設定を変更可');

// ── Discord の処理済みの記録: 規則を持たないので、クライアントからは読み書きとも不可（Admin SDK のみ） ──
for (const col of ['discordSyncedEvents', 'discordNotifiedEvents', 'discordDigestRuns']) {
  const path = `teams/t1/${col}/x1`;
  assert.equal(await put(path, { createdAt: str('x') }, OWNER), 200);
  for (const [who, auth] of [
    ['メンバー', t.mem],
    ['スタッフ', t.st],
    ['未認証', undefined],
  ]) {
    ng(await get(path, auth), `${col}: ${who}は読めない`);
    ng(await get(`teams/t1/${col}`, auth), `${col}: ${who}は一覧を読めない`);
    ng(await put(`teams/t1/${col}/new`, { createdAt: str('x') }, auth), `${col}: ${who}は作れない`);
    ng(await patch(path, { createdAt: str('y') }, auth), `${col}: ${who}は書き換えられない`);
    ng(await del(path, auth), `${col}: ${who}は消せない`);
  }
  // 拒否のあともドキュメントが残っている
  assert.equal(await get(path, OWNER), 200);
}

console.log('role rules: OK');
