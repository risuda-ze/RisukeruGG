'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Dropdown } from '@/components/ui/Dropdown';
import { Icon } from '@/components/ui/Icon';
import { playbookInputSchema, type PlaybookInput } from '@/lib/validations/playbooks';
import type { Playbook, StepDef } from '@/types/playbooks';
import type { Category, TeamMember } from '@/types/entities';

interface PlaybookEditorProps {
  initial: Playbook | null;
  members: TeamMember[];
  categories: Category[];
  onSave: (input: PlaybookInput) => Promise<void>;
  /** フォームを閉じた・別の対象に替えた後で保存が失敗したとき（フォーム内には出せないので呼び出し元で表示する） */
  onSaveErrorAfterUnmount: (message: string) => void;
  onCancel: () => void;
}

/** 表示名から工程キーを作る（英数字以外は落とし、空なら連番） */
function makeKey(title: string, index: number, taken: Set<string>): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30);
  let key = base || `step_${index + 1}`;
  let n = 2;
  while (taken.has(key)) {
    key = `${base || 'step'}_${n}`;
    n += 1;
  }
  return key;
}

function emptyStep(index: number, taken: Set<string>): StepDef {
  return {
    key: makeKey('', index, taken),
    title: '',
    defaultAssigneeId: null,
    leadDays: 0,
  };
}

/**
 * 進め方の編集フォーム。工程の並び・既定の担当・既定のカテゴリ・親の締切からの日数・所要日数を編集する。
 * 保存時に Zod で検証し、エラーは先頭 1 件を表示する。
 */
export function PlaybookEditor({
  initial,
  members,
  categories,
  onSave,
  onSaveErrorAfterUnmount,
  onCancel,
}: PlaybookEditorProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [steps, setSteps] = useState<StepDef[]>(initial?.steps.map((s) => ({ ...s })) ?? []);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [durationError, setDurationError] = useState<{ index: number; message: string } | null>(
    null
  );
  const [saving, setSaving] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const takenKeys = () => new Set(steps.map((s) => s.key));

  function updateStep(i: number, patch: Partial<StepDef>) {
    setSteps((prev) => prev.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));
  }
  function moveStep(i: number, dir: -1 | 1) {
    setSteps((prev) => {
      const j = i + dir;
      if (j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }
  function removeStep(i: number) {
    setSteps((prev) => prev.filter((_, idx) => idx !== i));
    setExpanded(null);
  }
  function addStep() {
    setSteps((prev) => [...prev, emptyStep(prev.length, takenKeys())]);
    setExpanded(steps.length);
  }

  async function handleSave() {
    // タイトルからキーを確定（未変更の自動キーを分かりやすい名前に付け替える）
    const taken = new Set<string>();
    const normalized = steps.map((s, i) => {
      const key = s.key.startsWith('step_') || !s.key ? makeKey(s.title, i, taken) : s.key;
      taken.add(key);
      return { ...s, key, title: s.title.trim() };
    });
    const parsed = playbookInputSchema.safeParse({
      name: name.trim(),
      origin: initial?.origin ?? 'manual',
      steps: normalized,
    });
    if (!parsed.success) {
      // 所要日数の範囲外は該当工程を開いて入力欄に出す
      const dur = parsed.error.issues.find(
        (is) => is.path[0] === 'steps' && is.path[2] === 'durationDays'
      );
      if (dur) {
        const index = Number(dur.path[1]);
        setDurationError({ index, message: dur.message });
        setExpanded(index);
        setError(null);
        return;
      }
      setDurationError(null);
      setError(parsed.error.issues[0]?.message ?? '入力内容を確認してください');
      return;
    }
    setSaving(true);
    setError(null);
    setDurationError(null);
    try {
      await onSave(parsed.data);
    } catch (err) {
      const message = err instanceof Error ? err.message : '保存に失敗しました';
      if (mounted.current) setError(message);
      else onSaveErrorAfterUnmount(message);
    } finally {
      setSaving(false);
    }
  }

  const memberOptions = [
    { value: '', label: '未定' },
    ...members.map((m) => ({ value: m.userId, label: m.displayName })),
  ];
  const categoryOptions = [
    { value: '', label: 'なし' },
    ...categories.map((c) => ({ value: c.id, label: c.name })),
  ];

  return (
    <div className="space-y-5">
      <Input
        label="進め方の名前"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="例: YouTube 動画（編集あり）"
        maxLength={60}
      />

      {/* 工程 */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-[12px] font-semibold text-text-muted uppercase tracking-wide">
            工程（上から順に）
          </h4>
          <Button size="sm" variant="secondary" onClick={addStep}>
            <Icon name="add" size={14} />
            工程を追加
          </Button>
        </div>
        {steps.length === 0 && (
          <p className="text-[12px] text-text-muted">
            工程がありません。「工程を追加」から始めてください
          </p>
        )}
        <ul className="space-y-2">
          {steps.map((s, i) => {
            const open = expanded === i;
            const assignee = members.find((m) => m.userId === s.defaultAssigneeId);
            return (
              <li
                key={i}
                className="rounded-[12px] border border-border"
                style={{ background: 'var(--canvas)' }}
              >
                <div className="flex items-center gap-2 px-3 py-2">
                  <span className="text-[11px] text-text-muted w-5 text-right tabular-nums">
                    {i + 1}
                  </span>
                  <input
                    value={s.title}
                    onChange={(e) => updateStep(i, { title: e.target.value })}
                    placeholder="工程名（例: サムネ作成）"
                    className="flex-1 min-w-0 bg-transparent text-sm text-text outline-none"
                    maxLength={60}
                  />
                  <span className="hidden sm:inline text-[11px] text-text-muted truncate max-w-[160px]">
                    {assignee?.displayName ?? '担当未定'} / 締切 {s.leadDays} 日前
                  </span>
                  <Button
                    type="button"
                    variant="subtle"
                    size="icon-sm"
                    onClick={() => moveStep(i, -1)}
                    aria-label="上へ"
                    disabled={i === 0}
                  >
                    <Icon name="keyboard_arrow_up" size={16} />
                  </Button>
                  <Button
                    type="button"
                    variant="subtle"
                    size="icon-sm"
                    onClick={() => moveStep(i, 1)}
                    aria-label="下へ"
                    disabled={i === steps.length - 1}
                  >
                    <Icon name="keyboard_arrow_down" size={16} />
                  </Button>
                  <Button
                    type="button"
                    variant="subtle"
                    size="icon-sm"
                    onClick={() => setExpanded(open ? null : i)}
                    aria-label="詳細"
                    aria-expanded={open}
                  >
                    <Icon name={open ? 'expand_less' : 'expand_more'} size={16} />
                  </Button>
                </div>
                {open && (
                  <div className="px-3 pb-3 space-y-3 border-t border-border pt-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="flex flex-col gap-1.5">
                        <span className="text-sm font-medium" style={{ color: 'var(--text-2)' }}>
                          既定の担当
                        </span>
                        <Dropdown
                          options={memberOptions}
                          value={s.defaultAssigneeId ?? ''}
                          onChange={(v) => updateStep(i, { defaultAssigneeId: v || null })}
                          size="sm"
                        />
                      </div>
                      <Input
                        label="親の締切の何日前まで"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={365}
                        value={String(s.leadDays)}
                        onChange={(e) => updateStep(i, { leadDays: Number(e.target.value) || 0 })}
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <Input
                        label="所要日数"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={365}
                        hint="未入力は 1 日"
                        error={durationError?.index === i ? durationError.message : undefined}
                        value={s.durationDays === undefined ? '' : String(s.durationDays)}
                        onChange={(e) => {
                          if (e.target.value === '') {
                            // undefined キーは Firestore が拒否するため消す
                            setSteps((prev) =>
                              prev.map((x, idx) => {
                                if (idx !== i) return x;
                                const rest = { ...x };
                                delete rest.durationDays;
                                return rest;
                              })
                            );
                          } else {
                            updateStep(i, { durationDays: Number(e.target.value) });
                          }
                        }}
                      />
                      <div className="flex flex-col gap-1.5">
                        <span className="text-sm font-medium" style={{ color: 'var(--text-2)' }}>
                          既定のカテゴリ
                        </span>
                        <Dropdown
                          options={categoryOptions}
                          value={s.defaultCategoryId ?? ''}
                          onChange={(v) => updateStep(i, { defaultCategoryId: v || null })}
                          size="sm"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        onClick={() => removeStep(i)}
                        className="h-auto text-[12px] text-text-muted hover:text-live"
                      >
                        この工程を削除
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {error && <p className="text-[12px] text-live">{error}</p>}
      <div className="flex justify-end gap-2 pt-2 border-t border-border">
        <Button variant="secondary" onClick={onCancel} disabled={saving}>
          キャンセル
        </Button>
        <Button onClick={handleSave} loading={saving}>
          {initial ? '保存する（版を上げる）' : '作成する'}
        </Button>
      </div>
    </div>
  );
}
