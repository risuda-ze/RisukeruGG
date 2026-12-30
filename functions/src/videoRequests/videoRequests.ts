import { z } from 'zod';
import { onCall, type CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db, getAuthContext, requireMemberRole } from '../lib/validateAuth';
import {
  createVideoTaskItem,
  planTaskItemStatusChange,
  planVideoTaskItemEdit,
  videoTaskDates,
  type TaskItemActor,
} from '../taskItems/write';

import { videoRequestColumns } from './columns';

const REGION = 'asia-northeast1';
// タスクのタイトルの上限 100 文字 -「サムネイル制作: 」9 文字
const TITLE_MAX_LENGTH = 91;

interface CreateVideoRequestData {
  teamId: string;
  title: string;
  editorMemberIds?: string[];
  editorDiscordIds?: string[];
  videoType: 'long' | 'short';
  summary: string;
  projectManagementUrl: string | null;
  notes: string | null;
  titleIdea: string | null;
  startAt: string | null;
  firstDraftDueAt: string | null;
  finalPackageDueAt: string | null;
}

interface UpdateVideoRequestData extends CreateVideoRequestData {
  videoRequestId: string;
}

type DiscordUpdateTarget = 'editor' | 'thumbnail' | 'both';

interface DiscordUpdateItem {
  target: DiscordUpdateTarget;
  label: string;
  value: string;
}

function parseDate(value: string | null): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime()))
    throw new HttpsError('invalid-argument', '日付の形式が不正です');
  return parsed;
}

function sameStringArray(a: unknown, b: string[]): boolean {
  if (!Array.isArray(a) || a.length !== b.length) return false;
  return [...a].sort().every((value, index) => value === [...b].sort()[index]);
}

function sameDate(value: unknown, next: Date | null): boolean {
  if (value === null || value === undefined) return next === null;
  const current =
    value instanceof Date
      ? value
      : typeof (value as { toDate?: unknown }).toDate === 'function'
        ? (value as { toDate: () => Date }).toDate()
        : null;
  return current?.getTime() === next?.getTime();
}

function dateLabel(value: Date | null): string {
  return value ? value.toLocaleDateString('ja-JP') : '未設定';
}

async function getProgressColumnId(teamId: string, request: FirebaseFirestore.DocumentData) {
  const config = request.progressTaskColumnId
    ? null
    : await db.doc(`teams/${teamId}/settings/videoRequests`).get();
  const id = request.progressTaskColumnId ?? config?.get('progressColumnId');
  if (!id || !(await db.doc(`teams/${teamId}/taskStatuses/${id}`).get()).exists)
    throw new HttpsError(
      'failed-precondition',
      'カテゴリ設定で動画依頼の制作中列を指定してください'
    );
  return id as string;
}

/** 完了の状態（role: 'done'）のうち order が最小のもの */
async function findDoneTaskStatusId(teamId: string): Promise<string | null> {
  const statuses = await db.collection(`teams/${teamId}/taskStatuses`).get();
  const done = statuses.docs
    .filter((status) => status.get('role') === 'done')
    .sort((a, b) => (a.get('order') ?? 0) - (b.get('order') ?? 0));
  return done[0]?.id ?? null;
}

/** Callable の操作者による変更 */
function webActor(uid: string): TaskItemActor {
  return { actorId: uid, source: 'web' };
}

/** 検証前の入力。title・summary は実行時に欠けていることがある */
type UnvalidatedVideoRequestData = Omit<CreateVideoRequestData, 'title' | 'summary'> & {
  title?: string;
  summary?: string;
};
/** validateInput を通った入力。必須の文字列が入っている */
type ValidatedVideoRequestData = UnvalidatedVideoRequestData & {
  title: string;
  summary: string;
  projectManagementUrl: string;
  titleIdea: string;
};

function validateInput(
  input: UnvalidatedVideoRequestData
): asserts input is ValidatedVideoRequestData {
  if (!input.teamId || !input.title?.trim() || !input.summary?.trim()) {
    throw new HttpsError('invalid-argument', '必須項目が不足しています');
  }
  if (input.title.trim().length > TITLE_MAX_LENGTH) {
    throw new HttpsError(
      'invalid-argument',
      `タイトルは${TITLE_MAX_LENGTH}文字以内で入力してください`
    );
  }
  if (!input.projectManagementUrl?.trim() || !input.titleIdea?.trim()) {
    throw new HttpsError('invalid-argument', 'プロマネのリンクとタイトル案（仮）は必須です');
  }
  try {
    const url = new URL(input.projectManagementUrl);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('protocol');
  } catch {
    throw new HttpsError(
      'invalid-argument',
      'プロマネのリンクは http:// または https:// で入力してください'
    );
  }
  if (input.editorDiscordIds !== undefined) {
    const ids = input.editorDiscordIds;
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.some((id) => typeof id !== 'string' || !/^\d{17,20}$/.test(id))
    ) {
      throw new HttpsError(
        'invalid-argument',
        'DiscordユーザーIDを17〜20桁の半角数字で入力してください'
      );
    }
  } else if (!Array.isArray(input.editorMemberIds) || input.editorMemberIds.length === 0) {
    throw new HttpsError('invalid-argument', '担当編集者を1名以上選択してください');
  }
  if (!input.firstDraftDueAt || !input.finalPackageDueAt) {
    throw new HttpsError('invalid-argument', '初稿納期と完パケ納期を入力してください');
  }
  const start = parseDate(input.startAt);
  const firstDraft = parseDate(input.firstDraftDueAt);
  const finalPackage = parseDate(input.finalPackageDueAt);
  if (start && firstDraft && firstDraft < start) {
    throw new HttpsError('invalid-argument', '初稿納期は編集開始日以降の日付を指定してください');
  }
  if (start && finalPackage && finalPackage < start) {
    throw new HttpsError('invalid-argument', '完パケ納期は編集開始日以降の日付を指定してください');
  }
  if (firstDraft && finalPackage && firstDraft > finalPackage) {
    throw new HttpsError('invalid-argument', '完パケ納期は初稿納期以降の日付を指定してください');
  }
}

async function getEditorsInTransaction(
  tx: FirebaseFirestore.Transaction,
  teamId: string,
  editorMemberIds: string[]
): Promise<string[]> {
  const ids = [...new Set(editorMemberIds)];
  const editorDocs = await Promise.all(
    ids.map((memberId) => tx.get(db.doc(`teams/${teamId}/members/${memberId}`)))
  );
  const cachedDiscordIds: string[] = [];
  for (const member of editorDocs) {
    const data = member.data();
    if (!member.exists || !data)
      throw new HttpsError('not-found', '選択した担当編集者がチームに見つかりません');
    if (!data.discordUserId && !data.discordUsername) {
      throw new HttpsError(
        'failed-precondition',
        '担当編集者のDiscordユーザー名が未登録です。チーム管理で登録してください'
      );
    }
    if (typeof data.discordUserId === 'string') cachedDiscordIds.push(data.discordUserId);
  }
  return [...new Set(cachedDiscordIds)];
}

const discordId = z.string().regex(/^\d{17,20}$/);
const routeSettings = z.object({
  editorChannelId: discordId,
  thumbnailChannelId: z.union([discordId, z.literal('')]).default(''),
  thumbnailLongIds: z.array(discordId).default([]),
  thumbnailShortIds: z.array(discordId).default([]),
  editorChannels: z.record(discordId, discordId).default({}),
});

export const createVideoRequest = onCall(
  { region: REGION },
  async (request: CallableRequest<CreateVideoRequestData>) => {
    const input = request.data;
    validateInput(input);
    const ctx = await getAuthContext(request, input.teamId);
    requireMemberRole(ctx);
    const videoRequestRef = db.collection(`teams/${input.teamId}/videoRequests`).doc();
    const taskItems = db.collection(`teams/${input.teamId}/taskItems`);
    const taskRef = taskItems.doc();
    const thumbnailTask = taskItems.doc();
    const now = FieldValue.serverTimestamp();
    await db.runTransaction(async (tx) => {
      const config = (await tx.get(db.doc(`teams/${input.teamId}/settings/videoRequests`))).data();
      if (!config)
        throw new HttpsError('failed-precondition', 'カテゴリ設定で動画依頼の列を指定してください');
      const binding = await tx.get(db.doc(`teams/${input.teamId}/discord/config`));
      const routing = routeSettings.safeParse(config.routing);
      if (
        !binding.get('guildId') ||
        !routing.success ||
        (config.createThumbnailTask && !routing.data.thumbnailChannelId)
      ) {
        throw new HttpsError(
          'failed-precondition',
          'Discordサーバーを連携し、カテゴリ設定で動画依頼の送信先を保存してください'
        );
      }
      const mapping = videoRequestColumns(config);
      if (!mapping)
        throw new HttpsError('failed-precondition', '動画依頼の3つの列を設定してください');
      const { pendingColumnId, progressColumnId, reviewColumnId } = mapping;
      const ids = [pendingColumnId, progressColumnId, reviewColumnId];
      const columns = await Promise.all(
        ids.map((id) => tx.get(db.doc(`teams/${input.teamId}/taskStatuses/${id}`)))
      );
      if (columns.some((col) => !col.exists || col.get('role') === 'done'))
        throw new HttpsError('failed-precondition', '動画依頼の列設定を確認してください');
      const editorMemberIds = input.editorDiscordIds ? [] : [...new Set(input.editorMemberIds)];
      const editorDiscordIds = input.editorDiscordIds
        ? [...new Set(input.editorDiscordIds)]
        : await getEditorsInTransaction(tx, input.teamId, editorMemberIds);
      const finalPackageDueAt = parseDate(input.finalPackageDueAt);
      if (!finalPackageDueAt)
        throw new HttpsError('invalid-argument', '初稿納期と完パケ納期を入力してください');
      const dates = videoTaskDates(parseDate(input.startAt), finalPackageDueAt);
      createVideoTaskItem(tx, input.teamId, taskRef.id, ctx.uid, {
        title: `動画依頼: ${input.title.trim()}`,
        columnId: pendingColumnId,
        description: input.summary.trim(),
        dates,
        videoRequestId: videoRequestRef.id,
        thumbnailRequestId: null,
      });
      if (config.createThumbnailTask)
        createVideoTaskItem(tx, input.teamId, thumbnailTask.id, ctx.uid, {
          title: `サムネイル制作: ${input.title.trim()}`,
          columnId: pendingColumnId,
          description: null,
          dates,
          videoRequestId: null,
          thumbnailRequestId: videoRequestRef.id,
        });
      tx.set(videoRequestRef, {
        discordTransport: 'integrated',
        discordRouting: { ...routing.data, guildId: binding.get('guildId') },
        thumbnailTaskId: config.createThumbnailTask ? thumbnailTask.id : null,
        thumbnailStatus: config.createThumbnailTask ? 'pending_discord' : null,
        teamId: input.teamId,
        title: input.title.trim(),
        editorMemberIds,
        editorDiscordIds,
        videoType: input.videoType === 'short' ? 'short' : 'long',
        summary: input.summary.trim(),
        projectManagementUrl: input.projectManagementUrl.trim(),
        notes: input.notes === '' ? null : (input.notes ?? null),
        titleIdea: input.titleIdea.trim(),
        startAt: parseDate(input.startAt),
        firstDraftDueAt: parseDate(input.firstDraftDueAt),
        finalPackageDueAt: parseDate(input.finalPackageDueAt),
        memberResourceUrls: [],
        deliveryUrls: [],
        status: 'pending_discord',
        taskId: taskRef.id,
        progressTaskColumnId: progressColumnId,
        taskColumnId: pendingColumnId,
        reviewTaskColumnId: reviewColumnId,
        discord: {
          status: 'bot_queued',
          editorThreadIds: [],
          editorThreadUrls: [],
          editorThreadChannels: [],
          editorThreadPostedChannels: [],
          thumbnailThreadId: null,
          thumbnailThreadUrl: null,
          thumbnailThreadPosted: false,
          expectedThreadCount: null,
          error: null,
        },
        createdBy: ctx.uid,
        createdAt: now,
        updatedAt: now,
      });
    });
    return { videoRequestId: videoRequestRef.id, taskId: taskRef.id };
  }
);

export const updateVideoRequest = onCall(
  { region: REGION },
  async (request: CallableRequest<UpdateVideoRequestData>) => {
    const input = request.data;
    if (!input.videoRequestId)
      throw new HttpsError('invalid-argument', '動画依頼が指定されていません');
    validateInput(input);
    const ctx = await getAuthContext(request, input.teamId);
    requireMemberRole(ctx);
    const requestRef = db.doc(`teams/${input.teamId}/videoRequests/${input.videoRequestId}`);
    const now = FieldValue.serverTimestamp();
    await db.runTransaction(async (tx) => {
      const current = await tx.get(requestRef);
      const currentData = current.data();
      if (!current.exists || !currentData)
        throw new HttpsError('not-found', '動画依頼が見つかりません');
      const editorMemberIds = input.editorDiscordIds ? [] : [...new Set(input.editorMemberIds)];
      const editorDiscordIds = input.editorDiscordIds
        ? [...new Set(input.editorDiscordIds)]
        : await getEditorsInTransaction(tx, input.teamId, editorMemberIds);
      const discord = currentData.discord as { status?: string } | undefined;
      if (currentData.discordTransport === 'integrated' && discord?.status === 'creating')
        throw new HttpsError(
          'failed-precondition',
          'Discord送信中です。送信完了後に編集してください'
        );
      const next = {
        title: input.title.trim(),
        editorMemberIds,
        editorDiscordIds,
        videoType: input.videoType === 'short' ? 'short' : 'long',
        summary: input.summary.trim(),
        projectManagementUrl: input.projectManagementUrl.trim(),
        notes: input.notes === '' ? null : (input.notes ?? null),
        titleIdea: input.titleIdea.trim(),
        startAt: parseDate(input.startAt),
        firstDraftDueAt: parseDate(input.firstDraftDueAt),
        finalPackageDueAt: parseDate(input.finalPackageDueAt),
        updatedAt: now,
      };
      const changes: DiscordUpdateItem[] = [];
      const addChange = (target: DiscordUpdateTarget, label: string, value: string) =>
        changes.push({ target, label, value });
      if (currentData.title !== next.title) addChange('both', 'タイトル', next.title);
      if (
        !sameStringArray(currentData.editorDiscordIds ?? [], next.editorDiscordIds) ||
        (next.editorMemberIds.length > 0 &&
          !sameStringArray(currentData.editorMemberIds, next.editorMemberIds))
      ) {
        addChange(
          'editor',
          '担当編集者',
          next.editorDiscordIds.length
            ? next.editorDiscordIds.map((id) => `<@${id}>`).join(' ')
            : '担当編集者を変更しました'
        );
      }
      if (currentData.videoType !== next.videoType)
        addChange('editor', '動画の種類', next.videoType === 'short' ? 'ショート動画' : '横動画');
      if (currentData.summary !== next.summary) addChange('editor', '編集内容', next.summary);
      if (currentData.projectManagementUrl !== next.projectManagementUrl)
        addChange('editor', 'プロマネ', next.projectManagementUrl);
      if (currentData.notes !== next.notes)
        addChange('editor', '共有事項', next.notes ?? '（なし）');
      if (currentData.titleIdea !== next.titleIdea)
        addChange('thumbnail', 'タイトル案（仮）', next.titleIdea);
      if (!sameDate(currentData.startAt, next.startAt))
        addChange('editor', '編集開始日', dateLabel(next.startAt));
      if (!sameDate(currentData.firstDraftDueAt, next.firstDraftDueAt))
        addChange('editor', '初稿納期', dateLabel(next.firstDraftDueAt));
      if (!sameDate(currentData.finalPackageDueAt, next.finalPackageDueAt))
        addChange('both', '完パケ納期', dateLabel(next.finalPackageDueAt));
      // タスクの読み込みを、依頼への書き込みより先に済ませる
      if (!next.finalPackageDueAt)
        throw new HttpsError('invalid-argument', '初稿納期と完パケ納期を入力してください');
      const dates = videoTaskDates(next.startAt, next.finalPackageDueAt);
      const applyThumbnailTask = currentData.thumbnailTaskId
        ? await planVideoTaskItemEdit(
            tx,
            input.teamId,
            currentData.thumbnailTaskId,
            { title: `サムネイル制作: ${next.title}`, dates },
            webActor(ctx.uid)
          )
        : null;
      const applyTask = currentData.taskId
        ? await planVideoTaskItemEdit(
            tx,
            input.teamId,
            currentData.taskId,
            { title: `動画依頼: ${next.title}`, description: next.summary, dates },
            webActor(ctx.uid)
          )
        : null;
      tx.update(requestRef, next);
      applyThumbnailTask?.();
      applyTask?.();
      if (discord?.status === 'created' && changes.length > 0) {
        tx.set(requestRef.collection('discordEvents').doc(), {
          type: 'request_updated',
          status: 'bot_queued',
          changes,
          createdBy: ctx.uid,
          createdAt: now,
          updatedAt: now,
        });
      }
    });
  }
);

export const retryVideoRequestDiscord = onCall(
  { region: REGION },
  async (request: CallableRequest<{ teamId: string; videoRequestId: string }>) => {
    const { teamId, videoRequestId } = request.data;
    if (!teamId || !videoRequestId)
      throw new HttpsError('invalid-argument', '動画依頼が指定されていません');
    const ctx = await getAuthContext(request, teamId);
    requireMemberRole(ctx);
    const ref = db.doc(`teams/${teamId}/videoRequests/${videoRequestId}`);
    const now = FieldValue.serverTimestamp();
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.data();
      if (!snap.exists || !data) throw new HttpsError('not-found', '動画依頼が見つかりません');
      if (data.discordTransport !== 'integrated' || data.discord?.status !== 'failed')
        throw new HttpsError('failed-precondition', 'Discord再送信の対象ではありません');
      tx.update(ref, {
        'discord.status': 'bot_queued',
        'discord.error': null,
        updatedAt: now,
      });
      tx.set(ref.collection('discordEvents').doc(), {
        type: 'request_retry',
        status: 'bot_queued',
        createdBy: ctx.uid,
        createdAt: now,
        updatedAt: now,
      });
    });
  }
);

export const reviewThumbnail = onCall(
  { region: REGION },
  async (
    request: CallableRequest<{
      teamId: string;
      videoRequestId: string;
      /** 外部入力のため任意の文字列が届く。下で approve / revise だけを通す */
      action: string;
      message?: string;
    }>
  ) => {
    const { teamId, videoRequestId, action } = request.data;
    const ctx = await getAuthContext(request, teamId);
    requireMemberRole(ctx);
    const message = request.data.message?.trim();
    if (action !== 'approve' && (action !== 'revise' || !message || message.length > 1500))
      throw new HttpsError('invalid-argument', '修正内容を入力してください');
    const ref = db.doc(`teams/${teamId}/videoRequests/${videoRequestId}`);
    const now = FieldValue.serverTimestamp();
    await db.runTransaction(async (tx) => {
      const data = (await tx.get(ref)).data();
      if (
        !data?.thumbnailTaskId ||
        (data.thumbnailStatus !== 'review_requested' &&
          !(action === 'approve' && data.thumbnailStatus === 'in_progress'))
      ) {
        throw new HttpsError('failed-precondition', '現在のサムネの状態ではこの操作はできません');
      }
      const columnId =
        action === 'approve'
          ? await findDoneTaskStatusId(teamId)
          : await getProgressColumnId(teamId, data);
      if (!columnId) throw new HttpsError('failed-precondition', '移動先の列を設定してください');
      const applyTask = await planTaskItemStatusChange(
        tx,
        teamId,
        data.thumbnailTaskId,
        columnId,
        webActor(ctx.uid)
      );
      tx.update(ref, {
        thumbnailStatus: action === 'approve' ? 'completed' : 'in_progress',
        updatedAt: now,
      });
      applyTask();
      tx.set(ref.collection('discordEvents').doc(), {
        type: action === 'approve' ? 'thumbnail_approved' : 'thumbnail_revision',
        message: message ?? '',
        status: 'bot_queued',
        createdBy: ctx.uid,
        createdAt: now,
        updatedAt: now,
      });
    });
  }
);

export const requestVideoRevision = onCall(
  { region: REGION },
  async (
    request: CallableRequest<{ teamId: string; videoRequestId: string; message?: string }>
  ) => {
    const { teamId, videoRequestId, message } = request.data;
    if (!teamId || !videoRequestId || !message?.trim())
      throw new HttpsError('invalid-argument', '必須項目が不足しています');
    const ctx = await getAuthContext(request, teamId);
    requireMemberRole(ctx);
    const ref = db.doc(`teams/${teamId}/videoRequests/${videoRequestId}`);
    const snap = await ref.get();
    const current = snap.data();
    if (!snap.exists || !current) throw new HttpsError('not-found', '動画依頼が見つかりません');
    const progressColumnId = await getProgressColumnId(teamId, current);
    const event = ref.collection('discordEvents').doc();
    const now = FieldValue.serverTimestamp();
    await db.runTransaction(async (tx) => {
      const latest = (await tx.get(ref)).data();
      if (latest?.status !== 'review_requested' || latest.discord?.status !== 'created')
        throw new HttpsError('failed-precondition', '納品確認待ちの依頼だけ修正できます');
      const taskId = latest.taskId as string | undefined;
      const applyTask =
        taskId && progressColumnId
          ? await planTaskItemStatusChange(tx, teamId, taskId, progressColumnId, webActor(ctx.uid))
          : null;
      tx.update(ref, { status: 'in_progress', updatedAt: now });
      applyTask?.();
      tx.set(event, {
        type: 'revision_requested',
        message: message.trim(),
        status: 'bot_queued',
        createdBy: ctx.uid,
        createdAt: now,
        updatedAt: now,
      });
    });
  }
);

export const approveVideoRequest = onCall(
  { region: REGION },
  async (request: CallableRequest<{ teamId: string; videoRequestId: string }>) => {
    const { teamId, videoRequestId } = request.data;
    const ctx = await getAuthContext(request, teamId);
    requireMemberRole(ctx);
    const ref = db.doc(`teams/${teamId}/videoRequests/${videoRequestId}`);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError('not-found', '動画依頼が見つかりません');
    const doneColumnId = await findDoneTaskStatusId(teamId);
    if (!doneColumnId)
      throw new HttpsError('failed-precondition', '完了のタスク状態が見つかりません');
    const event = ref.collection('discordEvents').doc();
    const now = FieldValue.serverTimestamp();
    await db.runTransaction(async (tx) => {
      const latest = (await tx.get(ref)).data();
      if (latest?.status !== 'review_requested' || latest.discord?.status !== 'created')
        throw new HttpsError('failed-precondition', '納品確認待ちの依頼だけ承認できます');
      const latestTaskId = latest.taskId as string | undefined;
      const applyTask = latestTaskId
        ? await planTaskItemStatusChange(tx, teamId, latestTaskId, doneColumnId, webActor(ctx.uid))
        : null;
      tx.update(ref, { status: 'completed', updatedAt: now });
      applyTask?.();
      tx.set(event, {
        type: 'approved',
        status: 'bot_queued',
        createdBy: ctx.uid,
        createdAt: now,
        updatedAt: now,
      });
    });
  }
);

/** メンバーがプロジェクトファイル・素材などのメンバー共有資料のURLを追加する。納品状態は変更しない。 */
export const addVideoMemberResourceUrl = onCall(
  { region: REGION },
  async (request: CallableRequest<{ teamId: string; videoRequestId: string; url?: string }>) => {
    const { teamId, videoRequestId, url } = request.data;
    if (!teamId || !videoRequestId || !url?.trim()) {
      throw new HttpsError('invalid-argument', '共有資料のURLを入力してください');
    }
    let deliveryUrl: URL;
    try {
      deliveryUrl = new URL(url.trim());
      if (!['http:', 'https:'].includes(deliveryUrl.protocol)) throw new Error('protocol');
    } catch {
      throw new HttpsError(
        'invalid-argument',
        '共有資料のURLは http:// または https:// で入力してください'
      );
    }
    const ctx = await getAuthContext(request, teamId);
    requireMemberRole(ctx);
    const ref = db.doc(`teams/${teamId}/videoRequests/${videoRequestId}`);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError('not-found', '動画依頼が見つかりません');
    const now = FieldValue.serverTimestamp();
    await db.runTransaction(async (tx) => {
      tx.update(ref, {
        memberResourceUrls: FieldValue.arrayUnion(deliveryUrl.toString()),
        updatedAt: now,
      });
    });
  }
);
