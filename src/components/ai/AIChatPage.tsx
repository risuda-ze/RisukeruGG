'use client';

import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { format } from 'date-fns';
import { ja } from 'date-fns/locale';
import { useAIChatStore } from '@/stores/aiChat';
import type { ChatMessage, Proposal, ProposalStatus } from '@/stores/aiChat';
import { useAuthStore } from '@/stores/auth';
import { CATEGORY_LOAD_ERROR, useCategoryStore } from '@/stores/categories';
import { useTaskStatusesStore } from '@/stores/taskStatuses';
import { useTaskItemRootTitles } from '@/hooks/useTaskItemRootTitles';
import { useTeamList } from '@/hooks/useTeamList';
import { subscribeTeamAiSettings, EMPTY_AI_SETTINGS } from '@/lib/repositories/aiSettings';
import { createSchedule, subscribeSchedules } from '@/lib/repositories/schedules';
import { fetchTaskItemsInStatuses, firestoreTaskItemsPort } from '@/lib/repositories/taskItems';
import { createCollabSession, subscribeCollabSessions } from '@/lib/repositories/collabs';
import { canRegisterProposals } from '@/lib/ai/proposalPermission';
import {
  extractProposals,
  parseProposalDateTime,
  stripProposalBlocks,
} from '@/lib/ai/parseProposal';
import { toAiScheduleContext } from '@/lib/ai/scheduleContext';
import { TaskItemOperationError } from '@/lib/taskItems/operations';
import {
  AI_TASK_CONTEXT_LIMIT,
  buildAiTaskContext,
  registerTaskProposal,
  registerTaskUpdateProposal,
  toAiTaskSummary,
  type AiTaskLookups,
} from '@/lib/ai/taskItemProposals';
import { doneStatusIds, dueDayOf, sortByDue } from '@/lib/taskItems/list';
import type { TeamAiSettings } from '@/types/entities';
import type { TaskItem } from '@/types/taskItems';
import { Icon } from '@/components/ui/Icon';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Pressable } from '@/components/ui/Pressable';

// ── 定数 ───────────────────────────────────────────────────────

const PROPOSAL_OPEN = '%%PROPOSAL%%';
const PROPOSAL_BLOCK_REGEX = /%%PROPOSAL%%[\s\S]*?%%\/PROPOSAL%%/g;

const UNREADABLE_PROPOSAL =
  '❌ 読み取れなかった提案があるよ。その分は登録できないから、もう一度頼んでね。';

/** ユーザーが確認の意思を示すパターン */
const CONFIRM_PATTERN =
  /^(ok|OK|おk|はい|いいよ|それで|うん|いいね|大丈夫|確定|登録して|お願い|yes|よし|そうして|おねがい)[\!！。\s]*$/i;

const TYPE_LABELS: Record<string, string> = {
  schedule: 'スケジュール',
  task: 'タスク',
  collab: 'コラボ調整',
  task_update: 'タスク更新',
};
const TYPE_ICONS: Record<string, string> = {
  schedule: 'event',
  task: 'task_alt',
  collab: 'handshake',
  task_update: 'edit_note',
};
const TYPE_ROUTES: Record<string, string> = {
  schedule: '/schedule',
  task: '/gantt/list',
  collab: '/collabs',
  task_update: '/gantt/list',
};

/** task_update の changes フィールドの表示ラベル */
const CHANGE_FIELD_LABELS: Record<string, string> = {
  title: 'タイトル',
  description: '詳細',
  dueDate: '期限',
  assigneeName: '担当',
  columnName: 'ステータス',
  categoryName: 'カテゴリ',
};

/** task_update の差分表示用: 対象タスクの現在値 */
export interface TaskCurrentSummary {
  title: string;
  description: string | null;
  dueDate: string | null;
  assigneeName: string | null;
  columnName: string | null;
  categoryName: string | null;
}

/** 入力欄の例示チップ */
const EXAMPLE_CHIPS = [
  { label: '🗓️ 予定確認', text: '来週の予定を教えて' },
  { label: '📅 配信登録', text: '来週の配信スケジュールを入れたい' },
  { label: '✅ タスク追加', text: '動画編集をタスクに追加して' },
  { label: '🤝 コラボ調整', text: 'コラボ配信の日程調整がしたい' },
];

// ── ヘルパー関数 ─────────────────────────────────────────────

/**
 * 応答を、会話に出す本文・検査に通った提案・読み取れない提案の有無に分ける（AI-011）。
 * 読み取れないブロックと閉じていないブロックの文字列は、本文に残さない
 */
function parseProposalFromContent(content: string): {
  text: string;
  proposals: Proposal[];
  hasUnreadable: boolean;
} {
  const proposals = extractProposals(content);
  const blockCount = content.match(PROPOSAL_BLOCK_REGEX)?.length ?? 0;
  const stripped = stripProposalBlocks(content);
  const unclosedAt = stripped.indexOf(PROPOSAL_OPEN);
  return {
    text: unclosedAt === -1 ? stripped : stripped.slice(0, unclosedAt).trim(),
    proposals,
    hasUnreadable: blockCount > proposals.length || unclosedAt !== -1,
  };
}

function formatDateTimeDisplay(iso: string): string {
  try {
    return format(new Date(iso), 'M月d日(E) HH:mm', { locale: ja });
  } catch {
    return iso;
  }
}

// ── 提案カード ─────────────────────────────────────────────────

interface ProposalCardProps {
  proposals: Proposal[];
  status: ProposalStatus;
  /** まだ登録していない提案の件数。カードの提案の先頭から、これを除いた件数が登録済み */
  pendingCount: number;
  /** 登録・更新できるか。スタッフはタスク・コラボの提案を登録できない */
  canRegister: boolean;
  /** 応答待ちの間は登録を始めない（AI-012） */
  isAwaitingReply: boolean;
  onConfirm: () => void;
  onReject: () => void;
  /** task_update の差分表示用: taskId から現在値を引く（見つからなければ null） */
  resolveTask: (taskId: string) => TaskCurrentSummary | null;
}

/** task_update 提案の変更前 → 変更後の差分表示 */
function TaskUpdateDiff({
  proposal,
  current,
}: {
  proposal: Proposal;
  current: TaskCurrentSummary | null;
}) {
  const changes = proposal.changes ?? {};
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[14px] font-medium text-text">
        {current?.title ?? '（タスクが見つかりません）'}
      </p>
      {(Object.entries(changes) as Array<[string, string | null | undefined]>)
        .filter(([, v]) => v !== undefined)
        .map(([field, newValue]) => {
          const oldValue = current?.[field as keyof TaskCurrentSummary] ?? null;
          // 詳細（長文）はブロック表示、それ以外は「旧 → 新」の1行表示
          if (field === 'description' && newValue !== null) {
            return (
              <div key={field} className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-text-muted">
                  {CHANGE_FIELD_LABELS[field]}（変更後）
                </span>
                <p className="text-[12px] text-text whitespace-pre-wrap bg-surface border border-border rounded-[10px] px-3 py-2 max-h-[160px] overflow-y-auto">
                  {newValue}
                </p>
              </div>
            );
          }
          // 旧値が長文（詳細の削除等）の場合は切り詰めて表示
          const oldDisplay =
            oldValue && oldValue.length > 60 ? `${oldValue.slice(0, 60)}…` : oldValue;
          return (
            <p key={field} className="text-[12px] text-text-muted">
              {CHANGE_FIELD_LABELS[field] ?? field}:{' '}
              <span className="line-through opacity-60">{oldDisplay ?? 'なし'}</span>
              {' → '}
              {/* null は「値を外す」操作 */}
              <span className="text-text font-medium">{newValue ?? 'なし'}</span>
            </p>
          );
        })}
    </div>
  );
}

function ProposalItemDetail({
  proposal,
  resolveTask,
}: {
  proposal: Proposal;
  resolveTask: (taskId: string) => TaskCurrentSummary | null;
}) {
  if (proposal.type === 'task_update') {
    return (
      <TaskUpdateDiff
        proposal={proposal}
        current={proposal.taskId ? resolveTask(proposal.taskId) : null}
      />
    );
  }
  return (
    <div className="flex flex-col gap-0.5">
      <p className="text-[14px] font-medium text-text">{proposal.title}</p>
      {proposal.type === 'schedule' && (
        <p className="text-[12px] text-text-muted">
          {proposal.startAt ? formatDateTimeDisplay(proposal.startAt) : ''}
          {proposal.endAt ? ` 〜 ${format(new Date(proposal.endAt), 'HH:mm')}` : ''}
        </p>
      )}
      {proposal.type === 'task' && (
        <p className="text-[12px] text-text-muted">
          {[proposal.columnName, proposal.assigneeName, proposal.dueDate]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {proposal.type === 'collab' && proposal.partnerName && (
        <p className="text-[12px] text-text-muted">相手: {proposal.partnerName}</p>
      )}
    </div>
  );
}

function ProposalCard({
  proposals,
  status,
  pendingCount,
  canRegister,
  isAwaitingReply,
  onConfirm,
  onReject,
  resolveTask,
}: ProposalCardProps) {
  const first = proposals[0] as (typeof proposals)[number] | undefined;
  if (!first) return null;
  const isMultiple = proposals.length > 1;
  const confirmLabel =
    status === 'error'
      ? `もう一度登録する（${pendingCount}件）`
      : isMultiple
        ? `まとめて登録する（${proposals.length}件）`
        : first.type === 'task_update'
          ? '更新する'
          : '登録する';
  // 先頭から順に登録して途中で止めるので、登録済みは必ず先頭から続く
  const registeredCount = status === 'done' ? 0 : proposals.length - pendingCount;

  return (
    <div className="mt-3 rounded-[14px] border border-primary/20 bg-primary/5 p-4 flex flex-col gap-2.5">
      {/* ヘッダー */}
      <div className="flex items-center gap-1.5">
        <span className="material-icons text-[16px] text-primary">{TYPE_ICONS[first.type]}</span>
        <span className="text-[12px] font-bold text-primary uppercase tracking-wide">
          {TYPE_LABELS[first.type]}
          {isMultiple && (
            <span className="ml-1 normal-case font-normal">× {proposals.length}件</span>
          )}
        </span>
      </div>

      {/* 提案リスト */}
      <div className="flex flex-col gap-2">
        {proposals.map((p, i) => (
          <div key={i} className="flex items-start justify-between gap-2">
            <ProposalItemDetail proposal={p} resolveTask={resolveTask} />
            {i < registeredCount && (
              <Badge variant="success" className="shrink-0">
                登録済み
              </Badge>
            )}
          </div>
        ))}
      </div>

      {/* アクションボタン / 完了状態 */}
      {status === 'done' ? (
        <div className="flex items-center justify-between pt-1">
          <div className="flex items-center gap-1.5 text-[13px] text-green-500">
            <Icon name="check" size={16} />
            登録しました！
          </div>
          <Link href={TYPE_ROUTES[first.type]} className="text-[13px] text-brand-2 hover:underline">
            確認する →
          </Link>
        </div>
      ) : !canRegister ? (
        <p className="text-[13px] text-text-muted pt-1">
          タスク・コラボの登録と更新はメンバーのみ行えます。メンバーに依頼してください。
        </p>
      ) : (
        <div className="flex gap-2 pt-1">
          <Button
            size="sm"
            className="flex-1"
            onClick={onConfirm}
            loading={status === 'loading'}
            disabled={isAwaitingReply}
          >
            {status !== 'loading' && (
              <>
                <Icon name="check" size={15} />
                {confirmLabel}
              </>
            )}
          </Button>
          <Button variant="ghost" size="sm" onClick={onReject} disabled={status === 'loading'}>
            修正する
          </Button>
        </div>
      )}
    </div>
  );
}

// ── メインコンポーネント ─────────────────────────────────────────

export function AIChatPage() {
  const router = useRouter();

  // Zustand ストアから状態取得（ページ遷移後も保持）
  const {
    messages,
    isLoading,
    pendingProposals,
    proposalStatus,
    proposalMessageId,
    addMessage,
    updateLastAssistantMessage,
    setIsLoading,
    setPendingProposals,
    setProposalStatus,
    setProposalMessageId,
    pinnedTaskId,
    setPinnedTaskId,
    taskReloadKey,
    requestTaskReload,
    clearMessages,
  } = useAIChatStore();

  // アプリデータ
  const members = useAuthStore((s) => s.members);
  const currentUser = useAuthStore((s) => s.currentUser);
  const idToken = useAuthStore((s) => s.idToken);
  const myRole = members.find((m) => m.userId === currentUser?.uid)?.role ?? null;
  const currentTeamId = useAuthStore((s) => s.currentTeamId);
  const userDocStatus = useAuthStore((s) => s.userDocStatus);
  const membersStatus = useAuthStore((s) => s.membersStatus);
  const statuses = useTaskStatusesStore((s) => s.statuses);
  const statusesLoading = useTaskStatusesStore((s) => s.loading);
  const statusesError = useTaskStatusesStore((s) => s.error);
  const subscribeStatuses = useTaskStatusesStore((s) => s.subscribe);
  const categories = useCategoryStore((s) => s.categories);
  const categoriesError = useCategoryStore((s) => s.error);
  const subscribeCategories = useCategoryStore((s) => s.subscribe);
  const lookups: AiTaskLookups = useMemo(
    () => ({ statuses, members, categories }),
    [statuses, members, categories]
  );

  useEffect(() => {
    if (!currentTeamId) return;
    const unsubs = [subscribeStatuses(currentTeamId), subscribeCategories(currentTeamId)];
    return () => unsubs.forEach((unsub) => unsub());
  }, [currentTeamId, subscribeStatuses, subscribeCategories]);

  // タスク: 未完了を締切の早い順に上限まで（コンテキスト・差分表示用）と、ピン留めしたタスク（完了でも読む）
  const [taskItems, setTaskItems] = useState<TaskItem[]>([]);
  const [pinnedItem, setPinnedItem] = useState<TaskItem | null>(null);
  const [taskFetchError, setTaskLoadError] = useState(false);
  // 状態が読めないと未完了のタスクを選べないので、タスクの読み込み失敗と同じ扱いにする
  const taskLoadError = taskFetchError || statusesError;
  /** 読み込みが済んだ条件。今の条件と同じになるまで、新しいメッセージを送らない */
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  // 配列のままだと状態の購読が届くたびに読み直すので、文字列にして比べる
  const openStatusKey = useMemo(() => {
    const doneIds = doneStatusIds(statuses);
    return statuses
      .filter((s) => !doneIds.has(s.id))
      .map((s) => s.id)
      .join('\n');
  }, [statuses]);

  const loadKey = `${currentTeamId}|${openStatusKey}|${pinnedTaskId}|${taskReloadKey}`;
  // 読み込む前に送ると、タスクの無いコンテキストで答えてしまう。失敗はエラーを出したうえで送れるようにする
  const tasksReady = !currentTeamId || loadedKey === loadKey || taskLoadError;
  // currentTeamId が null の間は、未所属と未着を区別できない
  const teamReady = userDocStatus !== 'loading' && (!currentTeamId || membersStatus !== 'loading');
  const schedules = useTeamList(subscribeSchedules, currentUser?.uid, currentTeamId);
  const collabs = useTeamList(subscribeCollabSessions, currentUser?.uid, currentTeamId);
  const canSend = teamReady && tasksReady && schedules.ready && collabs.ready;
  const teamLoadError = currentTeamId ? membersStatus === 'error' : userDocStatus === 'error';

  useEffect(() => {
    if (!currentTeamId || statusesLoading || statusesError) return;
    let cancelled = false;
    Promise.all([
      fetchTaskItemsInStatuses(currentTeamId, openStatusKey ? openStatusKey.split('\n') : []),
      pinnedTaskId ? firestoreTaskItemsPort.getItem(currentTeamId, pinnedTaskId) : null,
    ]).then(
      ([items, pinned]) => {
        if (cancelled) return;
        setTaskItems(sortByDue(items).slice(0, AI_TASK_CONTEXT_LIMIT));
        setPinnedItem(pinned);
        setTaskLoadError(false);
        setLoadedKey(loadKey);
      },
      () => {
        if (!cancelled) setTaskLoadError(true);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [
    currentTeamId,
    statusesLoading,
    statusesError,
    openStatusKey,
    pinnedTaskId,
    taskReloadKey,
    loadKey,
  ]);

  const contextItems = useMemo(
    () => (pinnedItem ? [...taskItems, pinnedItem] : taskItems),
    [taskItems, pinnedItem]
  );
  const { rootTitles, error: rootTitleError } = useTaskItemRootTitles(
    currentTeamId ?? undefined,
    contextItems
  );
  // チームの AI 設定（追加指示・定型指示。AI-022 / AI-023）
  const [aiSettings, setAiSettings] = useState<TeamAiSettings>(EMPTY_AI_SETTINGS);

  useEffect(() => {
    if (!currentTeamId) return;
    return subscribeTeamAiSettings(currentTeamId, setAiSettings);
  }, [currentTeamId]);

  // ローカル UI 状態
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  // stale closure 対策: messages の最新値を ref で保持
  const messagesRef = useRef<ChatMessage[]>([]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // ピン留めタスク（タスク詳細ドロワーから「AIに相談」で遷移した場合）
  const pinnedTask = pinnedItem?.id === pinnedTaskId ? pinnedItem : null;

  // task_update の差分表示用: taskId から現在値を解決する
  const resolveTaskSummary = useCallback(
    (taskId: string): TaskCurrentSummary | null => {
      const item = contextItems.find((i) => i.id === taskId);
      if (!item) return null;
      const dueDay = dueDayOf(item);
      return {
        ...toAiTaskSummary(item, lookups, rootTitles),
        // 提案の dueDate（YYYY-MM-DD）と並べるので同じ書式にする
        dueDate: dueDay ? format(dueDay, 'yyyy-MM-dd') : null,
      };
    },
    [contextItems, lookups, rootTitles]
  );

  // メッセージ一覧の末尾に自動スクロール
  const bottomRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // textarea の自動伸縮
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [input]);

  // チームコンテキスト構築（AIへ渡すデータ）
  const buildContext = useCallback(() => {
    const now = new Date();
    // 7日前以降のスケジュールを日付昇順で最大60件渡す（来週・空き時間の確認に対応）
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    return {
      tasks: buildAiTaskContext(taskItems, lookups, rootTitles),
      schedules: schedules.items
        .filter((s) => s.startAt >= sevenDaysAgo)
        .sort((a, b) => a.startAt.getTime() - b.startAt.getTime())
        .slice(0, 60)
        .map((s) => toAiScheduleContext(s)),
      // Discord の /risukerugg と同じ項目だけを渡す。件数は formatCollabs の上限
      collabs: collabs.items
        .slice(0, 10)
        .map(({ title, partnerName, status }) => ({ title, partnerName, status })),
      // 読めなかったときの members は、切り替え前のチームのもののことがある
      members: teamLoadError
        ? []
        : members.map((m) => ({ displayName: m.displayName, role: m.role })),
      // タスクの状態一覧（AIがステータスを指定するために使う）
      columns: statuses.map((c) => ({ name: c.name })),
      // カテゴリ一覧（task_update の categoryName 解決用）
      categories: categories.map((c) => ({ name: c.name })),
      // チームからの追加指示（空なら渡さない）
      teamInstructions: aiSettings.teamInstructions || undefined,
      // ピン留めタスクは description を切り詰めず全文渡す
      pinnedTask: pinnedTask ? toAiTaskSummary(pinnedTask, lookups, rootTitles) : undefined,
    };
  }, [
    taskItems,
    lookups,
    rootTitles,
    statuses,
    categories,
    schedules.items,
    collabs.items,
    members,
    teamLoadError,
    pinnedTask,
    aiSettings.teamInstructions,
  ]);

  // ── APIへのメッセージ送信（ストリーミング）─────────────────────
  async function sendMessage(text: string) {
    if (!text.trim() || isLoading || !canSend) return;

    const userMsg: ChatMessage = { id: crypto.randomUUID(), role: 'user', content: text };
    const assistantMsg: ChatMessage = { id: crypto.randomUUID(), role: 'assistant', content: '' };

    addMessage(userMsg);
    addMessage(assistantMsg);
    setIsLoading(true);
    setError(null);

    try {
      if (!idToken) throw new Error('ID トークンがありません');
      // messagesRef で常に最新の会話履歴を参照（stale closure 対策）
      const apiMessages = [...messagesRef.current, userMsg].map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ messages: apiMessages, context: buildContext() }),
      });

      if (!res.ok || !res.body) throw new Error('APIエラー');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        updateLastAssistantMessage(assistantMsg.id, chunk);
      }
    } catch {
      if (findReply()) setError('エラーが発生しました。もう一度お試しください。');
    } finally {
      const reply = findReply();
      if (reply) {
        setIsLoading(false);
        showProposals(reply);
      }
    }

    /** この送信の応答。会話がリセットされた後は無いので、今の会話に何も反映しない（AI-005） */
    function findReply() {
      return useAIChatStore.getState().messages.find((m) => m.id === assistantMsg.id);
    }
  }

  /**
   * 応答が提案を含めば、確認待ちの提案を入れ替える。応答の後ろに足されたメッセージには左右されない。
   * 読み取れない提案だけでも入れ替える（空になる）。前の提案を残すと、直しを頼んだ後の「OK」で直す前の内容が登録される
   */
  function showProposals(reply: ChatMessage) {
    const { proposals, hasUnreadable } = parseProposalFromContent(reply.content);
    if (proposals.length === 0 && !hasUnreadable) return;
    setProposalMessageId(reply.id);
    setPendingProposals(proposals);
    setProposalStatus('pending');
  }

  // ── Firestore への登録実行 ────────────────────────────────────
  async function handleRegister() {
    if (pendingProposals.length === 0 || !currentTeamId || !currentUser) return;
    // 権限のない提案は登録しない（カードに案内を出す）。確認の返信文からの登録も同じ判定を通す
    if (!canRegisterProposals(myRole, pendingProposals)) return;
    setProposalStatus('loading');
    const taskCtx = {
      teamId: currentTeamId,
      actorId: currentUser.uid,
      role: myRole,
      source: 'ai' as const,
    };

    /** 提案を 1 件登録する。日時は時刻帯の指定が無ければ JST として読む（AI-014-2） */
    async function registerOne(p: Proposal) {
      if (p.type === 'schedule') {
        const participantIds = (p.participantNames ?? [])
          .map((name) => members.find((m) => m.displayName === name)?.userId)
          .filter((id): id is string => !!id);

        await createSchedule(taskCtx.teamId, {
          title: p.title ?? '',
          categoryId: null,
          startAt: parseProposalDateTime(p.startAt ?? ''),
          endAt: parseProposalDateTime(p.endAt ?? ''),
          description: p.description ?? '',
          participantIds,
          collabPartnerName: null,
          linkedTaskIds: [],
          createdBy: taskCtx.actorId,
          allDay: p.allDay ?? false,
        });
      } else if (p.type === 'task') {
        await registerTaskProposal(firestoreTaskItemsPort, taskCtx, p, lookups);
      } else if (p.type === 'collab') {
        await createCollabSession({
          teamId: taskCtx.teamId,
          title: p.title ?? '',
          partnerName: p.partnerName ?? '',
          proposedDates: (p.proposedDates ?? []).map((d) => parseProposalDateTime(d).toISOString()),
          expiresInDays: 7,
        });
      } else {
        // task_update: 既存タスクの部分更新。changes に含まれる項目だけを 1 回の保存で変える
        await registerTaskUpdateProposal(firestoreTaskItemsPort, taskCtx, p, lookups);
      }
    }

    // 先頭から 1 件ずつ順に登録し、失敗したらそこで止める。登録できた提案は取り消さない（AI-013-2）
    const registered: Proposal[] = [];
    let failureReason: string | null = null;
    for (const p of pendingProposals) {
      try {
        await registerOne(p);
      } catch (err) {
        if (err instanceof TaskItemOperationError) {
          failureReason = err.message;
        } else {
          failureReason = '登録中にエラーが発生しました';
          console.error('AI 相談の登録エラー:', err);
        }
        break;
      }
      registered.push(p);
      // 1 件登録できるたびに除く（実行中に画面を離れて戻っても、登録済みの提案を二重に登録しない）
      setPendingProposals(pendingProposals.slice(registered.length));
    }
    if (registered.length > 0) requestTaskReload();

    // 今回の実行で登録した提案のタイトル・種別の列挙
    const summary = registered
      .map((p) => {
        if (p.type === 'task_update') {
          const name = p.changes?.title ?? resolveTaskSummary(p.taskId ?? '')?.title ?? 'タスク';
          return `「${name}」を更新`;
        }
        return `「${p.title}」を${TYPE_LABELS[p.type]}に追加`;
      })
      .join('、');

    if (failureReason === null) {
      setProposalStatus('done');
      addMessage({
        id: crypto.randomUUID(),
        role: 'assistant',
        content: `完了したよ！${summary}したよ 🎉 他にも何かあれば気軽に話しかけてね！`,
      });
      return;
    }
    setProposalStatus('error');
    addMessage({
      id: crypto.randomUUID(),
      role: 'assistant',
      content: [
        ...(registered.length > 0 ? [`${summary}したよ。`] : []),
        `❌ ${failureReason}`,
        `残りの提案 ${pendingProposals.length - registered.length} 件は「もう一度登録する」で登録できるよ。直すなら「修正する」を押してね。`,
      ].join('\n'),
    });
  }

  /** 肯定の返答で登録できるか。途中で失敗した後（error）は、残った提案を登録する */
  const canConfirmByText =
    pendingProposals.length > 0 && (proposalStatus === 'pending' || proposalStatus === 'error');

  // ── 提案を修正する ───────────────────────────────────────────
  function handleReject() {
    setProposalMessageId(null);
    setPendingProposals([]);
    setProposalStatus('pending');
    addMessage({
      id: crypto.randomUUID(),
      role: 'assistant',
      content: 'わかった！どこを修正したい？教えてね。',
    });
  }

  // ── フォーム送信 ─────────────────────────────────────────────
  function handleSubmit(e: React.SyntheticEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isLoading || proposalStatus === 'loading') return;

    // 確認パターン + 提案中 → ユーザーメッセージを追加してそのまま登録実行
    if (CONFIRM_PATTERN.test(trimmed) && canConfirmByText) {
      addMessage({ id: crypto.randomUUID(), role: 'user', content: trimmed });
      setInput('');
      void handleRegister();
      return;
    }

    if (!canSend) return;
    setInput('');
    void sendMessage(trimmed);
  }

  // ── textarea キー操作（Enter送信 / Shift+Enter改行）──────────
  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
    }
  }

  // ── メッセージ内容のレンダリング ─────────────────────────────
  // 待っている応答。応答待ちの間に「修正する」を押すと後ろにメッセージが足されるので、会話の最後とは限らない
  const awaitedReplyId = isLoading
    ? messages.at(messages.findLastIndex((m) => m.role === 'user') + 1)?.id
    : undefined;

  function renderMessageContent(msg: ChatMessage) {
    if (msg.role === 'user') return <span className="whitespace-pre-wrap">{msg.content}</span>;

    const { text, proposals, hasUnreadable } = parseProposalFromContent(msg.content);
    const isAwaited = msg.id === awaitedReplyId;

    // タイピングインジケーター
    if (msg.content === '' || (isAwaited && text === '')) {
      return (
        <div className="flex gap-1.5 py-0.5">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="w-2 h-2 bg-text-muted rounded-full animate-bounce"
              style={{ animationDelay: `${i * 0.15}s` }}
            />
          ))}
        </div>
      );
    }

    return (
      <>
        {text && <span className="whitespace-pre-wrap">{text}</span>}
        {/* 応答の途中のブロックはまだ閉じていないだけかもしれないので、読み込みが終わるまで出さない */}
        {hasUnreadable && !isAwaited && (
          <p role="alert" className="text-live">
            {UNREADABLE_PROPOSAL}
          </p>
        )}
        {/* アクティブな提案カードをインライン描画 */}
        {msg.id === proposalMessageId && proposals.length > 0 && (
          <ProposalCard
            proposals={proposals}
            status={proposalStatus}
            pendingCount={pendingProposals.length}
            canRegister={canRegisterProposals(myRole, proposals)}
            isAwaitingReply={isLoading}
            onConfirm={handleRegister}
            onReject={handleReject}
            resolveTask={resolveTaskSummary}
          />
        )}
      </>
    );
  }

  const hasMessages = messages.length > 0;

  // ピン留めタスクのチップ（入力欄の上に表示。✕ で解除）
  const pinnedChip = pinnedTask ? (
    <div className="flex items-center gap-1.5 self-start bg-primary/5 border border-primary/20 rounded-full pl-3 pr-1.5 py-1">
      <Icon name="push_pin" size={13} className="text-primary" />
      <span className="text-[12px] text-primary font-medium max-w-[240px] truncate">
        {pinnedTask.title}
      </span>
      <Pressable
        onClick={() => setPinnedTaskId(null)}
        className="w-5 h-5 rounded-full flex items-center justify-center text-primary/60 hover:text-primary hover:bg-primary/10 transition-colors"
        aria-label="タスクのピン留めを解除"
      >
        <Icon name="close" size={13} />
      </Pressable>
    </div>
  ) : null;

  // 読めなかった情報は、それが無いコンテキストで相談していることを隠さない
  const loadErrorLines = [
    teamLoadError && 'チームの情報を読み込めませんでした。AI にチームの情報を渡せていません',
    (taskLoadError || rootTitleError) &&
      'タスクを読み込めませんでした。AI にタスクの情報を渡せていません',
    schedules.error &&
      'スケジュールを読み込めませんでした。AI にスケジュールの情報を渡せていません',
    collabs.error && 'コラボ調整を読み込めませんでした。AI にコラボ調整の情報を渡せていません',
    categoriesError && `${CATEGORY_LOAD_ERROR}。AI にカテゴリの情報を渡せていません`,
  ]
    .filter((message): message is string => !!message)
    .map((message) => (
      <p key={message} role="alert" className="text-[12px] text-live">
        {message}
      </p>
    ));

  // ── レンダリング ──────────────────────────────────────────────
  return (
    <div className="flex flex-col h-full bg-canvas">
      {/* ── TopBar ──────────────────────────────────────────── */}
      <header className="h-14 shrink-0 bg-surface border-b border-border flex items-center px-4 gap-3">
        {/* 戻るボタン（モバイルのみ） */}
        <Button
          variant="subtle"
          size="icon-sm"
          onClick={() => router.back()}
          className="md:hidden"
          aria-label="戻る"
        >
          <Icon name="chevron_right" size={22} className="rotate-180" />
        </Button>

        {/* アイコン + タイトル */}
        <div className="flex items-center gap-2 flex-1">
          <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
            <Icon name="auto_awesome" size={16} className="text-primary" />
          </div>
          <span className="text-[16px] font-bold text-text">AIに相談</span>
        </div>

        {/* 会話リセットボタン（メッセージがあるときのみ表示） */}
        {hasMessages && (
          <Button
            variant="subtle"
            size="icon-sm"
            onClick={clearMessages}
            disabled={proposalStatus === 'loading'}
            aria-label="会話をリセット"
          >
            <Icon name="delete_outline" size={20} />
          </Button>
        )}
      </header>

      {/* ── メインエリア ──────────────────────────────────────── */}
      {hasMessages ? (
        /* 会話中: メッセージ一覧 + 下部固定入力欄 */
        <>
          <div className="flex-1 overflow-y-auto px-4 py-4 flex flex-col gap-4">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {/* AIアバター（左側） */}
                {m.role === 'assistant' && (
                  <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center shrink-0 mr-2 mt-1">
                    <Icon name="auto_awesome" size={14} className="text-primary" />
                  </div>
                )}

                <div
                  className={`max-w-[80%] px-4 py-3 rounded-[18px] text-[14px] leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-primary text-white rounded-br-[4px]'
                      : 'bg-surface text-text rounded-bl-[4px] border border-border'
                  }`}
                >
                  {renderMessageContent(m)}
                </div>
              </div>
            ))}

            {error && <p className="text-[13px] text-live text-center">{error}</p>}
            <div ref={bottomRef} />
          </div>

          {/* 下部固定入力欄 */}
          <div className="shrink-0 border-t border-border bg-surface px-4 py-3 flex flex-col gap-2">
            {pinnedChip}
            {loadErrorLines}
            {/* 定型指示（会話中はコンパクトに表示。AI-023） */}
            {aiSettings.presets.length > 0 && (
              <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                {aiSettings.presets.map((p) => (
                  <Button
                    variant="subtle"
                    size="sm"
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setInput(p.body);
                      textareaRef.current?.focus();
                    }}
                    disabled={isLoading}
                    className="shrink-0"
                  >
                    ★ {p.name}
                  </Button>
                ))}
              </div>
            )}
            <form onSubmit={handleSubmit} className="flex items-end gap-2">
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                rows={1}
                placeholder={
                  canConfirmByText ? '「OK」で登録、修正内容も話せます' : 'メッセージを入力...'
                }
                disabled={isLoading || proposalStatus === 'loading'}
                className="flex-1 bg-canvas border border-border text-text text-[14px] px-4 py-2.5 rounded-[14px] outline-none transition-colors focus:border-primary placeholder:text-text-muted/50 disabled:opacity-50 resize-none overflow-y-auto max-h-[40vh]"
              />
              <Button
                type="submit"
                size="icon"
                disabled={!input.trim() || isLoading || proposalStatus === 'loading' || !canSend}
              >
                <Icon name="send" size={20} />
              </Button>
            </form>
            <p className="text-[11px] text-text-muted/50 text-center mt-1.5">
              Enter で送信 · Shift+Enter で改行
            </p>
          </div>
        </>
      ) : (
        /* 空の状態: 入力欄を画面中央に配置（ChatGPT風） */
        <div className="flex-1 flex flex-col items-center justify-center px-4 gap-6">
          {/* ウェルカムメッセージ */}
          <div className="text-center">
            <div className="w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-3">
              <Icon name="auto_awesome" size={28} className="text-primary" />
            </div>
            <h2 className="text-[18px] font-bold text-text">AIアシスタント</h2>
            <p className="text-[13px] text-text-muted mt-1">
              スケジュールやタスクの登録、チームデータへの質問ができます
            </p>
          </div>

          {/* 入力エリア */}
          <div className="w-full max-w-[600px] flex flex-col gap-3">
            {pinnedChip}
            {loadErrorLines}
            <form onSubmit={handleSubmit} className="flex items-end gap-2">
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                rows={1}
                placeholder="メッセージを入力..."
                disabled={isLoading}
                className="flex-1 bg-surface border border-border text-text text-[14px] px-4 py-3 rounded-[14px] outline-none transition-colors focus:border-primary placeholder:text-text-muted/50 disabled:opacity-50 resize-none overflow-y-auto max-h-[40vh] shadow-sm"
              />
              <Button type="submit" size="icon" disabled={!input.trim() || isLoading || !canSend}>
                <Icon name="send" size={20} />
              </Button>
            </form>

            {/* 定型指示（チーム設定）+ 例示チップ */}
            <div className="flex flex-wrap gap-2 justify-center">
              {[
                ...aiSettings.presets.map((p) => ({ label: `★ ${p.name}`, text: p.body })),
                ...EXAMPLE_CHIPS,
              ].map((chip) => (
                <Pressable
                  key={chip.label}
                  onClick={() => {
                    setInput(chip.text);
                    textareaRef.current?.focus();
                  }}
                  disabled={isLoading}
                  className="text-[12px] text-brand-2 bg-primary/5 hover:bg-primary/10 px-3 py-1.5 rounded-full transition-colors border border-primary/10 disabled:opacity-50"
                >
                  {chip.label}
                </Pressable>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
