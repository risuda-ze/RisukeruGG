'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useAuthStore } from '@/stores/auth';
import { useTaskStatusesStore } from '@/stores/taskStatuses';
import { TopBar } from '@/components/layout/TopBar';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button, buttonVariants } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { fieldLabelClass } from '@/components/ui/Input';
import { Spinner } from '@/components/ui/Spinner';
import { MemberProfileDialog } from '@/components/team/MemberProfileDialog';
import { ROLE_BADGE, ROLE_LABELS } from '@/lib/utils/teamRoles';
import { StatusLabel } from '@/components/gantt/TaskItemLabels';
import { useTaskItemRootTitles } from '@/hooks/useTaskItemRootTitles';
import { subscribeTaskItemsByAssignee } from '@/lib/repositories/taskItems';
import { doneStatusIds, formatDue, sortByDue } from '@/lib/taskItems/list';
import { MEMBER_DUTY_LABELS } from '@/types/entities';
import type { TaskItem } from '@/types/taskItems';

const NO_ITEMS: TaskItem[] = [];

/**
 * メンバー・スタッフの詳細（TE-017）。担当分野・ひとこと・担当中のタスクを表示する。
 * 対応不可時間の画面と同じく、カードを使わず全幅のセクションを罫線で区切る。
 */
export default function MemberDetailPage() {
  const { uid } = useParams<{ uid: string }>();
  const currentUser = useAuthStore((s) => s.currentUser);
  const currentTeam = useAuthStore((s) => s.currentTeam);
  const members = useAuthStore((s) => s.members);
  const statuses = useTaskStatusesStore((s) => s.statuses);
  const statusesLoading = useTaskStatusesStore((s) => s.loading);
  const statusesError = useTaskStatusesStore((s) => s.error);
  const subscribeStatuses = useTaskStatusesStore((s) => s.subscribe);
  const [editing, setEditing] = useState(false);
  /** その所属者が担当者のタスク。購読が届くまで null */
  const [loaded, setLoaded] = useState<TaskItem[] | null>(null);
  const [itemsError, setLoadError] = useState(false);

  const teamId = currentTeam?.id;
  useEffect(() => {
    if (!teamId) return;
    const unsubs = [
      subscribeStatuses(teamId),
      subscribeTaskItemsByAssignee(
        teamId,
        uid,
        (items) => {
          setLoaded(items);
          setLoadError(false);
        },
        () => setLoadError(true)
      ),
    ];
    return () => unsubs.forEach((unsub) => unsub());
  }, [teamId, uid, subscribeStatuses]);

  const member = members.find((m) => m.userId === uid);
  // 担当中 = 完了でない状態のタスク（子を持つタスクも含む）。並びは一覧と同じ
  const assigned = useMemo(() => {
    const doneIds = doneStatusIds(statuses);
    return sortByDue((loaded ?? NO_ITEMS).filter((i) => !doneIds.has(i.columnId)));
  }, [loaded, statuses]);
  const { rootTitles, error: rootTitleError } = useTaskItemRootTitles(teamId, assigned);
  const assignedLoading = loaded === null || statusesLoading;
  // 状態が読めないと担当中（完了でない）を判定できないので、タスクの読み込み失敗と同じ扱いにする
  const loadError = itemsError || statusesError;

  const back = (
    <Link href="/team" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
      <Icon name="arrow_back" size={14} />
      メンバー・スタッフ一覧
    </Link>
  );

  if (!member) {
    return (
      <div className="flex flex-1 flex-col overflow-hidden">
        <TopBar title="メンバー・スタッフの詳細">{back}</TopBar>
        <p className="px-4 py-10 text-center text-sm text-text-2 md:px-7">
          メンバー・スタッフが見つかりません
        </p>
      </div>
    );
  }

  const isMe = member.userId === currentUser?.uid;
  const isMember = members.find((m) => m.userId === currentUser?.uid)?.role === 'member';

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <TopBar title="メンバー・スタッフの詳細">{back}</TopBar>
      <div className="flex-1 overflow-y-auto">
        {/* 見出し: アバター・名前・ロール */}
        <section className="flex items-center gap-4 border-b border-border bg-surface px-4 py-5 md:px-7">
          <Avatar initials={member.displayName} src={member.avatarUrl} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <h2 className="text-h2 truncate text-text">{member.displayName}</h2>
              {isMe && <span className="text-caption text-text-2">あなた</span>}
            </div>
            <div className="mt-1.5">
              <Badge variant={ROLE_BADGE[member.role]}>{ROLE_LABELS[member.role]}</Badge>
            </div>
          </div>
          {(isMe || isMember) && (
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
              <Icon name="edit" size={14} />
              編集
            </Button>
          )}
        </section>

        {/* プロフィール */}
        <section className="border-b border-border px-4 py-6 md:px-7">
          <h3 className={`${fieldLabelClass} mb-4`}>プロフィール</h3>
          <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
            <div>
              <dt className={fieldLabelClass}>担当分野</dt>
              <dd className="mt-1.5">
                {member.duties.length > 0 ? (
                  <ul aria-label="担当分野" className="flex flex-wrap gap-1">
                    {member.duties.map((d) => (
                      <li key={d}>
                        <Badge variant="info">{MEMBER_DUTY_LABELS[d]}</Badge>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span className="text-sm text-text-muted">未設定</span>
                )}
              </dd>
            </div>
            <div>
              <dt className={fieldLabelClass}>Discord</dt>
              <dd className="mt-1.5 flex items-center gap-1.5 text-sm text-text">
                <Icon name="discord" size={14} className="text-text-2" />
                {member.discordUsername ? (
                  `@${member.discordUsername}`
                ) : (
                  <span className="text-text-muted">未設定</span>
                )}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className={fieldLabelClass}>ひとこと</dt>
              <dd className="mt-1.5 text-sm break-all text-text">
                {member.note ?? <span className="text-text-muted">未設定</span>}
              </dd>
            </div>
            <div>
              <dt className={fieldLabelClass}>参加日</dt>
              <dd className="font-num mt-1.5 text-sm text-text">
                {member.joinedAt.toLocaleDateString('ja-JP')}
              </dd>
            </div>
          </dl>
          {/* 対応不可時間は埋め込まず、画面へのリンクだけを置く（TE-017-5） */}
          <Link
            href="/unavailability"
            className={`${buttonVariants({ variant: 'ghost', size: 'sm' })} mt-5`}
          >
            <Icon name="person_off" size={14} />
            対応不可時間を見る
          </Link>
        </section>

        {/* 担当中のタスク。行は交互背景のリスト（DESIGN.md Table / List） */}
        <section className="pt-6">
          <h3 className={`${fieldLabelClass} mb-3 px-4 md:px-7`}>
            担当中のタスク
            {!loadError && !assignedLoading && (
              <span className="font-num ml-2">{assigned.length}</span>
            )}
          </h3>
          {rootTitleError && (
            <p role="alert" className="px-4 pb-3 text-sm text-danger md:px-7">
              最上位タスクのタイトルを読み込めませんでした
            </p>
          )}
          {loadError ? (
            <p role="alert" className="px-4 pb-6 text-sm text-danger md:px-7">
              タスクを読み込めませんでした
            </p>
          ) : assignedLoading ? (
            <div className="flex justify-center pb-6">
              <Spinner />
            </div>
          ) : assigned.length === 0 ? (
            <p className="px-4 pb-6 text-sm text-text-2 md:px-7">担当しているタスクはありません</p>
          ) : (
            <ul data-testid="assigned-task-items">
              {assigned.map((item) => {
                const rootId = item.ancestorIds[0];
                const rootTitle = rootId ? rootTitles.get(rootId) : undefined;
                return (
                  <li key={item.id} className="even:bg-surface">
                    <Link
                      href={`/gantt/list?item=${encodeURIComponent(item.id)}`}
                      className="flex items-center gap-3 px-4 py-3 no-underline transition-colors duration-(--duration-instant) hover:bg-surface-2 md:px-7"
                    >
                      <div className="min-w-0 flex-1">
                        {rootTitle && (
                          <div className="text-caption truncate text-text-2">{rootTitle}</div>
                        )}
                        <div className="truncate text-sm font-semibold text-text">{item.title}</div>
                        <div className="mt-1 text-[12px] text-text-2">
                          <StatusLabel status={statuses.find((s) => s.id === item.columnId)} />
                        </div>
                      </div>
                      {item.dueAt && (
                        <div className="font-num flex shrink-0 items-center gap-1 text-sm text-text-2">
                          <Icon name="event" size={14} className="text-text-muted" />
                          {formatDue(item)}
                        </div>
                      )}
                      <Icon name="chevron_right" size={18} className="shrink-0 text-text-muted" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
      {editing && teamId && (
        <MemberProfileDialog teamId={teamId} member={member} onClose={() => setEditing(false)} />
      )}
    </div>
  );
}
