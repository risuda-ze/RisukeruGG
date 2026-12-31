// 保存済みの Discord の webhookUrl を消す一回性のスクリプト。引数なしは dry-run、適用は --apply。
// 適用が済んだら、テストと runbook（migration-runbook.md、実行手順もここ）の節と一緒に削除する。
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { pathToFileURL } from 'node:url';

const BATCH_SIZE = 400;
const CONFIG_PATH = /^teams\/[^/]+\/discord\/config$/;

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

/** 対象を数え、apply なら webhookUrl だけを消す。URL を知る人は誰でも投稿できるため、値は出力しない */
export async function run(db, { apply, log = console.log }) {
  log(apply ? '【適用モード】書き換えます' : '【dry-run】書き込みません（--apply で適用）');

  const snap = await db.collectionGroup('discord').get();
  const targets = snap.docs.filter(
    (doc) => CONFIG_PATH.test(doc.ref.path) && doc.get('webhookUrl') !== undefined
  );
  const used = targets.filter((doc) => doc.get('webhookUrl'));
  const webhookOnly = used.filter((doc) => !doc.get('channelId'));

  log(`対象: ${targets.length} 件`);
  log(`Webhook だけ: ${webhookOnly.length} 件`);
  log(`Bot 接続済み: ${used.length - webhookOnly.length} 件`);
  log(`空の値: ${targets.length - used.length} 件`);
  for (const doc of webhookOnly) log(`  ${doc.ref.path}`);

  if (apply) {
    for (let i = 0; i < targets.length; i += BATCH_SIZE) {
      const batch = db.batch();
      // set（merge）は、読んだ後に登録解除で消えた設定を作り直すので使わない
      for (const { ref } of targets.slice(i, i + BATCH_SIZE)) {
        batch.update(ref, { webhookUrl: FieldValue.delete() });
      }
      await batch.commit();
    }
    log(
      `${targets.length} 件を書き換えました。dry-run を流し直し、対象が 0 件であることを確かめてください`
    );
  }
  return 0;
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
