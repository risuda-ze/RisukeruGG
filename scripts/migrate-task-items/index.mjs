#!/usr/bin/env node

/**
 * 旧データ（tasks・briefs・steps）を新タスク（taskItems）へ移す一回性の移行スクリプト（v0.2.4）
 *
 * 変更仕様: docs/変更仕様/task-items-migration.md（移行の対応表・移行スクリプトの動き・戻しの処理）
 * 手順: scripts/migration-runbook.md の「migrate-task-items」
 *
 * - 旧タスク → 単発タスク、ブリーフ → 親タスク、工程 → 子タスク。ID は旧データと同じ
 * - チームごとに移し、済んだら teams/{teamId}/migrations/taskItems に記録を書く。記録のあるチームは飛ばす
 * - 旧データは読むだけで変えない。taskItemEvents は書かない（Discord への投稿・通知を起こさない）
 * - --rollback: 旧データと同じ ID の新タスクと移行の記録を消す。動画依頼の ID 2 項目を null にする更新を先に書き、
 *   済んでから別の書き込みで消す。利用者の配下があるチームは、--with-descendants が無ければ止める
 *
 * 前提:
 * - FIREBASE_SERVICE_ACCOUNT_KEY にサービスアカウント JSON を文字列で設定する
 *   （Emulator に向ける場合は FIRESTORE_EMULATOR_HOST を設定する。キーは不要）
 * - 既定は dry-run。書き込むのは --apply を付けたときだけ。同時に 2 つ流さない
 *
 * 使い方:
 *   node scripts/migrate-task-items/index.mjs                                   # 移行の dry-run
 *   node scripts/migrate-task-items/index.mjs --apply                           # 移行
 *   node scripts/migrate-task-items/index.mjs --rollback                        # 戻しの dry-run
 *   node scripts/migrate-task-items/index.mjs --rollback --apply                # 戻し
 *   node scripts/migrate-task-items/index.mjs --rollback --apply --with-descendants  # 利用者の配下ごと戻す（戻し方 B だけ）
 *
 * 本番適用が完了したら、このスクリプトとテストはリポジトリから削除する（scripts/migration-runbook.md の方針）。
 */

import { pathToFileURL } from 'node:url';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { planMigratedCheck, planRollback, planTeam, WRITE_CHUNK } from './plan.mjs';

function getAdminDb() {
  if (getApps().length === 0) {
    if (process.env.FIRESTORE_EMULATOR_HOST) {
      const projectId = process.env.GCLOUD_PROJECT ?? 'demo-risukeru';
      // 本番の鍵を入れたシェルに Emulator の設定が残っていても気づけるよう、目立たせる
      console.log(
        `!!!!! 接続先: Emulator（FIRESTORE_EMULATOR_HOST=${process.env.FIRESTORE_EMULATOR_HOST}、プロジェクト ${projectId}）。本番には書き込まない !!!!!`
      );
      initializeApp({ projectId });
    } else {
      const serviceAccountKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
      if (!serviceAccountKey) {
        throw new Error(
          'FIREBASE_SERVICE_ACCOUNT_KEY 環境変数が設定されていません。' +
            ' サービスアカウント JSON を文字列で設定してください。'
        );
      }
      const serviceAccount = JSON.parse(serviceAccountKey);
      console.log(`接続先: 本番（プロジェクト ${serviceAccount.project_id}）`);
      initializeApp({ credential: cert(serviceAccount) });
    }
  }
  return getFirestore();
}

const docs = (snap) => snap.docs.map((d) => ({ id: d.id, path: d.ref.path, data: d.data() }));

/** チームの旧データ（tasks・briefs・各ブリーフの steps） */
async function readOldData(teamRef) {
  const tasks = docs(await teamRef.collection('tasks').get());
  const briefs = [];
  for (const b of docs(await teamRef.collection('briefs').get())) {
    const steps = docs(await teamRef.collection('briefs').doc(b.id).collection('steps').get());
    briefs.push({ ...b, steps });
  }
  return { tasks, briefs };
}

/** チームのドキュメントがあるチームと、ドキュメントが無く配下だけが残るチーム */
async function listTeams(db) {
  const refs = await db.collection('teams').listDocuments();
  const snaps = refs.length > 0 ? await db.getAll(...refs) : [];
  return {
    teams: snaps.filter((s) => s.exists).map((s) => s.ref),
    orphans: snaps.filter((s) => !s.exists).map((s) => s.ref),
  };
}

function printPaths(log, label, paths) {
  log(`  ${label}: ${paths.length} 件`);
  for (const p of paths) log(`    - ${p}`);
}

const KIND_LABELS = { task: '単発', parent: '親', child: '子' };

async function migrateTeam(db, teamRef, { apply, now, log }) {
  const recordRef = teamRef.collection('migrations').doc('taskItems');
  const record = await recordRef.get();
  const { tasks, briefs } = await readOldData(teamRef);

  if (record.exists) {
    log(
      `\n[${teamRef.path}] 移行済み（記録の appliedAt: ${record.get('appliedAt').toDate().toISOString()}）`
    );
    const check = planMigratedCheck({
      appliedAt: record.get('appliedAt'),
      oldDocs: [...tasks, ...briefs, ...briefs.flatMap((b) => b.steps)],
      items: docs(await teamRef.collection('taskItems').get()),
    });
    printPaths(log, '移行の後に変わった旧データ', check.changed);
    printPaths(
      log,
      '移行の後に変わったか不明な旧データ（updatedAt・createdAt が日時でない）',
      check.unknown
    );
    printPaths(log, '消された旧データの候補', check.deletedCandidates);
    return { status: 'migrated' };
  }

  const [statuses, categories, members] = await Promise.all(
    ['taskStatuses', 'categories', 'members'].map(async (c) =>
      docs(await teamRef.collection(c).get())
    )
  );
  const plan = planTeam({
    teamId: teamRef.id,
    tasks,
    briefs,
    statuses,
    categoryIds: categories.map((c) => c.id),
    members,
    updatedAt: now,
  });

  if (plan.skipReasons.length > 0) {
    log(`\n[${teamRef.path}] 移さない`);
    for (const r of plan.skipReasons) log(`  - ${r}`);
    return { status: 'skipped' };
  }

  const items = teamRef.collection('taskItems');
  const refs = plan.items.map((i) => items.doc(i.id));
  const existing = new Set(
    (refs.length > 0 ? await db.getAll(...refs) : []).filter((s) => s.exists).map((s) => s.id)
  );
  const toCreate = plan.items.filter((i) => !existing.has(i.id));

  const counts = {};
  for (const kind of Object.keys(KIND_LABELS)) {
    const all = plan.items.filter((i) => i.kind === kind);
    const create = all.filter((i) => !existing.has(i.id)).length;
    counts[kind] = { create, exists: all.length - create };
  }
  log(`\n[${teamRef.path}]`);
  for (const [kind, label] of Object.entries(KIND_LABELS))
    log(`  ${label}: 作る ${counts[kind].create} 件 / すでにある ${counts[kind].exists} 件`);
  log(`  要確認: ${plan.review.length} 件`);
  for (const r of plan.review) log(`    - ${r.path}: ${r.reason}`);

  if (apply) {
    // 旧タスクは 400 件ずつ、ブリーフは親と子を 1 回にまとめる（親だけ・子だけを残さない）。作成なので上書きしない
    const singles = toCreate.filter((i) => i.kind === 'task');
    const groups = [];
    for (let i = 0; i < singles.length; i += WRITE_CHUNK)
      groups.push(singles.slice(i, i + WRITE_CHUNK));
    for (const b of briefs) {
      const group = toCreate.filter((i) => i.id === b.id || i.parentId === b.id);
      if (group.length > 0) groups.push(group);
    }
    for (const group of groups) {
      const batch = db.batch();
      for (const i of group) batch.create(items.doc(i.id), i.data);
      await batch.commit();
    }
    await recordRef.create({
      appliedAt: now,
      counts: {
        tasks: tasks.length,
        briefs: briefs.length,
        steps: briefs.reduce((n, b) => n + b.steps.length, 0),
      },
    });
    log('  移行の記録を書きました');
  }
  return { status: 'planned', counts, review: plan.review.length };
}

async function rollbackTeam(db, teamRef, { apply, withDescendants, log }) {
  const record = await teamRef.collection('migrations').doc('taskItems').get();
  const { tasks, briefs } = await readOldData(teamRef);
  const oldIds = [...tasks, ...briefs, ...briefs.flatMap((b) => b.steps)].map((d) => d.id);
  const plan = planRollback({
    teamId: teamRef.id,
    record: record.exists ? { appliedAt: record.get('appliedAt') } : null,
    oldIds,
    items: docs(await teamRef.collection('taskItems').get()),
    withDescendants,
  });

  log(
    `\n[${teamRef.path}]${plan.blocked ? ' 戻さない（利用者の配下がある。--with-descendants で配下ごと消す）' : ''}`
  );
  log(
    `  消す件数: 移行のタスク ${plan.migratedPaths.length} 件 / 利用者の配下 ${plan.descendantPaths.length} 件`
  );
  log(
    `  移行の後に更新された移行のタスク: ${plan.updatedAfterMigration ?? '不明（移行の記録が無い）'}${plan.updatedAfterMigration === null ? '' : ' 件'}`
  );
  log(`  移行の記録: ${record.exists ? 'あり（消す）' : 'なし'}`);
  if (plan.descendantPaths.length > 0) {
    printPaths(log, '利用者の配下', plan.descendantPaths);
    printPaths(log, '配下ごと消すと消える動画依頼', plan.deletedRequestPaths);
    printPaths(log, '配下ごと消すとサムネだけ外れる動画依頼', plan.detachedRequestPaths);
  }

  if (apply && !plan.blocked) {
    // 書き込みは計画の順に 1 回ずつ（更新が済んでから削除）
    for (const ops of plan.writes) {
      const batch = db.batch();
      for (const op of ops) {
        if (op.op === 'update') batch.update(db.doc(op.path), op.data);
        else batch.delete(db.doc(op.path));
      }
      await batch.commit();
    }
    log('  消しました');
  }
  return { status: plan.blocked ? 'blocked' : 'rolledBack' };
}

/**
 * 移行・戻しの処理を流す。終了コード（0 か 1）を返す。
 * @param {import('firebase-admin/firestore').Firestore} db
 * @param {{ apply: boolean, rollback: boolean, withDescendants: boolean, log?: (line: string) => void }} options
 */
export async function run(db, { apply, rollback, withDescendants, log = console.log }) {
  // 1 回の実行の開始時刻。新タスクの updatedAt と移行の記録の appliedAt に同じ値を書く（仮決定 32）
  const now = Timestamp.now();
  log(
    `${rollback ? '【戻しの処理】' : '【移行】'}${apply ? '書き込みます' : 'dry-run（書き込みません。--apply で適用）'}${withDescendants ? '（--with-descendants）' : ''}`
  );
  const { teams, orphans } = await listTeams(db);
  let exitCode = 0;

  if (rollback) {
    let blocked = 0;
    for (const teamRef of teams) {
      const r = await rollbackTeam(db, teamRef, { apply, withDescendants, log });
      if (r.status === 'blocked') blocked += 1;
    }
    log(`\n合計: チーム ${teams.length} 件 / 戻さない ${blocked} 件`);
    if (blocked > 0) exitCode = 1;
    return exitCode;
  }

  const total = { migrated: 0, skipped: 0, task: 0, parent: 0, child: 0, review: 0 };
  for (const teamRef of teams) {
    const r = await migrateTeam(db, teamRef, { apply, now, log });
    if (r.status === 'migrated') total.migrated += 1;
    else if (r.status === 'skipped') total.skipped += 1;
    else {
      for (const kind of Object.keys(KIND_LABELS)) total[kind] += r.counts[kind].create;
      total.review += r.review;
    }
  }
  // 解散したチームの残りは移さない（仮決定 16）
  for (const ref of orphans) {
    const { tasks, briefs } = await readOldData(ref);
    const steps = briefs.reduce((n, b) => n + b.steps.length, 0);
    if (tasks.length + briefs.length > 0)
      log(
        `\n[${ref.path}] チームのドキュメントが無いため移さない（旧タスク ${tasks.length} 件 / ブリーフ ${briefs.length} 件 / 工程 ${steps} 件）`
      );
  }
  log(
    `\n合計: チーム ${teams.length} 件（移行済み ${total.migrated} / 移さない ${total.skipped}）` +
      ` / 作る 単発 ${total.task} 件・親 ${total.parent} 件・子 ${total.child} 件 / 要確認 ${total.review} 件`
  );
  if (total.skipped > 0) exitCode = 1;
  return exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const known = new Set(['--apply', '--rollback', '--with-descendants']);
  const unknown = argv.filter((a) => !known.has(a));
  if (unknown.length > 0) {
    console.error(`知らない引数: ${unknown.join(' ')}`);
    process.exitCode = 1;
  } else if (argv.includes('--with-descendants') && !argv.includes('--rollback')) {
    console.error('--with-descendants は --rollback と一緒に使う');
    process.exitCode = 1;
  } else {
    run(getAdminDb(), {
      apply: argv.includes('--apply'),
      rollback: argv.includes('--rollback'),
      withDescendants: argv.includes('--with-descendants'),
    })
      .then((code) => {
        process.exitCode = code;
      })
      .catch((error) => {
        // 書き込みに失敗したチームは記録を書かずに止める。流し直すと、まだ無い新タスクだけを作って続きから処理する
        console.error('\n失敗しました（失敗したチームの移行の記録は書いていません）:');
        console.error(error);
        process.exitCode = 1;
      });
  }
}
