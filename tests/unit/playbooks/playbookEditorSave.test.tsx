import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* 型から外した項目（見出し項目・役割・先行工程・必要情報・リマインド日数・任意工程）は保存すると消える（AC-30-2）。見出し項目は deleteField()、
   工程の項目は配列の書き直しで落とす。読み込み → 編集フォーム → 保存の値を Firestore のモックで確かめる */

const fs = vi.hoisted(() => ({
  doc: null as Record<string, unknown> | null,
  updateDoc: vi.fn(),
  addDoc: vi.fn(),
}));

vi.mock('@/lib/firebase/client', () => ({ db: {}, requireUid: () => 'u_me' }));
vi.mock('firebase/firestore', () => ({
  collection: () => ({}),
  doc: () => ({}),
  query: () => ({}),
  orderBy: () => ({}),
  increment: (n: number) => ({ increment: n }),
  deleteField: () => 'DELETE_FIELD',
  serverTimestamp: () => 'SERVER_TS',
  Timestamp: class {},
  addDoc: fs.addDoc,
  updateDoc: fs.updateDoc,
  deleteDoc: vi.fn(),
  onSnapshot: (_q: unknown, next: (snap: unknown) => void) => {
    const at = { toDate: () => new Date('2026-12-01T00:00:00.000Z') };
    next({ docs: [{ id: 'p1', data: () => ({ createdAt: at, updatedAt: at, ...fs.doc }) }] });
    return () => {};
  },
}));

import { createPlaybook, subscribePlaybooks, updatePlaybook } from '@/lib/repositories/playbooks';
import { PlaybookEditor } from '@/components/playbooks/PlaybookEditor';
import type { Playbook } from '@/types/playbooks';

/** 先行工程・必要情報・見出し項目を持つ、保存前のドキュメント */
const STORED = {
  name: '動画（編集あり）',
  origin: 'manual',
  version: 3,
  headerFields: [
    { key: 'summary', label: '概要', type: 'text', required: false, ownerRoleLabel: null },
    {
      key: 'genre',
      label: 'ジャンル',
      type: 'select',
      options: ['雑談', 'ゲーム'],
      required: true,
      ownerRoleLabel: '企画',
    },
  ],
  steps: [
    {
      key: 'step_1',
      title: '構成確認',
      roleLabel: '企画',
      defaultAssigneeId: 'u_a',
      leadDays: 10,
      dependsOn: [],
      requiredFields: [
        { key: 'field_1', label: '構成メモ', type: 'url', required: true, ownerRoleLabel: '企画' },
      ],
      reminderDaysBefore: 2,
      optional: false,
    },
    {
      key: 'edit',
      title: '編集',
      roleLabel: '編集',
      defaultAssigneeId: null,
      leadDays: 3,
      dependsOn: ['step_1'],
      requiredFields: [
        {
          key: 'field_1',
          label: '素材の場所',
          type: 'url',
          required: true,
          ownerRoleLabel: '演者',
        },
        { key: 'field_2', label: '尺', type: 'number', required: false, ownerRoleLabel: null },
      ],
      reminderDaysBefore: 0,
      optional: true,
      durationDays: 4,
      defaultCategoryId: 'c1',
    },
  ],
};

const REMOVED_STEP_KEYS = [
  'roleLabel',
  'dependsOn',
  'requiredFields',
  'reminderDaysBefore',
  'optional',
];

describe('進め方の保存で、型から外した項目を消す', () => {
  let container: HTMLDivElement;
  let root: Root;

  const buttonByText = (text: string) =>
    defined(
      [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
        b.textContent.includes(text)
      )
    );
  const typeInto = (input: HTMLInputElement, value: string) => {
    defined(defined(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')).set).call(
      input,
      value
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const render = (
    initial: Playbook | null,
    onSave: Parameters<typeof PlaybookEditor>[0]['onSave']
  ) =>
    act(() =>
      root.render(
        <PlaybookEditor
          initial={initial}
          members={[]}
          categories={[]}
          onSave={onSave}
          onSaveErrorAfterUnmount={() => {}}
          onCancel={() => {}}
        />
      )
    );

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    fs.updateDoc.mockReset();
    fs.addDoc.mockReset();
  });

  it('既存の進め方の名前だけを変えて保存すると、見出し項目は deleteField() で、工程の外した項目は書かれない', async () => {
    fs.doc = structuredClone(STORED);
    let loaded: Playbook[] = [];
    subscribePlaybooks('t1', (p) => (loaded = p));
    const playbook = loaded[0];

    render(playbook, (input) => updatePlaybook('t1', playbook.id, input));
    typeInto(
      defined(container.querySelector<HTMLInputElement>('input[placeholder^="例: YouTube"]')),
      '動画（編集あり）改'
    );
    await act(async () => buttonByText('保存する').click());

    expect(fs.updateDoc).toHaveBeenCalledTimes(1);
    const written = fs.updateDoc.mock.calls[0][1] as Record<string, unknown> & {
      steps: Record<string, unknown>[];
    };
    expect(written.name).toBe('動画（編集あり）改');
    expect(written.headerFields).toBe('DELETE_FIELD');
    expect(written.steps).toHaveLength(2);
    for (const step of written.steps) {
      for (const key of REMOVED_STEP_KEYS) expect(step).not.toHaveProperty(key);
    }
    // 画面に出す項目は変わらない
    expect(written.steps[0]).toEqual({
      key: 'step_1',
      title: '構成確認',
      defaultAssigneeId: 'u_a',
      leadDays: 10,
    });
    expect(written.steps[1]).toEqual({
      key: 'edit',
      title: '編集',
      defaultAssigneeId: null,
      leadDays: 3,
      durationDays: 4,
      defaultCategoryId: 'c1',
    });
  });

  it('新しく作る進め方は headerFields を書かず、工程に外した項目が無い', async () => {
    render(null, async (input) => {
      await createPlaybook('t1', input);
    });
    typeInto(
      defined(container.querySelector<HTMLInputElement>('input[placeholder^="例: YouTube"]')),
      '新しい進め方'
    );
    act(() => buttonByText('工程を追加').click());
    typeInto(
      defined(container.querySelector<HTMLInputElement>('input[placeholder^="工程名"]')),
      'サムネ作成'
    );
    await act(async () => buttonByText('作成する').click());

    expect(fs.addDoc).toHaveBeenCalledTimes(1);
    const written = fs.addDoc.mock.calls[0][1] as Record<string, unknown> & {
      steps: Record<string, unknown>[];
    };
    expect(written).not.toHaveProperty('headerFields');
    expect(written.steps).toEqual([
      { key: 'step_1', title: 'サムネ作成', defaultAssigneeId: null, leadDays: 0 },
    ]);
  });

  it('編集を開くと、外した項目の入力欄が無く、親の締切からの日数・所要日数・既定の担当・既定のカテゴリがある', () => {
    fs.doc = structuredClone(STORED);
    let loaded: Playbook[] = [];
    subscribePlaybooks('t1', (p) => (loaded = p));
    render(loaded[0], async () => {});
    act(() =>
      container.querySelectorAll<HTMLButtonElement>('button[aria-label="詳細"]')[1].click()
    );

    const text = container.textContent;
    for (const label of ['親の締切の何日前まで', '所要日数', '既定の担当', '既定のカテゴリ']) {
      expect(text).toContain(label);
    }
    for (const label of [
      '役割',
      '先行工程',
      '必要な情報',
      '入力する人',
      '知らせる',
      '飛ばせる工程',
      '見出し',
      '公開の',
    ]) {
      expect(text).not.toContain(label);
    }
  });
});
