/**
 * 旧データ（tasks・briefs・steps）→ 新タスク（taskItems）の移行の計画。Firestore に触らない純粋な関数だけを置く。
 * 変更仕様: docs/変更仕様/task-items-migration.md（移行の対応表・移行スクリプトの動き・戻しの処理）
 *
 * 入力のドキュメントは { id, data }（data は Firestore の値のまま。Timestamp は toDate を持つ値）。
 * 日の境界は JST（+09:00 固定）で決め、実行する端末の時刻帯に依らない（src/lib/taskItems/dates.ts と同じ規則）。
 * 本番適用後にテストと一緒に削除する（scripts/migration-runbook.md の方針）。
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
/** TaskItem の配下の上限 */
const MAX_DESCENDANTS = 200;
const TITLE_MAX = 100;
const DESCRIPTION_MAX = 2000;

const BRIEF_STATUS_LABELS = {
  planning: '準備中',
  in_progress: '進行中',
  published: '公開済み',
  archived: 'アーカイブ',
};
const STEP_STATUSES = new Set(['waiting', 'ready', 'in_progress', 'done', 'skipped']);
const DONE_STEP_STATUSES = new Set(['done', 'skipped']);

export function isTimestamp(v) {
  return typeof v === 'object' && v !== null && typeof v.toDate === 'function';
}

/** その日時を含む JST の日の 00:00:00 */
export function startOfDayJst(d) {
  return new Date(Math.floor((d.getTime() + JST_OFFSET_MS) / DAY_MS) * DAY_MS - JST_OFFSET_MS);
}

function addDays(d, days) {
  return new Date(d.getTime() + days * DAY_MS);
}

/** ミリ秒だけを 0 に切り捨てる（操作層の normalizeDates と同じ） */
function truncateMs(d) {
  return new Date(Math.floor(d.getTime() / 1000) * 1000);
}

function allDayOf(d) {
  const start = startOfDayJst(d);
  return { startAt: start, dueAt: addDays(start, 1), allDay: true };
}

const pad = (n) => String(n).padStart(2, '0');

/** JST の yyyy/MM/dd（withTime なら yyyy/MM/dd HH:mm） */
function formatJst(d, withTime) {
  const j = new Date(d.getTime() + JST_OFFSET_MS);
  const day = `${j.getUTCFullYear()}/${pad(j.getUTCMonth() + 1)}/${pad(j.getUTCDate())}`;
  return withTime ? `${day} ${pad(j.getUTCHours())}:${pad(j.getUTCMinutes())}` : day;
}

function toDate(v) {
  return v instanceof Date ? v : v.toDate();
}

function isEmptyValue(v) {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
}

/** 説明への追記の値。日付の型（date）は日だけ、それ以外の Timestamp は時刻まで書く */
export function formatFieldValue(value, type) {
  if (type === 'date') {
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value))
      return value.replaceAll('-', '/');
    if (isTimestamp(value) || value instanceof Date) return formatJst(toDate(value), false);
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  if (isTimestamp(value) || value instanceof Date) return formatJst(toDate(value), true);
  return JSON.stringify(value);
}

/** 定義の順に値のある項目、続けて定義に無いキーを昇順に `{ラベル}: {値}` で並べる */
function fieldLines(defs, fields) {
  const values = fields && typeof fields === 'object' ? fields : {};
  const defined = Array.isArray(defs) ? defs : [];
  const lines = [];
  for (const def of defined) {
    if (!isEmptyValue(values[def.key]))
      lines.push(`${def.label}: ${formatFieldValue(values[def.key], def.type)}`);
  }
  const definedKeys = new Set(defined.map((d) => d.key));
  for (const key of Object.keys(values).sort()) {
    if (!definedKeys.has(key) && !isEmptyValue(values[key]))
      lines.push(`${key}: ${formatFieldValue(values[key], undefined)}`);
  }
  return lines;
}

/** 元の説明の後ろに「移行前の項目」を足す。足す行が無ければ元のまま（無ければ null） */
function appendDescription(original, lines) {
  const base = typeof original === 'string' && original !== '' ? original : null;
  if (lines.length === 0) return base;
  const block = ['【移行前の項目】', ...lines].join('\n');
  return base ? `${base}\n\n${block}` : block;
}

function byOrderThenId(a, b) {
  const ao = typeof a.data.order === 'number' ? a.data.order : 0;
  const bo = typeof b.data.order === 'number' ? b.data.order : 0;
  return ao - bo || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** order が最小の状態と、完了の状態（role: 'done'）のうち order が最小のもの */
export function pickStatuses(statuses) {
  const sorted = [...statuses].sort(byOrderThenId);
  return {
    firstId: sorted[0]?.id ?? null,
    doneId: sorted.find((s) => s.data.role === 'done')?.id ?? null,
  };
}

/**
 * チーム 1 つ分の旧データから、作る新タスクと「要確認」を計算する。
 * @param {{
 *   teamId: string,
 *   tasks: Array<{ id: string, data: Record<string, unknown> }>,
 *   briefs: Array<{ id: string, data: Record<string, unknown>, steps: Array<{ id: string, data: Record<string, unknown> }> }>,
 *   statuses: Array<{ id: string, data: Record<string, unknown> }>,
 *   categoryIds: string[],
 *   members: Array<{ id: string, data: Record<string, unknown> }>,
 *   updatedAt: unknown,
 * }} input updatedAt は新タスクの updatedAt に書く値（移行の時刻。チームの移行の記録の appliedAt と同じ）
 * @returns {{
 *   skipReasons: string[],
 *   items: Array<{ kind: 'task' | 'parent' | 'child', id: string, parentId: string | null, data: Record<string, any> }>,
 *   review: Array<{ path: string, reason: string }>,
 * }}
 */
export function planTeam(input) {
  const { teamId, tasks, briefs, statuses, categoryIds, members, updatedAt } = input;
  const base = `teams/${teamId}`;
  const review = [];
  const skipReasons = [];
  const items = [];

  // 移さない条件
  const seen = new Map();
  const note = (id, path) => {
    if (seen.has(id)) skipReasons.push(`ID の重なり: ${seen.get(id)} と ${path}`);
    else seen.set(id, path);
  };
  for (const t of tasks) note(t.id, `${base}/tasks/${t.id}`);
  for (const b of briefs) note(b.id, `${base}/briefs/${b.id}`);
  for (const b of briefs)
    for (const s of b.steps) note(s.id, `${base}/briefs/${b.id}/steps/${s.id}`);
  for (const b of briefs) {
    if (b.steps.length > MAX_DESCENDANTS)
      skipReasons.push(
        `工程が ${MAX_DESCENDANTS} 件を超える: ${base}/briefs/${b.id}（${b.steps.length} 件）`
      );
  }
  // タイトルは新タスクの必須項目で、対応表に代わりの値が無い。書き込みで落ちる前に、dry-run で止める
  const noTitle = (doc, path) => {
    if (typeof doc.data.title !== 'string' || doc.data.title === '')
      skipReasons.push(`タイトルが無い: ${path}`);
  };
  for (const t of tasks) noTitle(t, `${base}/tasks/${t.id}`);
  for (const b of briefs) noTitle(b, `${base}/briefs/${b.id}`);
  for (const b of briefs)
    for (const s of b.steps) noTitle(s, `${base}/briefs/${b.id}/steps/${s.id}`);
  const { firstId, doneId } = pickStatuses(statuses);
  if (!firstId && (tasks.length > 0 || briefs.length > 0)) skipReasons.push('状態が 0 個');
  if (skipReasons.length > 0) return { skipReasons, items: [], review: [] };

  const memberNames = new Map(members.map((m) => [m.id, m.data.displayName]));
  const categorySet = new Set(categoryIds);
  const statusSet = new Set(statuses.map((s) => s.id));

  /** 読めない日時は無いものとして扱い、「要確認」に出す（仮決定 8） */
  const readTimestamp = (value, path, label) => {
    if (value === undefined || value === null) return null;
    if (isTimestamp(value)) return value.toDate();
    review.push({
      path,
      reason: `${label} が日時でない（${JSON.stringify(value)}）。日時なしで移す`,
    });
    return null;
  };
  const readCreatedAt = (value, path) => {
    if (isTimestamp(value)) return value;
    review.push({ path, reason: 'createdAt が日時でない。null で移す' });
    return null;
  };
  const readAssignee = (value, path) => {
    if (typeof value !== 'string' || value === '') return null;
    if (memberNames.has(value)) return value;
    review.push({ path, reason: `担当者 ${value} が所属者でない。担当なしで移す` });
    return null;
  };
  const checkLimits = (data, path) => {
    if (typeof data.title === 'string' && data.title.length > TITLE_MAX)
      review.push({
        path,
        reason: `タイトルが ${TITLE_MAX} 文字を超える（${data.title.length} 文字）`,
      });
    if (typeof data.description === 'string' && data.description.length > DESCRIPTION_MAX)
      review.push({
        path,
        reason: `説明が ${DESCRIPTION_MAX} 文字を超える（${data.description.length} 文字）`,
      });
  };
  const common = (createdBy, createdAt) => ({
    playbookId: null,
    playbookVersion: null,
    linkedScheduleId: null,
    discord: null,
    videoRequestId: null,
    thumbnailRequestId: null,
    createdBy,
    createdAt,
    updatedBy: 'system',
    updatedAt,
  });

  // 旧タスク → 単発タスク
  for (const t of tasks) {
    const d = t.data;
    const path = `${base}/tasks/${t.id}`;
    let columnId = d.columnId;
    if (!statusSet.has(columnId)) {
      review.push({ path, reason: `状態 ${String(columnId)} がチームに無い。先頭の状態で移す` });
      columnId = firstId;
    }
    let categoryId = typeof d.categoryId === 'string' && d.categoryId !== '' ? d.categoryId : null;
    if (categoryId && !categorySet.has(categoryId)) {
      review.push({ path, reason: `カテゴリ ${categoryId} がチームに無い。カテゴリなしで移す` });
      categoryId = null;
    }
    const due = readTimestamp(d.dueDate, path, 'dueDate');
    let range = { startAt: null, dueAt: null, allDay: false };
    if (due && d.dueDateAllDay === false)
      range = { startAt: startOfDayJst(due), dueAt: truncateMs(due), allDay: false };
    else if (due) range = allDayOf(due);
    const data = {
      ...common(
        typeof d.createdBy === 'string' ? d.createdBy : 'system',
        readCreatedAt(d.createdAt, path)
      ),
      title: d.title,
      columnId,
      categoryId,
      description: typeof d.description === 'string' ? d.description : null,
      assigneeId: readAssignee(d.assigneeId, path),
      ...range,
      parentId: null,
      ancestorIds: [],
      order: 0,
      linkedScheduleId: typeof d.linkedScheduleId === 'string' ? d.linkedScheduleId : null,
      videoRequestId: typeof d.videoRequestId === 'string' ? d.videoRequestId : null,
      thumbnailRequestId: typeof d.thumbnailRequestId === 'string' ? d.thumbnailRequestId : null,
    };
    checkLimits(data, path);
    items.push({ kind: 'task', id: t.id, parentId: null, data });
  }

  // ブリーフ → 親タスク、工程 → 子タスク
  for (const b of briefs) {
    const d = b.data;
    const path = `${base}/briefs/${b.id}`;
    const steps = [...b.steps].sort(byOrderThenId);
    const children = steps.map((s, i) => {
      const sd = s.data;
      const spath = `${path}/steps/${s.id}`;
      const lines = [];
      const dependsOn = Array.isArray(sd.dependsOn) ? sd.dependsOn : [];
      if (dependsOn.length > 0) {
        const titles = dependsOn.map(
          (key) => steps.find((x) => x.data.key === key)?.data.title ?? key
        );
        lines.push(`先行工程: ${titles.join('、')}`);
      }
      lines.push(...fieldLines(sd.requiredFields, sd.fields));
      const finished = DONE_STEP_STATUSES.has(sd.status);
      if (!STEP_STATUSES.has(sd.status))
        review.push({
          path: spath,
          reason: `状態 ${JSON.stringify(sd.status ?? null)} が工程の状態でない。完了でないものとして移す`,
        });
      if (sd.status === 'skipped') lines.push('旧状態: スキップ');
      else if (sd.status === 'done' && !doneId) lines.push('旧状態: 完了');
      if (finished && !doneId)
        review.push({ path: spath, reason: '完了の状態がチームに無い。先頭の状態で移す' });
      const due = readTimestamp(sd.dueDate, spath, 'dueDate');
      const data = {
        ...common(
          typeof sd.createdBy === 'string'
            ? sd.createdBy
            : typeof d.createdBy === 'string'
              ? d.createdBy
              : 'system',
          readCreatedAt(sd.createdAt, spath)
        ),
        title: sd.title,
        columnId: finished && doneId ? doneId : firstId,
        categoryId: null,
        description: appendDescription(null, lines),
        assigneeId: readAssignee(sd.assigneeId, spath),
        ...(due ? allDayOf(due) : { startAt: null, dueAt: null, allDay: false }),
        parentId: b.id,
        ancestorIds: [b.id],
        order: (i + 1) * 1000,
      };
      checkLimits(data, spath);
      return { kind: 'child', id: s.id, parentId: b.id, data };
    });
    const publishAt = readTimestamp(d.publishAt, path, 'publishAt');
    let range = publishAt ? allDayOf(publishAt) : null;
    for (const c of children) {
      if (!c.data.startAt) continue;
      // 子はすべて終日のため、日の範囲を合わせるだけで親が子を含む
      range = range
        ? {
            startAt: c.data.startAt < range.startAt ? c.data.startAt : range.startAt,
            dueAt: c.data.dueAt > range.dueAt ? c.data.dueAt : range.dueAt,
            allDay: true,
          }
        : { startAt: c.data.startAt, dueAt: c.data.dueAt, allDay: true };
    }

    const lines = [];
    if (publishAt) lines.push(`公開予定日: ${formatJst(publishAt, false)}`);
    const statusLabel = Object.hasOwn(BRIEF_STATUS_LABELS, d.status)
      ? BRIEF_STATUS_LABELS[d.status]
      : null;
    if (!statusLabel)
      review.push({
        path,
        reason: `状態 ${JSON.stringify(d.status ?? null)} がブリーフの状態でない。説明に「不明」と書く`,
      });
    lines.push(`ブリーフの状態: ${statusLabel ?? '不明'}`);
    const performerIds = Array.isArray(d.performerIds) ? d.performerIds : [];
    if (performerIds.length > 0)
      lines.push(
        `出演者: ${performerIds.map((id) => memberNames.get(id) ?? '元メンバー').join('、')}`
      );
    lines.push(...fieldLines(d.headerFields, d.fields));

    const allFinished =
      steps.length > 0 &&
      doneId !== null &&
      steps.every((s) => DONE_STEP_STATUSES.has(s.data.status));
    let discord = null;
    if (d.discord && typeof d.discord === 'object') {
      const { threadId, summaryMessageId, channelId } = d.discord;
      if (typeof threadId === 'string' && threadId && typeof channelId === 'string' && channelId)
        discord = {
          threadId,
          summaryMessageId:
            typeof summaryMessageId === 'string' && summaryMessageId ? summaryMessageId : null,
          channelId,
        };
      // スレッドを特定できない値は引き継がない（仮決定 13 の代替案と同じ null）
      else review.push({ path, reason: 'discord に threadId か channelId が無い。引き継がない' });
    }
    const data = {
      ...common(
        typeof d.createdBy === 'string' ? d.createdBy : 'system',
        readCreatedAt(d.createdAt, path)
      ),
      title: d.title,
      columnId: allFinished ? doneId : firstId,
      categoryId: null,
      description: appendDescription(null, lines),
      assigneeId: null,
      ...(range ?? { startAt: null, dueAt: null, allDay: false }),
      parentId: null,
      ancestorIds: [],
      order: 0,
      playbookId: typeof d.playbookId === 'string' ? d.playbookId : null,
      playbookVersion: typeof d.playbookVersion === 'number' ? d.playbookVersion : null,
      linkedScheduleId: typeof d.linkedScheduleId === 'string' ? d.linkedScheduleId : null,
      discord,
    };
    checkLimits(data, path);
    items.push({ kind: 'parent', id: b.id, parentId: null, data }, ...children);
  }

  return { skipReasons, items, review };
}

function isAfter(value, appliedAt) {
  return isTimestamp(value) && toDate(value).getTime() > toDate(appliedAt).getTime();
}

/**
 * 移行済みのチームについて、移行の後に変わった旧データと、消された旧データの候補を出す（移行スクリプトの動き 2.1）。
 * @param {{
 *   appliedAt: unknown,
 *   oldDocs: Array<{ path: string, id: string, data: Record<string, unknown> }>,
 *   items: Array<{ path: string, id: string, data: Record<string, unknown> }>,
 * }} input
 */
export function planMigratedCheck({ appliedAt, oldDocs, items }) {
  const changed = [];
  const unknown = [];
  for (const doc of oldDocs) {
    if (!isTimestamp(doc.data.updatedAt) && !isTimestamp(doc.data.createdAt))
      unknown.push(doc.path);
    else if (isAfter(doc.data.updatedAt, appliedAt) || isAfter(doc.data.createdAt, appliedAt))
      changed.push(doc.path);
  }
  const oldIds = new Set(oldDocs.map((d) => d.id));
  const deletedCandidates = items
    .filter(
      (i) =>
        !oldIds.has(i.id) && isTimestamp(i.data.createdAt) && !isAfter(i.data.createdAt, appliedAt)
    )
    .map((i) => i.path);
  return { changed, unknown, deletedCandidates };
}

/** 1 回の書き込みに入れる件数（Firestore の上限 500 未満） */
export const WRITE_CHUNK = 400;

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * 戻しの処理の計画（チーム 1 つ分）。
 * writes は順に 1 回ずつ書き込む。2 項目（動画依頼の ID）を null にする更新を先に置き、
 * 削除とは同じ書き込みに入れない（削除をきっかけに動く片付けのトリガーが、削除前の値を見るため。仮決定 17）。
 * @param {{
 *   teamId: string,
 *   record: { appliedAt: unknown } | null,
 *   oldIds: Iterable<string>,
 *   items: Array<{ id: string, data: Record<string, unknown> }>,
 *   withDescendants: boolean,
 * }} input
 */
export function planRollback({ teamId, record, oldIds, items, withDescendants }) {
  const base = `teams/${teamId}`;
  const old = new Set(oldIds);
  const migrated = items.filter((i) => old.has(i.id));
  const migratedIds = new Set(migrated.map((i) => i.id));
  const descendants = items.filter(
    (i) =>
      !migratedIds.has(i.id) &&
      Array.isArray(i.data.ancestorIds) &&
      i.data.ancestorIds.some((a) => migratedIds.has(a))
  );

  const deletedRequests = new Set();
  for (const d of descendants)
    if (d.data.videoRequestId) deletedRequests.add(d.data.videoRequestId);
  const detachedRequests = new Set();
  for (const d of descendants) {
    const id = d.data.thumbnailRequestId;
    if (id && !deletedRequests.has(id)) detachedRequests.add(id);
  }
  const requestPath = (id) => `${base}/videoRequests/${id}`;

  const updatedAfterMigration = record
    ? migrated.filter((i) => isAfter(i.data.updatedAt, record.appliedAt)).length
    : null;
  const blocked = descendants.length > 0 && !withDescendants;
  const itemPath = (id) => `${base}/taskItems/${id}`;

  /** @type {Array<Array<{ op: 'update' | 'delete', path: string, data?: Record<string, null> }>>} */
  const writes = [];
  if (!blocked) {
    const updates = migrated
      .filter((i) => i.data.videoRequestId || i.data.thumbnailRequestId)
      .map((i) => ({
        op: 'update',
        path: itemPath(i.id),
        data: { videoRequestId: null, thumbnailRequestId: null },
      }));
    const deletes = [...migrated, ...(withDescendants ? descendants : [])].map((i) => ({
      op: 'delete',
      path: itemPath(i.id),
    }));
    if (record) deletes.push({ op: 'delete', path: `${base}/migrations/taskItems` });
    writes.push(...chunk(updates, WRITE_CHUNK), ...chunk(deletes, WRITE_CHUNK));
  }

  return {
    blocked,
    migratedPaths: migrated.map((i) => itemPath(i.id)),
    descendantPaths: descendants.map((i) => itemPath(i.id)),
    deletedRequestPaths: [...deletedRequests].map(requestPath),
    detachedRequestPaths: [...detachedRequests].map(requestPath),
    updatedAfterMigration,
    writes,
  };
}
