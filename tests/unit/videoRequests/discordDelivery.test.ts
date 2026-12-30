// @vitest-environment node
import { defined } from '../../helpers/defined';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  deliveryModal,
  handleDelivery,
} from '@/app/api/discord/interactions/handlers/handleVideoDelivery';
import { docsIn, resetFakeFirestore, store } from './fakeFirestore';

vi.mock('@/lib/firebase/admin', async () => {
  const fake = await import('./fakeFirestore');
  return { getAdminFirestore: () => fake.db };
});
const snowflake = '123456789012345678';
const input = {
  kind: 'submit' as const,
  teamId: 'team',
  requestId: 'request',
  guild: 'guild',
  channel: 'video-thread',
  user: snowflake,
  interaction: 'receipt',
  app: 'app',
  token: 'token',
  url: 'https://example.com/delivery',
  note: '字幕修正済み',
};
const thumbInput = {
  ...input,
  kind: 'thumb' as const,
  channel: 'thumb-thread',
  buttonId: '111111111111111111',
};
const request = () => defined(store.get('teams/team/videoRequests/request'));
const item = (id: string) => defined(store.get(`teams/team/taskItems/${id}`));
const events = () => docsIn('teams/team/taskItemEvents');
const at = { toDate: () => new Date('2026-12-01T00:00:00+09:00') };
const dated = { createdAt: at, updatedAt: at };

function setup(overrides: Record<string, unknown> = {}) {
  store.set('teams/team/discord/config', { guildId: 'guild' });
  store.set('teams/team/videoRequests/request', {
    status: 'in_progress',
    thumbnailStatus: 'in_progress',
    taskId: 'video-task',
    thumbnailTaskId: 'thumb-task',
    discordTransport: 'integrated',
    reviewTaskColumnId: 'review',
    discord: {
      guildId: 'guild',
      editorThreadIds: ['video-thread'],
      thumbnailThreadId: 'thumb-thread',
    },
    discordRouting: { thumbnailLongIds: ['222222222222222222'] },
    ...overrides,
  });
  for (const id of ['video-task', 'thumb-task'])
    store.set(`teams/team/taskItems/${id}`, {
      title: id,
      columnId: 'doing',
      ancestorIds: [],
      ...dated,
    });
  const network = vi.fn(async (url: string) =>
    url.includes('/messages?')
      ? Response.json([
          {
            id: '333333333333333333',
            author: { id: snowflake },
            attachments: [{ content_type: 'image/png' }],
          },
        ])
      : Response.json({})
  );
  vi.stubGlobal('fetch', network);
  return { network };
}
beforeEach(() => {
  resetFakeFirestore();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('動画のボタンは同じチーム・依頼に納品する入力フォームを開く', () => {
  const modal = deliveryModal('vr:video:team:request');
  expect(modal.type).toBe(9);
  expect(modal.data.custom_id).toBe('vr:submit:team:request');
  expect(modal.data.components.map((row) => row.components[0].required)).toEqual([true, false]);
});
it('AC-67: 納品URLと共有事項を保存し、動画のタスクを操作者なしで確認待ちへ移す', async () => {
  const { network } = setup();
  await handleDelivery(input);
  expect(item('video-task')).toMatchObject({ columnId: 'review', updatedBy: 'discord-bot' });
  expect(item('thumb-task')).toMatchObject({ columnId: 'doing' });
  expect(events()).toEqual([
    expect.objectContaining({
      itemId: 'video-task',
      type: 'item.status_changed',
      before: 'doing',
      after: { columnId: 'review', descendantCount: 0 },
      actorId: null,
      source: 'discord',
      seq: 0,
      opId: expect.any(String),
    }),
  ]);
  expect(request()).toMatchObject({ status: 'review_requested' });
  expect(network).toHaveBeenCalledWith(
    expect.stringContaining('messages/@original'),
    expect.objectContaining({ body: expect.stringContaining('字幕修正済み') })
  );
});
it.each([{ guild: 'another' }, { channel: 'wrong-thread' }, { url: 'file:///invalid' }])(
  '不正な納品元やURLではタスクを更新しない',
  async (override) => {
    setup();
    await handleDelivery({ ...input, ...override });
    expect(item('video-task')).toMatchObject({ columnId: 'doing' });
    expect(events()).toEqual([]);
  }
);
it('AC-68: 同じDiscord操作を再配信しても納品記録と通知は増えない', async () => {
  setup();
  await handleDelivery(input);
  const before = new Map(store);
  const network = vi.fn(async () => Response.json({}));
  vi.stubGlobal('fetch', network);
  await handleDelivery(input);
  expect(new Map(store)).toEqual(before);
  expect(network).not.toHaveBeenCalled();
});
it('サムネ再納品は投稿者の新画像を記録し設定担当者にお礼を返す', async () => {
  const { network } = setup({ thumbnailMessageId: '222222222222222222' });
  await handleDelivery(thumbInput);
  expect(request()).toMatchObject({
    thumbnailMessageId: '333333333333333333',
    thumbnailStatus: 'review_requested',
  });
  expect(item('thumb-task')).toMatchObject({ columnId: 'review', updatedBy: 'discord-bot' });
  expect(network).toHaveBeenLastCalledWith(
    expect.stringContaining('@original'),
    expect.objectContaining({ body: expect.stringContaining('<@222222222222222222>') })
  );
  expect(network).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.objectContaining({ body: expect.stringContaining('修正ありがとう！') })
  );
});
it('納品でタスクの配下も確認待ちへ移し、記録は対象の 1 件だけ', async () => {
  setup();
  store.set('teams/team/taskItems/child', {
    title: '子',
    columnId: 'todo',
    parentId: 'video-task',
    ancestorIds: ['video-task'],
    ...dated,
  });
  await handleDelivery(input);
  expect(item('child')).toMatchObject({ columnId: 'review' });
  expect(events()).toHaveLength(1);
});
it.each([input, thumbInput])(
  'AC-74: タスクが無ければ納品は失敗し、依頼は変わらない',
  async (delivery) => {
    const { network } = setup();
    store.delete('teams/team/taskItems/video-task');
    store.delete('teams/team/taskItems/thumb-task');
    const before = structuredClone(request());
    await handleDelivery(delivery);
    expect(request()).toEqual(before);
    expect(docsIn('teams/team/videoRequests/request/deliveryInteractions')).toEqual([]);
    expect(network).toHaveBeenLastCalledWith(
      expect.stringContaining('messages/@original'),
      expect.objectContaining({ body: expect.stringContaining('納品を処理できませんでした') })
    );
  }
);
