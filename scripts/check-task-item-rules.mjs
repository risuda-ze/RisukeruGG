// teams/{teamId}/taskItems・taskItemEvents の Security Rules とクエリの自己チェック（変更仕様 task-items-gantt）。
// 旧コレクション（tasks・briefs・steps）がクライアントから読めないことも確かめる（変更仕様 task-items-migration）。
// 実行: firebase emulators:exec --only firestore --project demo-risukeru "node scripts/check-task-item-rules.mjs"
import assert from 'node:assert/strict';

// 既定値を置かない: 開発用 Emulator（pnpm emulators）に向くと、下の全消去で開発データが消える
const HOST = process.env.FIRESTORE_EMULATOR_HOST;
if (!HOST) throw new Error('FIRESTORE_EMULATOR_HOST が無い。firebase emulators:exec から実行する');
const ROOT = 'projects/demo-risukeru/databases/(default)/documents';
const BASE = `http://${HOST}/v1/${ROOT}`;

// 前に流したスクリプトのデータが残ると期待が食い違うため、始める前に Emulator のデータを全消去する
assert.equal(
  (
    await fetch(`http://${HOST}/emulator/v1/projects/demo-risukeru/databases/(default)/documents`, {
      method: 'DELETE',
    })
  ).status,
  200
);

// Emulator は署名なし JWT を受け付ける。ベータゲートの allowlist 判定のためメールも載せる
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (uid) =>
  `${b64({ alg: 'none' })}.${b64({
    sub: uid,
    user_id: uid,
    email: `${uid}@example.com`,
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
    iat: 0,
    exp: 9999999999,
  })}.`;
const OWNER = 'owner'; // rules を迂回する（seed と同じ）

/** JS の値 → Firestore REST の Value */
function toValue(v) {
  if (v === null) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  if (typeof v === 'number') return { integerValue: String(v) };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'object') return { mapValue: { fields: toFields(v) } };
  return { stringValue: v };
}
const toFields = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, toValue(v)]));
const set = (path, data) => ({ update: { name: `${ROOT}/${path}`, fields: toFields(data) } });
const patch = (path, data) => ({
  update: { name: `${ROOT}/${path}`, fields: toFields(data) },
  updateMask: { fieldPaths: Object.keys(data) },
  currentDocument: { exists: true },
});
const remove = (path) => ({ delete: `${ROOT}/${path}` });

async function post(url, body, auth) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
/** writes を 1 回の commit（writeBatch と同じ）で送り、HTTP ステータスを返す */
const commit = async (writes, auth) => (await post(`${BASE}:commit`, { writes }, auth)).status;
const read = async (path, auth) =>
  (await fetch(`${BASE}/${path}`, { headers: { Authorization: `Bearer ${auth}` } })).status;

/** teams/t1 配下のクエリ。結果のドキュメント ID を返す（拒否されたら例外） */
async function runQuery(structuredQuery, auth) {
  const { status, body } = await post(`${BASE}/teams/t1:runQuery`, { structuredQuery }, auth);
  assert.equal(status, 200, JSON.stringify(body));
  return body.filter((r) => r.document).map((r) => r.document.name.split('/').pop());
}
const fieldFilter = (field, op, value) => ({
  fieldFilter: { field: { fieldPath: field }, op, value: toValue(value) },
});
const from = [{ collectionId: 'taskItems' }];

const d = (day) => new Date(Date.UTC(2026, 11, day) - 9 * 3600 * 1000); // JST の 00:00
const item = (id, extra = {}) => ({
  title: id,
  columnId: 'col1',
  categoryId: null,
  description: null,
  assigneeId: null,
  startAt: null,
  dueAt: null,
  allDay: false,
  parentId: null,
  ancestorIds: [],
  order: 0,
  playbookId: null,
  playbookVersion: null,
  linkedScheduleId: null,
  createdBy: 'mem',
  updatedBy: 'mem',
  ...extra,
});
const ev = (itemId) => ({
  itemId,
  rootId: itemId,
  type: 'item.created',
  before: null,
  after: null,
  actorId: 'mem',
  source: 'web',
  createdAt: new Date(),
});
const T = 'teams/t1';

// ── 準備: ベータゲートを有効にし（rules が読む文書が最も多い状態）、所属者を置く ──
assert.equal(
  await commit(
    [
      set('app_config/beta', { enabled: true }),
      ...['mem', 'mem2', 'stf', 'out'].map((u) => set(`beta_allowlist/${u}@example.com`, {})),
      set(`${T}/members/mem`, { role: 'member' }),
      set(`${T}/members/mem2`, { role: 'member' }),
      set(`${T}/members/stf`, { role: 'staff' }),
      set(`${T}/taskItems/other`, item('other', { createdBy: 'mem2', updatedBy: 'mem2' })),
      set(`${T}/taskItems/assigned`, item('assigned', { assigneeId: 'stf' })),
      set(`${T}/taskItemEvents/e0`, ev('other')),
    ],
    OWNER
  ),
  200
);
const [mem, stf, out] = ['mem', 'stf', 'out'].map(token);
const ok = (status, msg) => assert.equal(status, 200, msg);
const ng = (status, msg) => assert.equal(status, 403, msg);

// ── 権限 ──
ok(
  await commit(
    [set(`${T}/taskItems/m1`, item('m1')), set(`${T}/taskItemEvents/e1`, ev('m1'))],
    mem
  ),
  'メンバーは作成と記録ができる'
);
ng(
  await commit([set(`${T}/taskItems/m2`, item('m2', { createdBy: 'mem2' }))], mem),
  '他人名義では作成できない'
);
ok(
  await commit([patch(`${T}/taskItems/other`, { title: 'x', updatedBy: 'mem' })], mem),
  'AC-30: 別のメンバーが作ったタスクを編集できる'
);
ng(
  await commit([patch(`${T}/taskItems/other`, { createdBy: 'mem' })], mem),
  'AC-31: 作成者を書き換えられない'
);

ng(
  await commit([set(`${T}/taskItems/s1`, item('s1', { createdBy: 'stf', updatedBy: 'stf' }))], stf),
  'AC-28: スタッフは作成できない'
);
ng(
  await commit([patch(`${T}/taskItems/other`, { title: 'y' })], stf),
  'AC-28: スタッフは更新できない'
);
ng(await commit([remove(`${T}/taskItems/assigned`)], stf), 'AC-28: スタッフは削除できない');
ng(
  await commit([set(`${T}/taskItemEvents/e2`, ev('assigned'))], stf),
  'AC-29: スタッフは、状態の変更以外の記録・他人名義の記録を追記できない'
);

// ── スタッフによる状態の変更（変更仕様 briefs-to-task-items の「スタッフの権限」。以下の AC はその番号） ──
const statusEv = (itemId, extra = {}) => ({
  ...ev(itemId),
  type: 'item.status_changed',
  actorId: 'stf',
  ...extra,
});
const columnOf = async (id) => {
  const res = await fetch(`${BASE}/${T}/taskItems/${id}`, {
    headers: { Authorization: `Bearer ${OWNER}` },
  });
  return (await res.json()).fields.columnId.stringValue;
};
const status = (columnId) => ({ columnId, updatedAt: new Date(), updatedBy: 'stf' });

ok(
  await commit(
    [
      set(`${T}/taskItems/parent`, item('parent', { assigneeId: 'stf' })),
      ...['pc1', 'pc2'].map((id) =>
        set(`${T}/taskItems/${id}`, item(id, { parentId: 'parent', ancestorIds: ['parent'] }))
      ),
      set(`${T}/taskItems/reassign`, item('reassign', { assigneeId: 'stf' })),
    ],
    mem
  ),
  'スタッフが担当するタスクを置く'
);

ok(
  await commit([patch(`${T}/taskItems/assigned`, status('col2'))], stf),
  'AC-4: 担当スタッフは columnId・updatedAt・updatedBy だけの更新ができる'
);
// 操作層（クライアント SDK の writeBatch）と同じ形: updatedAt・createdAt はサーバー時刻の変換、記録は同じ commit
ok(
  await commit(
    [
      {
        ...patch(`${T}/taskItems/assigned`, { columnId: 'col1', updatedBy: 'stf' }),
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      },
      {
        ...set(`${T}/taskItemEvents/eStf1`, statusEv('assigned')),
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ],
    stf
  ),
  'AC-1: 操作層と同じ書き込み（サーバー時刻の updatedAt と、同じ commit の記録）が通る'
);
for (const [key, value] of [
  ['title', 'x'],
  ['assigneeId', 'mem'],
  ['dueAt', d(1)],
  ['parentId', 'other'],
  ['createdBy', 'stf'],
]) {
  ng(
    await commit([patch(`${T}/taskItems/assigned`, { ...status('col2'), [key]: value })], stf),
    `AC-5: 担当スタッフでも ${key} を含む更新はできない`
  );
}
ng(
  await commit([patch(`${T}/taskItems/other`, status('col2'))], stf),
  'AC-6: 担当者でないスタッフは columnId だけの更新もできない'
);

ok(
  await commit([set(`${T}/taskItemEvents/eStf2`, statusEv('assigned'))], stf),
  'AC-7: 担当スタッフは、本人名義の状態の変更の記録を追記できる'
);
ng(
  await commit([set(`${T}/taskItemEvents/eStf3`, statusEv('assigned', { actorId: 'mem' }))], stf),
  'AC-7: actorId が他人の記録は追記できない'
);
ng(
  await commit(
    [set(`${T}/taskItemEvents/eStf3`, statusEv('assigned', { type: 'item.title_changed' }))],
    stf
  ),
  'AC-7: 状態の変更以外の記録は追記できない'
);
ng(
  await commit([set(`${T}/taskItemEvents/eStf3`, statusEv('other'))], stf),
  'AC-120: 担当者でないタスクの記録は追記できない'
);
ng(
  await commit([set(`${T}/taskItemEvents/eStf3`, statusEv('no-such-item'))], stf),
  'AC-120: 存在しないタスクの記録は追記できない'
);

ok(
  await commit([patch(`${T}/taskItems/parent`, status('col2'))], stf),
  'AC-119: 担当スタッフは、子を持つタスクの状態を直接の書き込みで変えられる（rules は子の有無を見ない）'
);
assert.deepEqual(
  await Promise.all(['parent', 'pc1', 'pc2'].map(columnOf)),
  ['col2', 'col1', 'col1'],
  'AC-119: 変わるのはそのタスクの状態だけで、子の状態は変わらない'
);

ok(
  await commit([patch(`${T}/taskItems/reassign`, { assigneeId: 'mem2', updatedBy: 'mem' })], mem),
  'AC-8: メンバーが担当者を別の所属者に変える'
);
ng(
  await commit([patch(`${T}/taskItems/reassign`, status('col2'))], stf),
  'AC-8: 元の担当スタッフは状態を変えられない'
);
ng(
  await commit([set(`${T}/taskItemEvents/eStf3`, statusEv('reassign'))], stf),
  'AC-8: 元の担当スタッフは記録を追記できない'
);

ng(
  await commit([patch(`${T}/taskItemEvents/e0`, { type: 'item.removed' })], mem),
  'AC-32: 記録は更新できない'
);
ng(await commit([remove(`${T}/taskItemEvents/e0`)], mem), 'AC-32: 記録は削除できない');

ok(await read(`${T}/taskItems/other`, stf), 'AC-27: スタッフは閲覧できる');
ok(await read(`${T}/taskItemEvents/e0`, stf), 'AC-27: スタッフは記録を閲覧できる');
ng(await read(`${T}/taskItems/other`, out), 'AC-33: 所属していないユーザーはタスクを読めない');
ng(await read(`${T}/taskItemEvents/e0`, out), 'AC-33: 所属していないユーザーは記録を読めない');

// ── 配下に及ぶ操作: 最上位 1 件 + 配下 200 件 + 記録を 1 回の writeBatch で書けるか ──
const big = Array.from({ length: 200 }, (_, i) => `big${i}`);
ok(
  await commit(
    [
      set(`${T}/taskItems/bigRoot`, item('bigRoot')),
      ...big.map((id) =>
        set(`${T}/taskItems/${id}`, item(id, { parentId: 'bigRoot', ancestorIds: ['bigRoot'] }))
      ),
      set(`${T}/taskItemEvents/eBig`, ev('bigRoot')),
    ],
    mem
  ),
  '202 件の作成を 1 回で書ける（rules が読む文書数の上限に収まる）'
);
ok(
  await commit(
    [
      patch(`${T}/taskItems/bigRoot`, { columnId: 'col2', updatedBy: 'mem' }),
      ...big.map((id) => patch(`${T}/taskItems/${id}`, { columnId: 'col2', updatedBy: 'mem' })),
      set(`${T}/taskItemEvents/eBig2`, ev('bigRoot')),
    ],
    mem
  ),
  '状態の変更（202 件の更新）を 1 回で書ける'
);

// ── クエリ ──
ok(
  await commit(
    [
      set(`${T}/taskItems/r1`, item('r1', { startAt: d(1), dueAt: d(5), allDay: true })), // 範囲の前
      set(`${T}/taskItems/r2`, item('r2', { startAt: d(8), dueAt: d(12), allDay: true })), // 範囲の始まりと交わる
      set(`${T}/taskItems/r3`, item('r3', { startAt: d(6), dueAt: d(30), allDay: true })), // 範囲を覆う
      set(`${T}/taskItems/r4`, item('r4', { startAt: d(15), dueAt: d(16), allDay: true })), // 範囲の内側
      set(`${T}/taskItems/r5`, item('r5', { startAt: d(25), dueAt: d(26), allDay: true })), // 範囲の後
      set(`${T}/taskItems/r4c`, item('r4c', { parentId: 'r4', ancestorIds: ['r4'] })),
    ],
    mem
  ),
  'クエリ用のタスクを置く'
);
const inRange = await runQuery(
  {
    from,
    where: {
      compositeFilter: {
        op: 'AND',
        filters: [
          fieldFilter('startAt', 'LESS_THAN_OR_EQUAL', d(20)),
          fieldFilter('dueAt', 'GREATER_THAN_OR_EQUAL', d(10)),
        ],
      },
    },
    orderBy: [
      { field: { fieldPath: 'startAt' }, direction: 'ASCENDING' },
      { field: { fieldPath: 'dueAt' }, direction: 'ASCENDING' },
    ],
  },
  stf
);
assert.deepEqual(
  inRange,
  ['r3', 'r2', 'r4'],
  '2 フィールドの不等号で表示範囲と交わるタスクを開始順に取れる'
);

const undated = await runQuery(
  { from, where: { unaryFilter: { field: { fieldPath: 'dueAt' }, op: 'IS_NULL' } } },
  stf
);
assert.ok(undated.includes('r4c') && !undated.includes('r4'), '日時がないタスクを取れる');

const desc = await runQuery(
  { from, where: fieldFilter('ancestorIds', 'ARRAY_CONTAINS', 'bigRoot') },
  mem
);
assert.equal(desc.length, 200, '配下を ancestorIds で取れる');
const children = await runQuery({ from, where: fieldFilter('parentId', 'EQUAL', 'r4') }, mem);
assert.deepEqual(children, ['r4c'], '直下の子を parentId で取れる');

const { status: countStatus, body: countBody } = await post(
  `${BASE}/teams/t1:runAggregationQuery`,
  {
    structuredAggregationQuery: {
      structuredQuery: { from, where: fieldFilter('ancestorIds', 'ARRAY_CONTAINS', 'bigRoot') },
      aggregations: [{ alias: 'count', count: {} }],
    },
  },
  mem
);
assert.equal(countStatus, 200);
assert.equal(
  countBody[0].result.aggregateFields.count.integerValue,
  '200',
  '配下の件数を数えられる'
);

const events = await runQuery(
  {
    from: [{ collectionId: 'taskItemEvents' }],
    where: fieldFilter('itemId', 'EQUAL', 'bigRoot'),
    orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
  },
  stf
);
assert.equal(events.length, 2, 'タスクの変更の記録を取れる');

// ── 削除: 最上位と配下 200 件、記録 1 件を 1 回で ──
ok(
  await commit(
    [
      remove(`${T}/taskItems/bigRoot`),
      ...big.map((id) => remove(`${T}/taskItems/${id}`)),
      set(`${T}/taskItemEvents/eBig3`, ev('bigRoot')),
    ],
    mem
  ),
  '配下ごとの削除（201 件）を 1 回で書ける'
);

// ── 旧コレクション: 所属者でも読み書きできない。進め方は読める（変更仕様 task-items-migration の AC-39） ──
ok(
  await commit(
    [
      set(`${T}/tasks/old1`, { title: 'old', createdBy: 'mem' }),
      set(`${T}/briefs/b1`, { title: 'brief', createdBy: 'mem' }),
      set(`${T}/briefs/b1/steps/s1`, { title: 'step', teamId: 't1', createdBy: 'mem' }),
      set(`${T}/playbooks/p1`, { name: 'pb', createdBy: 'mem' }),
    ],
    OWNER
  ),
  '旧データと進め方を置く'
);
for (const path of [`${T}/tasks/old1`, `${T}/briefs/b1`, `${T}/briefs/b1/steps/s1`]) {
  ng(await read(path, mem), `AC-39: 所属者でも ${path} を読めない`);
  ng(await commit([patch(path, { title: 'x' })], mem), `AC-39: 所属者でも ${path} を更新できない`);
}
const { status: stepsGroupStatus } = await post(
  `${BASE}:runQuery`,
  {
    structuredQuery: {
      from: [{ collectionId: 'steps', allDescendants: true }],
      where: fieldFilter('teamId', 'EQUAL', 't1'),
    },
  },
  mem
);
ng(stepsGroupStatus, 'AC-39: 所属者でもコレクショングループの steps を読めない');
ok(await read(`${T}/playbooks/p1`, mem), 'AC-39: 所属者は進め方を読める');

console.log('task item rules: OK');
