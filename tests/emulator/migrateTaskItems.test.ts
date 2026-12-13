// 旧データ → 新タスクの移行スクリプト（scripts/migrate-task-items/index.mjs）を Firestore Emulator で確かめる
// （変更仕様 task-items-migration の受入条件「移行（PR A）」の Emulator の分）。実行方法は vitest.emulator.config.ts を参照。
// 動画依頼の片付けのトリガーは、削除の書き込みの直前に読んだ値でトリガーと同じ処理を呼んで再現する。
import { spawnSync } from 'node:child_process';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import {
  getFirestore,
  Timestamp,
  WriteBatch,
  type DocumentReference,
  type Firestore,
} from 'firebase-admin/firestore';

import { cleanupDeletedVideoTaskItem } from '../../functions/src/videoRequests/taskItemCleanup';
import { run } from '../../scripts/migrate-task-items/index.mjs';

const PROJECT = 'demo-risukeru';
const T = 'team-a';
const at = (iso: string) => Timestamp.fromDate(new Date(iso));
const CREATED = at('2026-11-01T10:00:00+09:00');

let db: Firestore;
let lines: string[] = [];
const team = (id = T) => db.doc(`teams/${id}`);
const items = (id = T) => team(id).collection('taskItems');
const record = (id = T) => team(id).collection('migrations').doc('taskItems');
const ids = async (id = T) => (await items(id).get()).docs.map((d) => d.id).sort();
const count = async (group: string) => (await db.collectionGroup(group).get()).size;
const output = () => lines.join('\n');

async function migrate(
  opts: { apply?: boolean; rollback?: boolean; withDescendants?: boolean } = {}
) {
  lines = [];
  return run(db, {
    apply: opts.apply ?? false,
    rollback: opts.rollback ?? false,
    withDescendants: opts.withDescendants ?? false,
    log: (line: string) => lines.push(line),
  });
}

/** ドキュメントとその配下のすべての中身（パス → データ） */
async function tree(ref: DocumentReference, out: Record<string, unknown> = {}) {
  for (const col of await ref.listCollections()) {
    for (const doc of (await col.get()).docs) {
      out[doc.ref.path] = doc.data();
      await tree(doc.ref, out);
    }
  }
  return out;
}
async function oldData() {
  const all = await tree(team());
  return Object.fromEntries(Object.entries(all).filter(([p]) => /\/(tasks|briefs)\//.test(p)));
}

async function setupTeam(id: string) {
  await team(id).set({ name: id });
  await team(id).collection('taskStatuses').doc('todo').set({ order: 0, role: null });
  await team(id).collection('taskStatuses').doc('done').set({ order: 3, role: 'done' });
  await team(id).collection('categories').doc('cat1').set({ name: '雑談' });
  await team(id).collection('members').doc('u1').set({ role: 'member', displayName: '山田' });
}

/** 旧タスク 2 件（動画・サムネ）とブリーフ 2 件（工程つき、コメント・briefEvents つき） */
async function seed() {
  await setupTeam(T);
  const tasks = team().collection('tasks');
  await tasks.doc('t1').set({
    title: '動画',
    columnId: 'todo',
    categoryId: 'cat1',
    description: '説明',
    assigneeId: 'u1',
    dueDate: at('2026-12-20T15:00:00+09:00'),
    linkedScheduleId: 's1',
    videoRequestId: 'vrM',
    comments: [{ body: 'メモ' }],
    dueDateAllDay: true,
    createdBy: 'u1',
    createdAt: CREATED,
    updatedBy: 'u1',
    updatedAt: CREATED,
  });
  await tasks.doc('thM').set({
    title: 'サムネ',
    columnId: 'todo',
    dueDate: at('2026-12-18T00:00:00+09:00'),
    thumbnailRequestId: 'vrM',
    createdBy: 'u1',
    createdAt: CREATED,
    updatedAt: CREATED,
  });
  await team().collection('videoRequests').doc('vrM').set({ taskId: 't1', thumbnailTaskId: 'thM' });
  for (const b of ['b1', 'b2']) {
    const brief = team().collection('briefs').doc(b);
    await brief.set({
      title: b,
      status: 'in_progress',
      publishAt: at('2026-12-20T00:00:00+09:00'),
      createdBy: 'u1',
      createdAt: CREATED,
      updatedAt: CREATED,
    });
    await brief
      .collection('steps')
      .doc(`${b}s1`)
      .set({
        title: '編集',
        key: 'edit',
        order: 1,
        status: 'done',
        dueDate: at('2026-12-10T00:00:00+09:00'),
        createdAt: CREATED,
        updatedAt: CREATED,
      });
    await brief
      .collection('steps')
      .doc(`${b}s1`)
      .collection('comments')
      .doc('c1')
      .set({ body: 'コメント' });
    await brief.collection('briefEvents').doc('e1').set({ type: 'brief.created' });
  }
}

/** 片付けのトリガーの代わりに、削除の書き込みの直前のドキュメントで片付けを呼ぶ */
function simulateCleanupTrigger() {
  const deletes = new WeakMap<WriteBatch, DocumentReference[]>();
  const del = WriteBatch.prototype.delete;
  const commit = WriteBatch.prototype.commit;
  vi.spyOn(WriteBatch.prototype, 'delete').mockImplementation(function (
    this: WriteBatch,
    ref,
    ...rest
  ) {
    deletes.set(this, [...(deletes.get(this) ?? []), ref as DocumentReference]);
    return del.call(this, ref, ...rest);
  });
  vi.spyOn(WriteBatch.prototype, 'commit').mockImplementation(async function (this: WriteBatch) {
    const refs = (deletes.get(this) ?? []).filter((r) => r.parent.id === 'taskItems');
    const before = await Promise.all(refs.map((r) => r.get()));
    const result = await commit.call(this);
    for (const snap of before)
      if (snap.exists) await cleanupDeletedVideoTaskItem(T, snap.id, snap.data()!);
    return result;
  });
}

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST)
    throw new Error('FIRESTORE_EMULATOR_HOST が無い。firebase emulators:exec から実行する');
  db = getFirestore(getApps()[0] ?? initializeApp({ projectId: PROJECT }));
});

beforeEach(async () => {
  const res = await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
  expect(res.ok).toBe(true);
  await seed();
});

afterEach(() => vi.restoreAllMocks());

const MIGRATED = ['b1', 'b1s1', 'b2', 'b2s1', 't1', 'thM'];

// CLI を子プロセスで起動するテストは、起動と firebase-admin の読み込みだけで約 2 秒かかり、本体が 4〜5 秒になる
const CLI_TIMEOUT_MS = 30_000;

describe('移行', () => {
  it(
    'AC-1: 引数なしの CLI は書き込まず、チームごとの作る件数と要確認を出す',
    { timeout: CLI_TIMEOUT_MS },
    async () => {
      const r = spawnSync(process.execPath, ['scripts/migrate-task-items/index.mjs'], {
        encoding: 'utf8',
        env: { ...process.env, GCLOUD_PROJECT: PROJECT },
      });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain(
        `接続先: Emulator（FIRESTORE_EMULATOR_HOST=${process.env.FIRESTORE_EMULATOR_HOST}、プロジェクト ${PROJECT}）`
      );
      expect(r.stdout).toContain('dry-run');
      expect(r.stdout).toContain('単発: 作る 2 件');
      expect(r.stdout).toContain('親: 作る 2 件');
      expect(r.stdout).toContain('子: 作る 2 件');
      expect(r.stdout).toContain('要確認: 0 件');
      expect(await count('taskItems')).toBe(0);
      expect(await count('migrations')).toBe(0);
    }
  );

  it('AC-2・AC-19: 旧タスクを同じ ID で写し、taskItemEvents を書かない', async () => {
    const started = Date.now();
    expect(await migrate({ apply: true })).toBe(0);
    expect(await ids()).toEqual(MIGRATED);
    const t1 = (await items().doc('t1').get()).data()!;
    expect(t1).toMatchObject({
      title: '動画',
      columnId: 'todo',
      categoryId: 'cat1',
      description: '説明',
      assigneeId: 'u1',
      linkedScheduleId: 's1',
      videoRequestId: 'vrM',
      thumbnailRequestId: null,
      createdBy: 'u1',
      parentId: null,
      ancestorIds: [],
      order: 0,
      discord: null,
      updatedBy: 'system',
    });
    expect(t1.createdAt.isEqual(CREATED)).toBe(true);
    expect(t1.updatedAt.toMillis()).toBeGreaterThanOrEqual(started - 1000);
    expect(t1.updatedAt.isEqual((await record().get()).get('appliedAt'))).toBe(true);
    expect(t1).not.toHaveProperty('comments');
    expect(t1).not.toHaveProperty('dueDateAllDay');
    expect(await count('taskItemEvents')).toBe(0);
    expect((await record().get()).get('counts')).toEqual({ tasks: 2, briefs: 2, steps: 2 });
  });

  it(
    'AC-14・AC-21: 工程 201 件・ID の重なりのチームは移さず終了コード 1、解散したチームは件数だけ出す',
    { timeout: CLI_TIMEOUT_MS },
    async () => {
      await setupTeam('big');
      const big = team('big').collection('briefs').doc('bb');
      await big.set({ title: 'bb', status: 'planning', createdAt: CREATED });
      const batch = db.batch();
      for (let i = 0; i < 201; i++)
        batch.set(big.collection('steps').doc(`st${i}`), {
          title: `${i}`,
          status: 'waiting',
          order: i,
        });
      await batch.commit();
      await setupTeam('dup');
      await team('dup').collection('tasks').doc('x').set({ title: 'x', columnId: 'todo' });
      await team('dup').collection('briefs').doc('x').set({ title: 'x', status: 'planning' });
      await db.doc('teams/gone/tasks/g1').set({ title: 'g', columnId: 'todo' });

      const r = spawnSync(process.execPath, ['scripts/migrate-task-items/index.mjs', '--apply'], {
        encoding: 'utf8',
        env: { ...process.env, GCLOUD_PROJECT: PROJECT },
      });
      expect(r.status).toBe(1);
      expect(r.stdout).toMatch(/\[teams\/big\] 移さない\n {2}- 工程が 200 件を超える/);
      expect(r.stdout).toMatch(/\[teams\/dup\] 移さない\n {2}- ID の重なり/);
      expect(r.stdout).toContain(
        '[teams/gone] チームのドキュメントが無いため移さない（旧タスク 1 件'
      );
      for (const t of ['big', 'dup', 'gone']) {
        expect(await ids(t)).toEqual([]);
        expect((await record(t).get()).exists).toBe(false);
      }
      expect(await ids()).toEqual(MIGRATED);
      expect((await record().get()).exists).toBe(true);
    }
  );

  it('AC-15・AC-17: 2 回目は何も書かず、消した・変えた新タスクを戻さない', async () => {
    await migrate({ apply: true });
    await items().doc('thM').delete();
    await items().doc('t1').update({ title: '変えた' });
    const before = await tree(team());
    expect(await migrate({ apply: true })).toBe(0);
    expect(output()).toContain(`[teams/${T}] 移行済み`);
    expect(await tree(team())).toEqual(before);
  });

  it('AC-15-2: 移行済みのチームの dry-run は、移行の後に変わった旧データと消された旧データの候補を出す', async () => {
    await migrate({ apply: true });
    const later = Timestamp.fromMillis(Date.now() + 60_000);
    await team().collection('tasks').doc('t1').update({ updatedAt: later });
    await team()
      .collection('briefs')
      .doc('b1')
      .collection('steps')
      .doc('new')
      .set({ title: '新', status: 'waiting', createdAt: later });
    await team().collection('tasks').doc('noTime').set({ title: '?', columnId: 'todo' });
    await team().collection('tasks').doc('thM').delete();
    const before = await tree(team());

    expect(await migrate()).toBe(0);
    const out = output();
    expect(out).toContain(
      [
        '  移行の後に変わった旧データ: 2 件',
        `    - teams/${T}/tasks/t1`,
        `    - teams/${T}/briefs/b1/steps/new`,
      ].join('\n')
    );
    expect(out).toContain(
      `（updatedAt・createdAt が日時でない）: 1 件\n    - teams/${T}/tasks/noTime`
    );
    expect(out).toContain(`消された旧データの候補: 1 件\n    - teams/${T}/taskItems/thM`);
    expect(await tree(team())).toEqual(before);
  });

  it('書き込みに失敗したら記録を書かずに止まり、流し直すと続きから処理する', async () => {
    // 2 回目の書き込み（旧タスクの次の、ブリーフ b1 の親と子）で失敗させる
    const commit = WriteBatch.prototype.commit;
    let calls = 0;
    const spy = vi.spyOn(WriteBatch.prototype, 'commit').mockImplementation(async function (
      this: WriteBatch
    ) {
      calls += 1;
      if (calls === 2) throw new Error('書き込みの失敗');
      return commit.call(this);
    });
    await expect(migrate({ apply: true })).rejects.toThrow('書き込みの失敗');
    expect(await ids()).toEqual(['t1', 'thM']);
    expect((await record().get()).exists).toBe(false);

    spy.mockRestore();
    expect(await migrate({ apply: true })).toBe(0);
    expect(output()).toContain('単発: 作る 0 件 / すでにある 2 件');
    expect(output()).toContain('親: 作る 2 件 / すでにある 0 件');
    expect(await ids()).toEqual(MIGRATED);
    expect((await record().get()).exists).toBe(true);
  });

  it('AC-16・AC-18: 先にある新タスクは変えず、無い分だけ作って記録を書く', async () => {
    const pre = { title: '先にあった', columnId: 'done', note: 'そのまま' };
    await items().doc('b1s1').set(pre);
    await items().doc('ui').set({ title: '画面で作った', columnId: 'todo' });
    await items().doc('vid').set({ title: '動画依頼', columnId: 'todo', videoRequestId: 'vrX' });
    expect(await migrate({ apply: true })).toBe(0);
    expect(output()).toContain('子: 作る 1 件 / すでにある 1 件');
    expect((await items().doc('b1s1').get()).data()).toEqual(pre);
    expect((await items().doc('ui').get()).data()).toEqual({
      title: '画面で作った',
      columnId: 'todo',
    });
    expect((await items().doc('vid').get()).data()).toEqual({
      title: '動画依頼',
      columnId: 'todo',
      videoRequestId: 'vrX',
    });
    expect(await ids()).toEqual([...MIGRATED, 'ui', 'vid'].sort());
    expect((await record().get()).exists).toBe(true);
  });
});

describe('戻しの処理', () => {
  it('AC-22: --rollback だけでは何も消さず、消す件数と移行の後に更新された件数を出す', async () => {
    await migrate({ apply: true });
    const before = await tree(team());
    expect(await migrate({ rollback: true })).toBe(0);
    expect(output()).toContain('消す件数: 移行のタスク 6 件 / 利用者の配下 0 件');
    expect(output()).toContain('移行の後に更新された移行のタスク: 0 件');
    expect(await tree(team())).toEqual(before);
  });

  it('AC-20・AC-23・AC-25: 移行のタスクと記録だけを消し、旧データは変えず、流し直すと同じ新タスクができる', async () => {
    const old = await oldData();
    await migrate({ apply: true });
    const first = await tree(team());
    await items()
      .doc('b1s1')
      .update({ columnId: 'todo', updatedBy: 'system', updatedAt: Timestamp.now() });
    await items()
      .doc('top')
      .set({ title: '後から', columnId: 'todo', parentId: null, ancestorIds: [] });

    expect(await migrate({ rollback: true, apply: true })).toBe(0);
    expect(output()).toContain('移行の後に更新された移行のタスク: 1 件');
    expect(await ids()).toEqual(['top']);
    expect((await record().get()).exists).toBe(false);
    expect(await oldData()).toEqual(old);

    await items().doc('top').delete();
    expect(await migrate({ apply: true })).toBe(0);
    const again = await tree(team());
    // updatedAt と記録の appliedAt だけが実行ごとに変わる
    const strip = (t: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(t).map(([p, d]) => {
          if (!/taskItems|migrations/.test(p)) return [p, d];
          const rest = Object.entries(d as Record<string, unknown>).filter(
            ([k]) => k !== 'updatedAt' && k !== 'appliedAt'
          );
          return [p, Object.fromEntries(rest)];
        })
      );
    expect(strip(again)).toEqual(strip(first));
  });

  it('AC-23-2・AC-23-3: 利用者の配下があれば既定では止め、--with-descendants で配下ごと消す', async () => {
    await setupTeam('other');
    await team('other')
      .collection('tasks')
      .doc('o1')
      .set({ title: 'o', columnId: 'todo', createdAt: CREATED });
    await migrate({ apply: true });
    await items()
      .doc('child')
      .set({ title: '子', columnId: 'todo', parentId: 'b1', ancestorIds: ['b1'] });
    await items()
      .doc('moved')
      .set({ title: '付け替え', columnId: 'todo', parentId: 't1', ancestorIds: ['t1'] });
    const before = await tree(team());

    expect(await migrate({ rollback: true, apply: true })).toBe(1);
    expect(output()).toContain(`[teams/${T}] 戻さない`);
    expect(output()).toContain(
      `利用者の配下: 2 件\n    - teams/${T}/taskItems/child\n    - teams/${T}/taskItems/moved`
    );
    expect(await tree(team())).toEqual(before);
    expect(await ids('other')).toEqual([]);
    expect((await record('other').get()).exists).toBe(false);

    expect(await migrate({ rollback: true, apply: true, withDescendants: true })).toBe(0);
    expect(await ids()).toEqual([]);
    expect((await record().get()).exists).toBe(false);
  });

  it('AC-23-4: 配下の動画依頼は dry-run で分けて出し、--with-descendants で依頼の片付けが動く。移行のタスクの依頼は残る', async () => {
    await migrate({ apply: true });
    // リリース後に作った動画依頼 A（動画のタスクを b1 の下へ）と B（サムネのタスクだけを b2 の下へ）
    const requests = team().collection('videoRequests');
    await requests
      .doc('vrA')
      .set({ taskId: 'vA', thumbnailTaskId: 'thA', thumbnailStatus: 'pending' });
    await requests
      .doc('vrB')
      .set({ taskId: 'vB', thumbnailTaskId: 'thB', thumbnailStatus: 'pending' });
    await items()
      .doc('vA')
      .set({
        title: 'A',
        columnId: 'todo',
        parentId: 'b1',
        ancestorIds: ['b1'],
        videoRequestId: 'vrA',
        thumbnailRequestId: null,
      });
    await items().doc('thA').set({
      title: 'A サムネ',
      columnId: 'todo',
      parentId: null,
      ancestorIds: [],
      videoRequestId: null,
      thumbnailRequestId: 'vrA',
    });
    await items().doc('vB').set({
      title: 'B',
      columnId: 'todo',
      parentId: null,
      ancestorIds: [],
      videoRequestId: 'vrB',
      thumbnailRequestId: null,
    });
    await items()
      .doc('thB')
      .set({
        title: 'B サムネ',
        columnId: 'todo',
        parentId: 'b2',
        ancestorIds: ['b2'],
        videoRequestId: null,
        thumbnailRequestId: 'vrB',
      });
    const before = await tree(team());

    expect(await migrate({ rollback: true })).toBe(1);
    expect(output()).toContain(
      `配下ごと消すと消える動画依頼: 1 件\n    - teams/${T}/videoRequests/vrA`
    );
    expect(output()).toContain(
      `配下ごと消すとサムネだけ外れる動画依頼: 1 件\n    - teams/${T}/videoRequests/vrB`
    );
    expect(await tree(team())).toEqual(before);

    simulateCleanupTrigger();
    expect(await migrate({ rollback: true, apply: true, withDescendants: true })).toBe(0);
    expect(await ids()).toEqual(['vB']);
    expect((await requests.doc('vrA').get()).exists).toBe(false);
    expect((await requests.doc('vrB').get()).data()).toEqual({
      taskId: 'vB',
      thumbnailTaskId: null,
      thumbnailStatus: null,
    });
    expect((await requests.doc('vrM').get()).data()).toEqual({
      taskId: 't1',
      thumbnailTaskId: 'thM',
    });
  });
});
