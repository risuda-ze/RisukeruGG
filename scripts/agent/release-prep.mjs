#!/usr/bin/env node
// リリースの準備に使う一覧を JSON で標準出力へ出す（読み取りだけ。PR・ブランチは作らない）。
// 前回のリリース以降 = X.Y.Z 形式のタグ v* のうち最大のもののコミット時刻より後に develop へマージされた PR（PF-024）。
// 使い方: node scripts/agent/release-prep.mjs
// gh・git の失敗、タグが無い、取りこぼしの可能性、open のリリース準備 PR が 2 件以上、version がタグより小さいときは
// JSON を出さずに非 0 で終了する
import { pathToFileURL } from 'node:url';
import { sh } from './lib.mjs';

// GitHub の検索で取得できる件数の上限。ちょうどこの件数なら取りこぼしの可能性がある
export const SEARCH_LIMIT = 1000;
export const PREP_PREFIX = 'feature/release-v';
const DEPLOY_PATHS = ['firestore.rules', 'firestore.indexes.json', 'scripts/migration-runbook.md'];
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

function parseVersion(v, what) {
  const m = SEMVER.exec(v ?? '');
  if (!m) throw new Error(`${what} の version が X.Y.Z 形式ではない: ${v}`);
  return m.slice(1).map(Number);
}

// a < b なら負、等しければ 0、a > b なら正
export function compareVersions(a, b) {
  const [x, y] = [parseVersion(a, a), parseVersion(b, b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

// X.Y.Z 形式のタグ v* のうち semver で最大のもの。無ければ null
export function latestTag(tags) {
  const valid = tags.filter((t) => t.startsWith('v') && SEMVER.test(t.slice(1)));
  return valid.reduce(
    (max, t) => (max === null || compareVersions(t.slice(1), max.slice(1)) > 0 ? t : max),
    null
  );
}

// コミット時刻（オフセット付き ISO 8601）を、検索に使う UTC の ISO 8601（秒まで）にする
export const toUtcIso = (iso) => new Date(iso).toISOString().replace(/\.\d{3}Z$/, 'Z');

// 取得件数が上限ちょうどなら取りこぼしの可能性があるため失敗にする
export function assertNotTruncated(list, what) {
  if (list.length >= SEARCH_LIMIT)
    throw new Error(
      `${what}が ${list.length} 件で取得の上限（${SEARCH_LIMIT}）に達した。取りこぼしの可能性があるため中止する`
    );
}

/** @typedef {{ number: number, title: string, labels: string[], closingIssues: number[], mergedAt: string, url: string, headRefName: string }} Pull */

// mergedAt が since より後の PR を古い順に並べ、リリース準備 PR（PF-023）を prepPulls に分ける
/** @returns {{ pulls: Pull[], prepPulls: Pull[] }} */
export function splitPulls(raw, since) {
  const t = Date.parse(since);
  const all = raw
    .filter((p) => Date.parse(p.mergedAt) > t)
    .sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt))
    .map((p) => ({
      number: p.number,
      title: p.title,
      labels: p.labels.map((l) => l.name),
      closingIssues: p.closingIssuesReferences.map((i) => i.number),
      mergedAt: p.mergedAt,
      url: p.url,
      headRefName: p.headRefName,
    }));
  const isPrep = (p) => p.headRefName.startsWith(PREP_PREFIX);
  return { pulls: all.filter((p) => !isPrep(p)), prepPulls: all.filter(isPrep) };
}

// デプロイ・移行に関わる変更ファイル
export const deployFiles = (names) =>
  names.filter((f) => DEPLOY_PATHS.includes(f) || f.startsWith('functions/'));

// run(cmd, args) は標準出力を返し、失敗したら例外を投げる
export function collect(run) {
  const git = (...a) => run('git', a);
  const gh = (...a) => JSON.parse(run('gh', a));
  const pkgVersion = (ref) => JSON.parse(git('show', `${ref}:package.json`)).version;

  git('fetch', 'origin', '--tags');
  const previousTag = latestTag(
    git('tag', '--list', 'v*')
      .split('\n')
      .map((s) => s.trim())
  );
  if (!previousTag) throw new Error('X.Y.Z 形式のタグ v* が 1 つも無い');
  const since = toUtcIso(git('log', '-1', '--format=%cI', previousTag).trim());

  const merged = gh(
    'pr',
    'list',
    '--base',
    'develop',
    '--state',
    'merged',
    '--search',
    `merged:>${since}`,
    '--limit',
    String(SEARCH_LIMIT),
    '--json',
    'number,title,labels,closingIssuesReferences,mergedAt,url,headRefName'
  );
  assertNotTruncated(merged, 'develop へマージされた PR');
  const { pulls, prepPulls } = splitPulls(merged, since);

  const open = gh(
    'pr',
    'list',
    '--base',
    'develop',
    '--state',
    'open',
    '--limit',
    String(SEARCH_LIMIT),
    '--json',
    'number,headRefName,url'
  );
  assertNotTruncated(open, 'develop への open の PR');
  const preps = open.filter((p) => p.headRefName.startsWith(PREP_PREFIX));
  if (preps.length > 1)
    throw new Error(
      `open のリリース準備 PR が ${preps.length} 件ある（${preps.map((p) => `#${p.number}`).join(', ')}）。1 件に整理してから再実行する`
    );
  const openPrepPull = preps[0]
    ? { ...preps[0], version: pkgVersion(`origin/${preps[0].headRefName}`) }
    : null;

  const openReleasePull =
    gh(
      'pr',
      'list',
      '--base',
      'main',
      '--head',
      'develop',
      '--state',
      'open',
      '--json',
      'number,url'
    )[0] ?? null;

  const developHead = git('rev-parse', 'origin/develop').trim();
  const tagVersion = previousTag.slice(1);
  const currentVersion = openPrepPull?.version ?? pkgVersion('origin/develop');
  if (compareVersions(currentVersion, tagVersion) < 0)
    throw new Error(
      `現在の version ${currentVersion} が前回のタグ ${previousTag} より小さい。package.json の version を確かめる`
    );

  return {
    previousTag,
    tagVersion,
    since,
    developHead,
    currentVersion,
    pulls,
    prepPulls,
    openPrepPull,
    openReleasePull,
    deployFiles: deployFiles(
      git('diff', '--name-only', previousTag, 'origin/develop').split('\n').filter(Boolean)
    ),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let out;
  try {
    out = collect((cmd, a) => sh(cmd, a).stdout);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
}
