import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskStatus } from '@/types/entities';

/* /chat の提案の登録: 先頭から順に登録し、途中で失敗したら登録できた分・理由・残りを伝える。日時は JST で読む */

const { mocks, select, noop } = vi.hoisted(() => ({
  mocks: {
    fetchTaskItemsInStatuses: vi.fn(),
    getItem: vi.fn(),
    getItems: vi.fn(),
    commit: vi.fn(),
    createSchedule: vi.fn(),
    createCollabSession: vi.fn(),
    schedules: [] as Array<{ title: string; startAt: Date; endAt: Date; allDay: boolean }>,
    statuses: [] as TaskStatus[],
  },
  select: (state: unknown) => (selector: (s: unknown) => unknown) => selector(state),
  noop: () => () => {},
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
vi.mock('@/stores/auth', () => ({
  useAuthStore: select({
    currentUser: { uid: 'me' },
    idToken: 'token',
    currentTeamId: 't1',
    members: [{ userId: 'me', displayName: '自分', role: 'member' }],
  }),
}));
vi.mock('@/stores/categories', () => ({
  useCategoryStore: select({ categories: [], subscribe: noop }),
}));
vi.mock('@/stores/taskStatuses', () => ({
  useTaskStatusesStore: (selector: (s: unknown) => unknown) =>
    selector({ statuses: mocks.statuses, loading: false, error: false, subscribe: noop }),
}));
vi.mock('@/lib/repositories/aiSettings', () => ({
  subscribeTeamAiSettings: noop,
  EMPTY_AI_SETTINGS: { teamInstructions: '', presets: [] },
}));
vi.mock('@/lib/repositories/schedules', () => ({
  createSchedule: mocks.createSchedule,
  subscribeSchedules: (_teamId: string, cb: (items: unknown[], fromCache: boolean) => void) => {
    cb(mocks.schedules, false);
    return () => {};
  },
}));
vi.mock('@/lib/repositories/collabs', () => ({
  createCollabSession: mocks.createCollabSession,
  subscribeCollabSessions: (
    _teamId: string,
    cb: (items: unknown[], fromCache: boolean) => void
  ) => {
    cb([], false);
    return () => {};
  },
}));
vi.mock('@/lib/repositories/taskItems', () => ({
  fetchTaskItemsInStatuses: mocks.fetchTaskItemsInStatuses,
  firestoreTaskItemsPort: {
    newId: () => 'new-task',
    getItem: mocks.getItem,
    getItems: mocks.getItems,
    commit: mocks.commit,
  },
}));

import { AIChatPage } from '@/components/ai/AIChatPage';
import { useAIChatStore } from '@/stores/aiChat';
import type { Proposal } from '@/stores/aiChat';

const A: Proposal = {
  type: 'schedule',
  title: 'A予定',
  startAt: '2026-12-15T20:00:00',
  endAt: '2026-12-15T22:00:00',
};
const C: Proposal = { ...A, title: 'C予定' };
/** 存在しない taskId の task_update（操作層が「更新対象のタスクが見つかりません」で失敗する） */
const B: Proposal = { type: 'task_update', taskId: 'missing', changes: { title: 'B変更' } };
const T: Proposal = { type: 'task', title: 'Tタスク' };

const NOT_FOUND = '❌ 更新対象のタスクが見つかりません';
const UNKNOWN = '❌ 登録中にエラーが発生しました';
const rest = (n: number) =>
  `残りの提案 ${n} 件は「もう一度登録する」で登録できるよ。直すなら「修正する」を押してね。`;
const OLD_ERROR = '登録に失敗しました。もう一度お試しください。';
const CONFIRM_PLACEHOLDER = '「OK」で登録、修正内容も話せます';

describe('AI 相談の提案の登録', () => {
  let container: HTMLDivElement;
  let root: Root;
  const fetchMock = vi.fn();
  const store = () => useAIChatStore.getState();

  async function send(text: string) {
    const textarea = defined(container.querySelector('textarea'));
    const setValue = defined(
      defined(Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')).set
    );
    await act(async () => {
      setValue.call(textarea, text);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      defined(container.querySelector('form')).requestSubmit();
      // 応答の読み込みと、肯定の返答から始まる登録が終わるまで待つ
      await vi.waitFor(() => {
        expect(store().isLoading).toBe(false);
        expect(store().proposalStatus).not.toBe('loading');
      });
    });
  }

  /** 画面を開き、AI の応答として提案を出す */
  async function propose(proposals: Proposal[]) {
    const reply = `提案だよ\n${proposals
      .map((p) => `%%PROPOSAL%%${JSON.stringify(p)}%%/PROPOSAL%%`)
      .join('\n')}`;
    fetchMock.mockImplementation(async () => new Response(reply));
    await act(async () => root.render(<AIChatPage />));
    await send('登録して欲しい');
    expect(store().pendingProposals).toEqual(proposals);
  }

  const buttons = () => [...container.querySelectorAll('button')];
  const buttonLabels = () => buttons().map((b) => b.textContent);

  async function click(label: string) {
    const button = defined(buttons().find((b) => b.textContent === label));
    await act(async () => {
      button.click();
      await vi.waitFor(() => expect(store().proposalStatus).not.toBe('loading'));
    });
  }

  /** 会話に出ている最後のメッセージの文字列 */
  const lastMessage = () =>
    defined([...container.querySelectorAll('span.whitespace-pre-wrap')].at(-1)).textContent;
  /** 「登録済み」が出ている提案の行の文字列 */
  const registeredRows = () =>
    [...container.querySelectorAll('[data-slot="badge"]')].map(
      (b) => defined(b.parentElement).textContent
    );
  const placeholder = () => defined(container.querySelector('textarea')).placeholder;
  const scheduleTitles = () =>
    mocks.createSchedule.mock.calls.map((c) => (c[1] as { title: string }).title);

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('fetch', fetchMock);
    Element.prototype.scrollIntoView = vi.fn();
    mocks.statuses = [
      { id: 'todo', name: 'todo', order: 0, color: '#000', role: null, icon: null } as TaskStatus,
    ];
    mocks.schedules = [];
    mocks.fetchTaskItemsInStatuses.mockResolvedValue([]);
    mocks.getItem.mockResolvedValue(null);
    mocks.getItems.mockResolvedValue([]);
    mocks.commit.mockResolvedValue(undefined);
    mocks.createSchedule.mockResolvedValue('s-id');
    mocks.createCollabSession.mockResolvedValue({ data: {} });
    useAIChatStore.getState().clearMessages();
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const m of [
      mocks.fetchTaskItemsInStatuses,
      mocks.getItem,
      mocks.getItems,
      mocks.commit,
      mocks.createSchedule,
      mocks.createCollabSession,
      fetchMock,
    ]) {
      m.mockReset();
    }
  });

  /** AC-1 の結果（A は登録済み、B が残る）になっていること */
  function expectAfterAB() {
    expect(registeredRows()).toHaveLength(1);
    expect(registeredRows()[0]).toContain('A予定');
    expect(buttonLabels()).toContain('もう一度登録する（1件）');
    expect(buttonLabels()).toContain('修正する');
    expect(container.textContent).not.toContain(OLD_ERROR);
    expect(placeholder()).toBe(CONFIRM_PLACEHOLDER);
    expect(store().pendingProposals).toEqual([B]);
  }

  it('AC-1: [A, B] は A を登録し、登録できた分・理由・残りの 3 行を伝え、残りを登録し直せる', async () => {
    await propose([A, B]);
    await click('まとめて登録する（2件）');

    expect(scheduleTitles()).toEqual(['A予定']);
    expect(lastMessage()).toBe(
      ['「A予定」をスケジュールに追加したよ。', NOT_FOUND, rest(1)].join('\n')
    );
    expectAfterAB();
  });

  it('AC-2: 「もう一度登録する」は残りだけを登録し、A を二重に登録しない', async () => {
    await propose([A, B]);
    await click('まとめて登録する（2件）');
    await click('もう一度登録する（1件）');

    expect(scheduleTitles()).toEqual(['A予定']);
    expect(lastMessage()).toBe([NOT_FOUND, rest(1)].join('\n'));
    expectAfterAB();
  });

  it('AC-3: [A, B, C] は B で止め、C を登録しない', async () => {
    await propose([A, B, C]);
    await click('まとめて登録する（3件）');

    expect(scheduleTitles()).toEqual(['A予定']);
    expect(store().pendingProposals).toEqual([B, C]);
    expect(lastMessage()).toContain(rest(2));
    expect(buttonLabels()).toContain('もう一度登録する（2件）');
    expect(registeredRows()).toHaveLength(1);
    expect(registeredRows()[0]).toContain('A予定');
  });

  it('AC-4: [B, A] は 1 件も登録せず、タスクを読み直さない', async () => {
    await propose([B, A]);
    await click('まとめて登録する（2件）');

    expect(mocks.createSchedule).not.toHaveBeenCalled();
    expect(lastMessage()).toBe([NOT_FOUND, rest(2)].join('\n'));
    expect(registeredRows()).toEqual([]);
    expect(buttonLabels()).toContain('もう一度登録する（2件）');
    expect(mocks.fetchTaskItemsInStatuses).toHaveBeenCalledTimes(1);
  });

  it('AC-5・AC-6: 操作層以外のエラーは定型の理由を伝えてコンソールに残し、直れば残りを登録して完了にする', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('network');
    mocks.createSchedule.mockImplementation(async (_teamId: string, data: { title: string }) => {
      if (data.title === 'C予定') throw failure;
      return 's-id';
    });
    await propose([A, C]);
    await click('まとめて登録する（2件）');

    expect(lastMessage()).toBe(
      ['「A予定」をスケジュールに追加したよ。', UNKNOWN, rest(1)].join('\n')
    );
    expect(consoleError).toHaveBeenCalledWith(expect.any(String), failure);
    expect(registeredRows()).toHaveLength(1);
    expect(registeredRows()[0]).toContain('A予定');
    expect(buttonLabels()).toContain('もう一度登録する（1件）');
    expect(store().pendingProposals).toEqual([C]);

    mocks.createSchedule.mockReset();
    mocks.createSchedule.mockResolvedValue('s-id');
    await click('もう一度登録する（1件）');

    // A は通算 1 回（上の mockReset の前）で、ここでは C だけ
    expect(scheduleTitles()).toEqual(['C予定']);
    expect(container.textContent).toContain('登録しました！');
    expect(container.textContent).toContain('確認する →');
    expect(registeredRows()).toEqual([]);
    expect(lastMessage()).toBe(
      '完了したよ！「C予定」をスケジュールに追加したよ 🎉 他にも何かあれば気軽に話しかけてね！'
    );
    expect(store().pendingProposals).toEqual([]);
  });

  it('AC-7: 全件登録できるときは、今と同じ完了の表示とメッセージ', async () => {
    await propose([A, C]);
    await click('まとめて登録する（2件）');

    expect(scheduleTitles()).toEqual(['A予定', 'C予定']);
    expect(container.textContent).toContain('登録しました！');
    expect(container.textContent).toContain('確認する →');
    expect(registeredRows()).toEqual([]);
    expect(lastMessage()).toBe(
      '完了したよ！「A予定」をスケジュールに追加、「C予定」をスケジュールに追加したよ 🎉 他にも何かあれば気軽に話しかけてね！'
    );
  });

  it('AC-8: 途中で失敗した後の「OK」は、AI を呼ばずに残りを登録する', async () => {
    await propose([A, B]);
    await click('まとめて登録する（2件）');
    await send('OK');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store().messages.at(-2)).toMatchObject({ role: 'user', content: 'OK' });
    expect(scheduleTitles()).toEqual(['A予定']);
    expect(lastMessage()).toBe([NOT_FOUND, rest(1)].join('\n'));
    expectAfterAB();
  });

  it('AC-9: 「修正する」は残りを破棄し、登録できた分のメッセージは次の送信の履歴に入る', async () => {
    await propose([A, B]);
    await click('まとめて登録する（2件）');
    await click('修正する');

    expect(container.querySelector('[data-slot="badge"]')).toBeNull();
    expect(buttonLabels()).not.toContain('修正する');
    expect(lastMessage()).toBe('わかった！どこを修正したい？教えてね。');
    expect(store().pendingProposals).toEqual([]);

    fetchMock.mockImplementation(async () => new Response('わかった'));
    await send('B はやめる');
    const body = JSON.parse(defined(fetchMock.mock.calls.at(-1))[1].body as string);
    expect(body.messages).toContainEqual({
      role: 'assistant',
      content: ['「A予定」をスケジュールに追加したよ。', NOT_FOUND, rest(1)].join('\n'),
    });
  });

  it('AC-10: タスクを登録できたら、途中で失敗してもコンテキストのタスクを読み直す', async () => {
    await propose([T, B]);
    expect(mocks.fetchTaskItemsInStatuses).toHaveBeenCalledTimes(1);
    await click('まとめて登録する（2件）');

    expect(mocks.commit).toHaveBeenCalledTimes(1);
    expect(mocks.fetchTaskItemsInStatuses).toHaveBeenCalledTimes(2);
    expect(lastMessage().split('\n')[0]).toBe('「Tタスク」をタスクに追加したよ。');
  });

  it('AC-11: [B] だけの「更新する」も、理由と残りを伝えて登録し直せる', async () => {
    await propose([B]);
    await click('更新する');

    expect(lastMessage()).toBe([NOT_FOUND, rest(1)].join('\n'));
    expect(buttonLabels()).toContain('もう一度登録する（1件）');
    expect(buttonLabels()).toContain('修正する');
  });

  it.each([
    ['1 日の終日', '2026-05-21', '2026-05-22', true, true],
    ['複数日の終日', '2026-05-21', '2026-05-24', true, true],
    ['false', '2026-05-21', '2026-05-22', false, false],
    ['指定なし', '2026-05-21', '2026-05-22', undefined, false],
  ])('#638: schedule の allDay（%s）', async (_name, from, to, allDay, expected) => {
    const startAt = `${from}T00:00:00`;
    const endAt = `${to}T00:00:00`;
    await propose([{ ...A, startAt, endAt, allDay }]);
    await click('登録する');

    expect(mocks.createSchedule.mock.calls[0][1]).toMatchObject({
      allDay: expected,
      startAt: new Date(`${startAt}+09:00`),
      endAt: new Date(`${endAt}+09:00`),
    });
  });

  /** 応答（fetch）を、テストが終わらせるまで返さないようにする */
  function holdReply() {
    const reply = Promise.withResolvers<Response>();
    fetchMock.mockImplementationOnce(() => reply.promise);
    return {
      succeed: (body: string) => act(async () => reply.resolve(new Response(body))),
      fail: () => act(async () => reply.reject(new Error('network'))),
    };
  }

  /** 入力して送信する。応答は待たない */
  async function submit(text: string) {
    const textarea = defined(container.querySelector('textarea'));
    const setValue = defined(
      defined(Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')).set
    );
    await act(async () => {
      setValue.call(textarea, text);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => defined(container.querySelector('form')).requestSubmit());
  }

  const button = (label: string) => defined(buttons().find((b) => b.textContent === label));
  const resetButton = () =>
    defined(container.querySelector<HTMLButtonElement>('[aria-label="会話をリセット"]'));
  const replyWith = (p: Proposal) => `直したよ\n%%PROPOSAL%%${JSON.stringify(p)}%%/PROPOSAL%%`;

  describe('応答待ちの間', () => {
    it('AC-1・AC-2: 登録のボタンは押せず、肯定の返答も受け付けない', async () => {
      await propose([A, C]);
      holdReply();
      await submit('Cは直して');

      const register = button('まとめて登録する（2件）');
      expect(register.disabled).toBe(true);
      await act(async () => register.click());
      await submit('OK');
      await submit('もう一つ');

      expect(mocks.createSchedule).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(store().proposalStatus).toBe('pending');
    });

    it('AC-1: 「もう一度登録する」も押せず、応答が失敗で終われば押せる', async () => {
      await propose([B]);
      await click('更新する');
      const reply = holdReply();
      await submit('直して');
      expect(button('もう一度登録する（1件）').disabled).toBe(true);

      await reply.fail();
      expect(button('もう一度登録する（1件）').disabled).toBe(false);
    });

    it('AC-3: 応答の新しい提案は「未登録」のカードで出て、登録できる', async () => {
      await propose([A, C]);
      const reply = holdReply();
      await submit('直して');
      await reply.succeed(replyWith(T));

      expect(container.textContent).not.toContain('登録しました！');
      expect(store().proposalStatus).toBe('pending');
      expect(button('登録する').disabled).toBe(false);
    });

    it.each([
      ['提案つきで成功', (r: ReturnType<typeof holdReply>) => r.succeed(replyWith(T))],
      ['失敗', (r: ReturnType<typeof holdReply>) => r.fail()],
    ])('AC-4: リセット前の応答が%sしても、次の会話を変えない', async (_name, finish) => {
      await propose([A]);
      const first = holdReply();
      await submit('1 通目');
      await act(async () => resetButton().click());
      holdReply();
      await submit('2 通目');

      await finish(first);

      expect(store().isLoading).toBe(true);
      expect(store().messages.map((m) => m.content)).toEqual(['2 通目', '']);
      expect(store().pendingProposals).toEqual([]);
      expect(container.textContent).not.toContain('エラーが発生しました');
      await submit('3 通目');
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it.each([
      ['成功', () => Promise.resolve('s-id')],
      ['失敗', () => Promise.reject(new Error('network'))],
    ])('AC-5: 登録の実行中はリセットできず、%sで終わればできる', async (_name, result) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const gate = Promise.withResolvers<void>();
      mocks.createSchedule.mockImplementation(() => gate.promise.then(result));
      await propose([A]);
      await act(async () => button('登録する').click());
      expect(resetButton().disabled).toBe(true);

      await act(async () => gate.resolve());
      expect(resetButton().disabled).toBe(false);
    });

    it('AC-6: 「修正する」を押しても、届いた提案のカードが出て登録できる', async () => {
      await propose([A, C]);
      const reply = holdReply();
      await submit('直して');
      await click('修正する');
      await reply.succeed(replyWith(T));

      await click('登録する');
      expect(mocks.commit).toHaveBeenCalledTimes(1);
      expect(mocks.createSchedule).not.toHaveBeenCalled();
    });

    it.each([
      ['提案なしで成功', (r: ReturnType<typeof holdReply>) => r.succeed('どこを直す？')],
      ['失敗', (r: ReturnType<typeof holdReply>) => r.fail()],
    ])('AC-7: 「修正する」で破棄したカードは、応答が%sしても戻らない', async (_name, finish) => {
      await propose([A, C]);
      const reply = holdReply();
      await submit('直して');
      await click('修正する');
      await finish(reply);

      expect(buttonLabels()).not.toContain('修正する');
      expect(store().pendingProposals).toEqual([]);
    });
  });

  describe('提案の検査（AI-011-1〜AI-011-4）', () => {
    const UNREADABLE =
      '❌ 読み取れなかった提案があるよ。その分は登録できないから、もう一度頼んでね。';
    const COMM_ERROR = 'エラーが発生しました。もう一度お試しください。';
    const block = (p: unknown) => `%%PROPOSAL%%${JSON.stringify(p)}%%/PROPOSAL%%`;
    const VALID: Proposal = { type: 'task', title: '有効タスク' };
    const valid = block(VALID);
    const invalid = block({
      type: 'schedule',
      title: '無効予定',
      startAt: '2026-12-15',
      endAt: '2026-12-15',
    });
    const unclosed = '%%PROPOSAL%%{"type":"ta';

    async function ask(reply: string) {
      fetchMock.mockImplementation(async () => new Response(reply));
      await act(async () => root.render(<AIChatPage />));
      await send('登録して欲しい');
    }

    /** 応答の本文を少しずつ届ける */
    async function streamReply() {
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const writer = writable.getWriter();
      fetchMock.mockImplementationOnce(async () => new Response(readable));
      await act(async () => root.render(<AIChatPage />));
      await submit('登録して欲しい');
      return {
        push: (text: string) => act(async () => writer.write(new TextEncoder().encode(text))),
        close: () =>
          act(async () => {
            await writer.close();
            await vi.waitFor(() => expect(store().isLoading).toBe(false));
          }),
        fail: () =>
          act(async () => {
            await writer.abort(new Error('network'));
            await vi.waitFor(() => expect(store().isLoading).toBe(false));
          }),
      };
    }

    const bubbles = () => [...container.querySelectorAll('.rounded-\\[18px\\]')];
    const lastBubble = () => defined(bubbles().at(-1));
    const alerts = () =>
      [...container.querySelectorAll('[role="alert"]')].map((e) => e.textContent);
    const dots = (bubble: Element) => bubble.querySelectorAll('.animate-bounce').length;
    /** 提案カードが出ていない（登録も修正もできない） */
    function expectNoCard() {
      expect(buttonLabels().filter((l) => /登録|更新する|修正する/.test(l))).toEqual([]);
    }
    const lastRequest = () =>
      JSON.parse(defined(fetchMock.mock.calls.at(-1))[1].body as string) as {
        messages: Array<{ role: string; content: string }>;
      };
    function expectNothingRegistered() {
      expect(mocks.createSchedule).not.toHaveBeenCalled();
      expect(mocks.createCollabSession).not.toHaveBeenCalled();
      expect(mocks.commit).not.toHaveBeenCalled();
    }

    it('AC-1: 有効な 2 件だけなら、カードに 2 件が出て、文言は出ない', async () => {
      await ask(valid + block({ ...VALID, title: '有効タスク2' }));
      expect(button('まとめて登録する（2件）').disabled).toBe(false);
      expect(container.textContent).toContain('有効タスク2');
      expect(alerts()).toEqual([]);
    });

    it('AC-2: 無効と有効が混ざれば、本文・文言・カードの順に出て、有効なものだけを登録する', async () => {
      await ask(`本文\n${invalid}\n${valid}`);
      expect(lastBubble().textContent).toMatch(
        new RegExp(`^本文${UNREADABLE}.*有効タスク.*登録する`)
      );
      expect(alerts()).toEqual([UNREADABLE]);
      expect(container.textContent).not.toContain('無効予定');

      await click('登録する');
      expect(mocks.commit).toHaveBeenCalledTimes(1);
      expect(mocks.createSchedule).not.toHaveBeenCalled();
      expect(lastMessage()).toContain('「有効タスク」をタスクに追加');
    });

    it.each([
      [
        'AC-3: 本文と無効 2 件なら、本文と文言（1 回）',
        `本文\n${invalid}${invalid}`,
        `本文${UNREADABLE}`,
      ],
      ['AC-4: 無効 1 件だけなら、文言だけ', invalid, UNREADABLE],
      ['AC-7: JSON として読めなければ、文言だけ', '%%PROPOSAL%%{bad%%/PROPOSAL%%', UNREADABLE],
    ])('%sが出て、カードは出ない', async (_name, reply, expected) => {
      await ask(reply);
      expect(lastBubble().textContent).toBe(expected);
      expect(alerts()).toEqual([UNREADABLE]);
      expectNoCard();
    });

    describe.each([
      '2026-12-15',
      '2026-12',
      '2026-12-15T20:00Z',
      '2026-12-15T20:00+09:00',
      '2026-02-30T10:00:00',
    ])('AC-5: 形式外の日時 %s', (value) => {
      it.each([
        ['schedule の startAt', { ...A, startAt: value }],
        [
          'collab の proposedDates の 1 つ',
          {
            type: 'collab',
            title: 'コラボ',
            partnerName: '相手',
            proposedDates: ['2026-12-15T20:00:00', value],
          },
        ],
      ])('%sにあれば、カードに出さず文言を出す', async (_name, proposal) => {
        await ask(block(proposal));
        expect(alerts()).toEqual([UNREADABLE]);
        expectNoCard();
        expect(store().pendingProposals).toEqual([]);
        await send('OK');
        expectNothingRegistered();
      });
    });

    it.each([
      ['2026-12-15T20:00', 0],
      ['2026-12-15T20:00:00', 0],
      ['2026-12-15T20:00:00.123', 123],
      ['2026-12-15T20:00:00+09:00', 0],
    ])('AC-6: startAt が %s なら、JST の 20:00 で登録する', async (startAt, ms) => {
      await ask(block({ ...A, startAt }));
      expect(alerts()).toEqual([]);
      await click('登録する');
      expect(mocks.createSchedule.mock.calls[0][1]).toMatchObject({
        startAt: new Date(Date.UTC(2026, 11, 15, 11, 0, 0, ms)),
      });
    });

    it('AC-8・AC-9: 閉じていないブロックは、応答待ちの間は隠すだけにし、終わると文言を出す', async () => {
      const reply = await streamReply();
      await reply.push(`本文\n${valid}\n${unclosed}`);
      expect(lastBubble().textContent).toBe('本文');
      expect(alerts()).toEqual([]);

      await reply.close();
      expect(lastBubble().textContent).toMatch(new RegExp(`^本文${UNREADABLE}.*有効タスク`));
      expect(button('登録する').disabled).toBe(false);
      expect(container.textContent).not.toContain('%%PROPOSAL%%');
      expect(container.textContent).not.toContain('{"type":"ta');
    });

    it('AC-10: 待っている応答に出す文字が無い間は、読み込み中の点を出す', async () => {
      const reply = await streamReply();
      await reply.push(unclosed);
      expect(dots(lastBubble())).toBe(3);
      expect(lastBubble().textContent).toBe('');
      expect(alerts()).toEqual([]);

      await reply.close();
      expect(dots(lastBubble())).toBe(0);
      expect(lastBubble().textContent).toBe(UNREADABLE);
    });

    it('AC-11: 途中で失敗しても、届いた分の文言とカードに加えて、通信のエラーを出す', async () => {
      const reply = await streamReply();
      await reply.push(`本文\n${valid}\n${unclosed}`);
      await reply.fail();
      expect(lastBubble().textContent).toMatch(new RegExp(`^本文${UNREADABLE}.*有効タスク`));
      expect(button('登録する').disabled).toBe(false);
      expect(container.textContent).toContain(COMM_ERROR);
      expect(container.textContent).not.toContain('{"type":"ta');
    });

    it.each([
      ['AC-12: 確認待ちの', async () => propose([A])],
      [
        'AC-13: 途中で失敗した',
        async () => {
          await propose([A, B]);
          await click('まとめて登録する（2件）');
          expect(buttonLabels()).toContain('もう一度登録する（1件）');
          mocks.createSchedule.mockClear();
        },
      ],
      [
        'AC-21: 登録が終わった',
        async () => {
          await propose([A]);
          await click('登録する');
          expect(container.textContent).toContain('登録しました！');
          mocks.createSchedule.mockClear();
        },
      ],
    ])('%sカードは、無効だけの応答で消え、「OK」は AI に送る', async (_name, prepare) => {
      await prepare();
      fetchMock.mockImplementation(async () => new Response(invalid));
      await send('直して');
      expectNoCard();
      expect(container.textContent).not.toContain('登録しました！');
      expect(container.textContent).not.toContain('確認する →');
      expect(lastBubble().textContent).toBe(UNREADABLE);
      expect(placeholder()).toBe('メッセージを入力...');

      const calls = fetchMock.mock.calls.length;
      await send('OK');
      expect(fetchMock).toHaveBeenCalledTimes(calls + 1);
      expectNothingRegistered();
    });

    it('AC-14: 提案を含まない応答では、カードが残って登録できる', async () => {
      await propose([A]);
      fetchMock.mockImplementation(async () => new Response('なるほど'));
      await send('ちょっと待って');
      expect(alerts()).toEqual([]);
      await click('登録する');
      expect(scheduleTitles()).toEqual(['A予定']);
    });

    it('AC-15: 応答待ちの間に「修正する」を押しても、文言はその応答の吹き出しに、終わってから出る', async () => {
      await propose([A]);
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const writer = writable.getWriter();
      fetchMock.mockImplementationOnce(async () => new Response(readable));
      await submit('直して');
      await act(async () => writer.write(new TextEncoder().encode(invalid)));
      await click('修正する');
      expect(alerts()).toEqual([]);
      expect(dots(defined(bubbles().at(-2)))).toBe(3);

      await act(async () => {
        await writer.close();
        await vi.waitFor(() => expect(store().isLoading).toBe(false));
      });
      expect(defined(bubbles().at(-2)).textContent).toBe(UNREADABLE);
      expect(lastBubble().textContent).toBe('わかった！どこを修正したい？教えてね。');
      expect(alerts()).toEqual([UNREADABLE]);
      expectNoCard();
    });

    it('AC-16: リセットした後に前の応答が無効だけで終わっても、何も出ない', async () => {
      await propose([A]);
      const reply = holdReply();
      await submit('直して');
      await act(async () => resetButton().click());
      await reply.succeed(invalid);
      expect(alerts()).toEqual([]);
      expect(bubbles()).toEqual([]);
      expect(store().pendingProposals).toEqual([]);
    });

    it('AC-17: 履歴にはブロックを含む全文を送り、前の応答の文言は応答待ちの間も出たまま', async () => {
      const full = `本文\n${invalid}${invalid}`;
      await ask(full);
      const reply = holdReply();
      await submit('もう一度');
      expect(alerts()).toEqual([UNREADABLE]);
      expect(lastRequest().messages).toEqual([
        { role: 'user', content: '登録して欲しい' },
        { role: 'assistant', content: full },
        { role: 'user', content: 'もう一度' },
      ]);
      await reply.succeed('はい');
      expect(alerts()).toEqual([UNREADABLE]);
    });

    it('AC-18: 利用者が送ったブロックは、入力のとおりに出す', async () => {
      fetchMock.mockImplementation(async () => new Response('はい'));
      await act(async () => root.render(<AIChatPage />));
      await send(valid);
      expect(defined(bubbles().at(-2)).textContent).toBe(valid);
      expect(alerts()).toEqual([]);
      expectNoCard();
    });

    it.each([
      ['101 文字の title', { type: 'task', title: 'あ'.repeat(101) }],
      ['空文字の dueDate', { ...VALID, dueDate: '' }],
      ['null の description', { ...A, description: null }],
      ['空の changes', { type: 'task_update', taskId: 'x', changes: {} }],
      ['task の dueDate が 2026/12/15', { ...VALID, dueDate: '2026/12/15' }],
      [
        'changes.dueDate が 2026/12/15',
        { type: 'task_update', taskId: 'x', changes: { dueDate: '2026/12/15' } },
      ],
      ['文字列の allDay', { ...A, allDay: 'true' }],
      ['4 種に無い type', { type: 'update', taskId: 'x', changes: { title: '変更' } }],
    ])('AC-20: %sは、カードに出さず文言を出す', async (_name, proposal) => {
      await ask(block(proposal));
      expect(lastBubble().textContent).toBe(UNREADABLE);
      expectNoCard();
    });
  });

  describe('登録の実行中に画面を離れて戻る', () => {
    async function remount() {
      act(() => root.unmount());
      root = createRoot(container);
      await act(async () => root.render(<AIChatPage />));
    }

    /** タイトルごとに、テストが終わらせるまで schedule の登録を返さないようにする */
    function holdSchedules() {
      const gates = new Map<string, PromiseWithResolvers<string>>();
      mocks.createSchedule.mockImplementation((_teamId: string, data: { title: string }) => {
        const gate = Promise.withResolvers<string>();
        gates.set(data.title, gate);
        return gate.promise;
      });
      return {
        succeed: (title: string) => act(async () => defined(gates.get(title)).resolve('s-id')),
        fail: (title: string) =>
          act(async () => defined(gates.get(title)).reject(new Error('network'))),
      };
    }

    const reads = () => mocks.fetchTaskItemsInStatuses.mock.calls.length;

    it('戻った後に登録が成功して終わると 1 回読み直し、コンテキストと差分表示に使う', async () => {
      const schedules = holdSchedules();
      await propose([A, T]);
      await act(async () => button('まとめて登録する（2件）').click());
      await remount();
      expect(reads()).toBe(2);

      mocks.fetchTaskItemsInStatuses.mockResolvedValue([
        {
          id: 'new-task',
          title: 'Tタスク',
          columnId: 'todo',
          categoryId: null,
          description: null,
          assigneeId: null,
          dueAt: null,
          parentId: null,
          ancestorIds: [],
          order: 0,
        },
      ]);
      await schedules.succeed('A予定');

      expect(store().proposalStatus).toBe('done');
      expect(reads()).toBe(3);

      const update: Proposal = {
        type: 'task_update',
        taskId: 'new-task',
        changes: { title: '新しい名前' },
      };
      fetchMock.mockImplementation(async () => new Response(replyWith(update)));
      await send('名前を変えて');

      const body = JSON.parse(defined(fetchMock.mock.calls.at(-1))[1].body as string);
      expect(body.context.tasks).toEqual([
        expect.objectContaining({ id: 'new-task', title: 'Tタスク' }),
      ]);
      expect(container.textContent).toContain('タイトル: Tタスク → 新しい名前');
      expect(container.textContent).not.toContain('（タスクが見つかりません）');
    });

    it.each([
      ['途中で失敗しても 1 件登録できていれば 1 回読み直す', 'succeed', 3],
      ['1 件も登録できなければ読み直さない', 'fail', 2],
    ] as const)('%s', async (_name, first, expected) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const schedules = holdSchedules();
      await propose([A, C]);
      await act(async () => button('まとめて登録する（2件）').click());
      await remount();

      await schedules[first]('A予定');
      if (first === 'succeed') await schedules.fail('C予定');

      expect(store().proposalStatus).toBe('error');
      expect(reads()).toBe(expected);
    });

    it('登録が終わった後に開いたときは、開いたときの 1 回だけ読む', async () => {
      const schedules = holdSchedules();
      await propose([A]);
      await act(async () => button('登録する').click());
      act(() => root.unmount());
      await schedules.succeed('A予定');
      expect(reads()).toBe(1);

      root = createRoot(container);
      await act(async () => root.render(<AIChatPage />));
      expect(reads()).toBe(2);
    });
  });

  describe('実行環境の時刻帯が UTC', () => {
    const originalTz = process.env.TZ;
    beforeEach(() => {
      process.env.TZ = 'UTC';
    });
    afterEach(() => {
      vi.useRealTimers();
      process.env.TZ = originalTz;
    });

    it('AC-12: AI に渡すスケジュールの開始・終了は JST の表記', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      // JST 2026-12-14 03:00
      vi.setSystemTime(new Date(Date.UTC(2026, 11, 13, 18)));
      mocks.schedules = [
        {
          title: '配信',
          startAt: new Date(Date.UTC(2026, 11, 14, 20 - 9)),
          endAt: new Date(Date.UTC(2026, 11, 14, 22 - 9)),
          allDay: false,
        },
        {
          title: '遠征',
          // 終日 JST 12/15〜12/16（終了は排他的に 12/17 00:00）
          startAt: new Date(Date.UTC(2026, 11, 15, -9)),
          endAt: new Date(Date.UTC(2026, 11, 17, -9)),
          allDay: true,
        },
      ];
      fetchMock.mockImplementation(async () => new Response('はい'));
      await act(async () => root.render(<AIChatPage />));
      await send('今週の予定は？');

      const body = JSON.parse(defined(fetchMock.mock.calls.at(-1))[1].body as string);
      expect(body.context.schedules).toEqual([
        { title: '配信', startAt: '2026/12/14 20:00', endAt: '2026/12/14 22:00', allDay: false },
        { title: '遠征', startAt: '2026/12/15 00:00', endAt: '2026/12/16 00:00', allDay: true },
      ]);
    });

    it('AC-14: 時刻帯の指定が無い schedule の日時は JST として登録する', async () => {
      await propose([A]);
      await click('登録する');

      const data = mocks.createSchedule.mock.calls[0][1] as { startAt: Date; endAt: Date };
      expect(data.startAt.toISOString()).toBe('2026-12-15T11:00:00.000Z');
      expect(data.endAt.toISOString()).toBe('2026-12-15T13:00:00.000Z');
    });

    it('AC-15: 時刻帯の指定（+09:00・Z）があれば、それに従う', async () => {
      await propose([
        { ...A, startAt: '2026-12-15T20:00:00+09:00', endAt: '2026-12-15T13:00:00Z' },
      ]);
      await click('登録する');

      const data = mocks.createSchedule.mock.calls[0][1] as { startAt: Date; endAt: Date };
      expect(data.startAt.toISOString()).toBe('2026-12-15T11:00:00.000Z');
      expect(data.endAt.toISOString()).toBe('2026-12-15T13:00:00.000Z');
    });

    it('AC-16: 時刻帯の指定が無い collab の候補日時は JST として登録する', async () => {
      await propose([
        {
          type: 'collab',
          title: 'コラボ',
          partnerName: '相手',
          proposedDates: ['2026-12-15T20:00:00'],
        },
      ]);
      await click('登録する');

      expect(mocks.createCollabSession).toHaveBeenCalledWith(
        expect.objectContaining({ proposedDates: ['2026-12-15T11:00:00.000Z'] })
      );
    });
  });
});
