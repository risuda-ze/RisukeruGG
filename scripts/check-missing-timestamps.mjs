#!/usr/bin/env node

/**
 * タスク・変更の記録・動画依頼の日時の欠損を検査する（読み取りだけ）
 *
 * 前提: FIREBASE_SERVICE_ACCOUNT_KEY にサービスアカウント JSON を文字列で設定する
 * 使い方: node scripts/check-missing-timestamps.mjs
 * 終了コード: 欠損が 0 件なら 0、1 件以上なら 1
 */

import { pathToFileURL } from 'node:url';
import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const TARGETS = {
  taskItems: ['createdAt', 'updatedAt'],
  taskItemEvents: ['createdAt'],
  videoRequests: ['createdAt', 'updatedAt'],
};

/** @param {import('firebase-admin/firestore').Firestore} db */
export async function checkMissingTimestamps(db) {
  const counts = {};
  const missing = [];
  for (const [name, fields] of Object.entries(TARGETS)) {
    const snap = await db
      .collectionGroup(name)
      .select(...fields)
      .get();
    const before = missing.length;
    for (const doc of snap.docs) {
      for (const field of fields) {
        // src/lib/taskItems/convert.ts と同じ判定（.mjs から src/ は import できない）
        if (typeof doc.get(field)?.toDate !== 'function') {
          missing.push({ path: doc.ref.path, field });
        }
      }
    }
    counts[name] = { read: snap.size, missing: missing.length - before };
  }
  return { counts, missing, exitCode: missing.length === 0 ? 0 : 1 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const key = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (!key) throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY 環境変数が設定されていません。');
  const serviceAccount = JSON.parse(key);
  initializeApp({ credential: cert(serviceAccount) });

  const { counts, missing, exitCode } = await checkMissingTimestamps(getFirestore());
  // 検査結果を PR に残すとき、どのプロジェクトを読んだかが分かるようにする
  console.log(`プロジェクト: ${serviceAccount.project_id}`);
  for (const [name, count] of Object.entries(counts)) {
    console.log(`${name}: 読んだ件数 ${count.read} / 欠損 ${count.missing}`);
  }
  for (const { path, field } of missing) console.log(`欠損: ${path} ${field}`);
  process.exitCode = exitCode;
}
