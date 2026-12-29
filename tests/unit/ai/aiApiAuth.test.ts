// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** AI API（POST /api/ai/chat・/api/ai/extract）は、ログインとベータの対象を確認するまで本文を読まず、AI を呼ばない */

const mocks = vi.hoisted(() => ({
  streamText: vi.fn(),
  generateText: vi.fn(),
  verifyIdToken: vi.fn(),
  /** Firestore の文書（パス → 中身） */
  docs: new Map<string, Record<string, unknown>>(),
  readError: null as Error | null,
}));

vi.mock('ai', () => ({
  streamText: mocks.streamText,
  generateText: mocks.generateText,
  Output: { object: vi.fn() },
}));
vi.mock('@ai-sdk/anthropic', () => ({ anthropic: vi.fn() }));
vi.mock('@/lib/firebase/admin', () => ({
  getAdminAuth: () => ({ verifyIdToken: mocks.verifyIdToken }),
  getAdminFirestore: () => ({
    doc: (path: string) => ({
      get: async () => {
        if (mocks.readError) throw mocks.readError;
        return { exists: mocks.docs.has(path), data: () => mocks.docs.get(path) };
      },
    }),
  }),
}));

import { POST as chat } from '@/app/api/ai/chat/route';
import { POST as extract } from '@/app/api/ai/extract/route';

const request = (body: unknown, authorization?: string) =>
  new NextRequest('http://localhost/api/ai', {
    method: 'POST',
    headers: authorization ? { Authorization: authorization } : {},
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'test');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.verifyIdToken.mockImplementation(async (token: string) => {
    if (token !== 'valid') throw new Error('invalid token');
    return { uid: 'u1', email: 'Taro@Example.com' };
  });
  mocks.docs.clear();
  mocks.readError = null;
  mocks.streamText.mockReturnValue({ toTextStreamResponse: () => new Response('応答') });
  mocks.generateText.mockResolvedValue({ output: { type: 'task' } });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  mocks.streamText.mockReset();
  mocks.generateText.mockReset();
});

describe.each([
  { name: 'chat', post: chat, body: { messages: [{ role: 'user', content: 'こんにちは' }] } },
  { name: 'extract', post: extract, body: { text: '動画編集' } },
])('$name', ({ post, body }) => {
  it.each([
    ['トークンなし', undefined],
    ['無効なトークン', 'Bearer invalid'],
  ])('%s は 401 で、本文を読まず AI を呼ばない', async (_label, authorization) => {
    const req = request(body, authorization);
    const res = await post(req);

    expect(res.status).toBe(401);
    expect(req.bodyUsed).toBe(false);
    expect(mocks.streamText).not.toHaveBeenCalled();
    expect(mocks.generateText).not.toHaveBeenCalled();
  });

  it.each([
    ['ベータのスイッチの文書が無い', () => {}],
    ['スイッチが false', () => mocks.docs.set('app_config/beta', { enabled: false })],
    [
      'スイッチが true で、小文字にしたメールが対象者の一覧にある',
      () => {
        mocks.docs.set('app_config/beta', { enabled: true });
        mocks.docs.set('beta_allowlist/taro@example.com', {});
      },
    ],
  ])('%s なら通す', async (_label, arrange) => {
    arrange();
    const res = await post(request(body, 'Bearer valid'));

    expect(res.status).toBe(200);
    expect(mocks.streamText.mock.calls.length + mocks.generateText.mock.calls.length).toBe(1);
  });

  it.each([
    ['対象者の一覧に無い', { uid: 'u1', email: 'other@example.com' }],
    ['トークンにメールが無い', { uid: 'u1' }],
  ])('スイッチが true で %s なら 403 で、本文を読まず AI を呼ばない', async (_label, decoded) => {
    mocks.docs.set('app_config/beta', { enabled: true });
    mocks.docs.set('beta_allowlist/taro@example.com', {});
    mocks.verifyIdToken.mockResolvedValue(decoded);
    const req = request(body, 'Bearer valid');
    const res = await post(req);

    expect(res.status).toBe(403);
    expect(req.bodyUsed).toBe(false);
    expect(mocks.streamText).not.toHaveBeenCalled();
    expect(mocks.generateText).not.toHaveBeenCalled();
  });

  it('Firestore を読めなければ理由をログに残して 500 を返し、AI を呼ばない', async () => {
    mocks.readError = new Error('unavailable');
    const req = request(body, 'Bearer valid');
    const res = await post(req);

    expect(res.status).toBe(500);
    expect(console.error).toHaveBeenCalledWith(expect.any(String), mocks.readError);
    expect(req.bodyUsed).toBe(false);
    expect(mocks.streamText).not.toHaveBeenCalled();
    expect(mocks.generateText).not.toHaveBeenCalled();
  });
});

it('chat: 有効なトークンなら AI の応答を返す', async () => {
  const messages = [{ role: 'user', content: 'こんにちは' }];
  const res = await chat(request({ messages }, 'Bearer valid'));

  expect(res.status).toBe(200);
  expect(await res.text()).toBe('応答');
  expect(mocks.streamText).toHaveBeenCalledWith(expect.objectContaining({ messages }));
});

it('extract: 有効なトークンなら AI の抽出結果を返す', async () => {
  const res = await extract(request({ text: '動画編集' }, 'Bearer valid'));

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ type: 'task' });
  expect(mocks.generateText).toHaveBeenCalledTimes(1);
});
