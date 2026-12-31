// 旧タスク構造のデータ（teams/*/tasks・briefs とその配下、teams/*/migrations）を消す一回性のスクリプト。
// 引数なしは dry-run、適用は --apply。
// 適用が済んだら、テストと runbook（migration-runbook.md、実行手順もここ）の節と一緒に削除する。
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { pathToFileURL } from 'node:url';

// この順に消す。移行の記録を先に消すと、途中で失敗して流し直したときに「記録が無い」と判定して残りを消せない
const COLLECTIONS = ['tasks', 'briefs', 'migrations'];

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

/** コレクションと配下の件数を counts に足す。親のドキュメントが無く配下だけ残るものも辿る */
async function countDocs(db, collection, label, counts) {
  const refs = await collection.listDocuments();
  if (refs.length === 0) return;
  const snaps = await db.getAll(...refs);
  counts[label] = (counts[label] ?? 0) + snaps.filter((s) => s.exists).length;
  for (const ref of refs) {
    for (const sub of await ref.listCollections()) {
      await countDocs(db, sub, `${label}/${sub.id}`, counts);
    }
  }
}

const total = (counts) => Object.values(counts).reduce((sum, n) => sum + n, 0);
const breakdown = (counts) =>
  Object.entries(counts)
    .map(([label, n]) => `${label} ${n} 件`)
    .join(' / ');

/** 対象を数え、apply なら消す。タイトルなどの中身は出力しない */
export async function run(db, { apply, log = console.log }) {
  log(apply ? '【適用モード】削除します' : '【dry-run】削除しません（--apply で適用）');

  const sum = {};
  let teams = 0;
  let blocked = 0;
  // listDocuments は、解散してチームのドキュメントが無く配下だけ残るチームも返す
  for (const teamRef of await db.collection('teams').listDocuments()) {
    const counts = {};
    for (const name of COLLECTIONS) {
      await countDocs(db, teamRef.collection(name), name, counts);
    }
    if (total(counts) === 0) continue;

    const { exists } = await teamRef.get();
    const hasOldData = Object.keys(counts).some((label) => !label.startsWith('migrations'));
    const record = await teamRef.collection('migrations').doc('taskItems').get();
    // 移行の記録が無いチームは、旧データが唯一の実物
    if (exists && hasOldData && !record.get('appliedAt')) {
      blocked += 1;
      log(`[${teamRef.path}] 移行の記録が無いため消さない: ${breakdown(counts)}`);
      continue;
    }

    log(
      `[${teamRef.path}]${exists ? '' : ' 解散したチーム（ドキュメント無し）'}: ${breakdown(counts)}`
    );
    teams += 1;
    for (const [label, n] of Object.entries(counts)) sum[label] = (sum[label] ?? 0) + n;
    if (apply) {
      for (const name of COLLECTIONS) await db.recursiveDelete(teamRef.collection(name));
    }
  }

  log(`対象: ${total(sum)} 件（チーム ${teams} 件）`);
  if (total(sum) > 0) log(`内訳: ${breakdown(sum)}`);
  if (blocked > 0) log(`移行の記録が無いため消さないチーム: ${blocked} 件`);
  if (apply) log('削除が終わりました。dry-run を流し直し、対象が 0 件であることを確かめてください');
  return blocked > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const unknown = argv.filter((a) => a !== '--apply');
  if (unknown.length > 0) {
    console.error(`知らない引数: ${unknown.join(' ')}`);
    process.exitCode = 1;
  } else {
    run(getAdminDb(), { apply: argv.includes('--apply') })
      .then((code) => {
        process.exitCode = code;
      })
      .catch((error) => {
        console.error(error);
        process.exitCode = 1;
      });
  }
}
