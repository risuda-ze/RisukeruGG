// push 前検証（pnpm verify）。静的検査とテストに合格したら、そのときのファイルの内容を記録する。
// AGENT_VERIFY_REUSE=1（guard が push のときに付ける）なら、合格したときと同じ内容の検証を省く
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sh } from './lib.mjs';

const gitPath = (name) => resolve(sh('git', ['rev-parse', '--git-path', name]).stdout.trim());
const RECORD = gitPath('agent-verified');

/**
 * 今のファイル（未コミット・未追跡を含む。.gitignore の対象は除く）の内容を表す値。コミットの前後で同じ値になる。
 * 索引のコピーに足して計算するので、本物の索引は変わらない
 * ponytail: .env.local など git 管理外の違いは見ない。その差で落ちるものは CI が止める
 */
function contentId() {
  const index = gitPath(`agent-verify-index-${process.pid}`);
  const env = { ...process.env, GIT_INDEX_FILE: index };
  try {
    if (existsSync(gitPath('index'))) copyFileSync(gitPath('index'), index);
    sh('git', ['add', '-A', '--', ':/'], { env });
    return `${sh('git', ['write-tree'], { env }).stdout.trim()} node=${process.version}`;
  } finally {
    rmSync(index, { force: true });
  }
}

const before = contentId();
if (
  process.env.AGENT_VERIFY_REUSE === '1' &&
  existsSync(RECORD) &&
  readFileSync(RECORD, 'utf8') === before
) {
  console.log('同じ内容で合格済みのため、検証を省く');
  process.exit(0);
}

// 同時に走らせても 1 割ほどしか縮まず、負荷でテストが時間切れになりやすいので、順に走らせる
const r = spawnSync('pnpm check:static && pnpm test', { shell: true, stdio: 'inherit' });
if (r.status !== 0) process.exit(1);

// 検証中にファイルが変わったら、合格した内容が分からないので記録しない
if (contentId() === before) writeFileSync(RECORD, before);
else
  console.log('検証中にファイルが変わったため、合格を記録しない（push のときにもう一度検証する）');
