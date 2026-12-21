#!/usr/bin/env node

/**
 * 動画依頼の ownerResourceUrls を memberResourceUrls へ移す一回性の移行スクリプト
 *
 * 変更仕様: docs/変更仕様/member-resource-urls.md の「移行」
 * 手順: scripts/migration-runbook.md の「migrate-member-resource-urls」
 *
 * 対象: teams/{teamId}/videoRequests/{id} のうち ownerResourceUrls を持つもの（ドキュメントごとに 1 回の update）
 *   空でない配列 -> memberResourceUrls へ arrayUnion で足し、ownerResourceUrls を消す
 *   空の配列     -> ownerResourceUrls を消すだけ
 *   配列でない値 -> 書き換えずにパスと値を出し、終了コード 1
 * arrayUnion を使うのは、デプロイから移行までの間に新しい callable で足された URL を消さず、重複させないため。
 *
 * 前提:
 * - FIREBASE_SERVICE_ACCOUNT_KEY にサービスアカウント JSON を文字列で設定する
 *   （Emulator に向ける場合は FIRESTORE_EMULATOR_HOST を設定する。キーは不要）
 * - 既定は dry-run。書き込むのは --apply を付けたときだけ。同時に 2 つ流さない
 *
 * 使い方:
 *   node scripts/migrate-member-resource-urls.mjs            # dry-run
 *   node scripts/migrate-member-resource-urls.mjs --apply    # 移行
 *
 * 本番適用が完了したら、このスクリプトとテストはリポジトリから削除する（scripts/migration-runbook.md の方針）。
 */

import { pathToFileURL } from 'node:url';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

/** Firestore のバッチ書き込み上限（500）未満に抑える */
const BATCH_SIZE = 400;
const VIDEO_REQUEST_PATH = /^teams\/[^/]+\/videoRequests\/[^/]+$/;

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

/** 移行を計画し、apply なら書き込む。終了コード（配列でない値があれば 1）を返す */
export async function run(db, { apply, log = console.log }) {
  log(apply ? '【適用モード】書き換えます' : '【dry-run】書き込みません（--apply で適用）');

  const snap = await db.collectionGroup('videoRequests').get();
  const updates = [];
  const invalid = [];
  let movedUrls = 0;
  let deleteOnly = 0;
  for (const doc of snap.docs) {
    if (!VIDEO_REQUEST_PATH.test(doc.ref.path)) continue;
    const old = doc.get('ownerResourceUrls');
    if (old === undefined) continue;
    if (!Array.isArray(old)) {
      invalid.push(doc);
    } else if (old.length === 0) {
      deleteOnly++;
      updates.push({ ref: doc.ref, data: { ownerResourceUrls: FieldValue.delete() } });
    } else {
      movedUrls += old.length;
      updates.push({
        ref: doc.ref,
        data: {
          memberResourceUrls: FieldValue.arrayUnion(...old),
          ownerResourceUrls: FieldValue.delete(),
        },
      });
    }
  }

  log(`対象: ${updates.length + invalid.length} 件`);
  log(`移す URL: ${movedUrls} 件`);
  log(`旧項目だけ消す: ${deleteOnly} 件`);
  log(`配列でない（書き換えません）: ${invalid.length} 件`);
  for (const d of invalid) log(`  ${d.ref.path}: ${JSON.stringify(d.get('ownerResourceUrls'))}`);

  if (apply) {
    for (let i = 0; i < updates.length; i += BATCH_SIZE) {
      const batch = db.batch();
      for (const { ref, data } of updates.slice(i, i + BATCH_SIZE)) batch.update(ref, data);
      await batch.commit();
    }
    log(
      `${updates.length} 件を書き換えました。dry-run を流し直し、対象が 0 件であることを確かめてください`
    );
  }
  return invalid.length > 0 ? 1 : 0;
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
