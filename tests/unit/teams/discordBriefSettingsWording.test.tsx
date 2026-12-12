import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DiscordBriefSettings } from '@/components/team/DiscordBriefSettings';
import type { DiscordTeamConfig } from '@/types/entities';

/* 連携の設定画面（/integrations/discord）の「タスクのスレッドとダイジェスト」の節の文言と保存 */

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
  Response.json(url.startsWith('/api/discord/guild-channels') ? { channels: [] } : {})
);

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await act(async () =>
    root.render(
      <DiscordBriefSettings
        teamId="t1"
        idToken="token"
        config={{ briefThreadsEnabled: false } as DiscordTeamConfig}
        onSaved={() => {}}
      />
    )
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('AC-97: 見出しが「タスクのスレッドとダイジェスト」になり、「ブリーフ」「工程」「着手」の語が無い', () => {
  const text = container.textContent ?? '';
  expect(text).toContain('タスクのスレッドとダイジェスト');
  expect(text).toContain(
    '進め方から作った親タスクごとにスレッドを立て、子タスクの完了をボタンで報告できます。毎朝、締切・遅延のダイジェストを送ります。'
  );
  // Bot の権限の案内は続ける
  expect(text).toContain('「Botをサーバーに追加」を再実行してください');
  expect(text).toContain('進め方から作ったタスクにスレッドを立てる');
  expect(text).not.toMatch(/ブリーフ|工程|着手/);
});

it('AC-97: 設定の保存は、従来と同じ API へ同じ項目を送る', async () => {
  const save = [...container.querySelectorAll('button')].find((b) => b.textContent === '保存する')!;
  await act(async () => save.click());
  const [url, init] = fetchMock.mock.calls.at(-1)!;
  expect(url).toBe('/api/discord/update-brief-settings');
  expect(JSON.parse(init!.body as string)).toEqual({
    teamId: 't1',
    briefThreadsEnabled: false,
    briefChannelId: null,
    digestEnabled: true,
    digestChannelId: null,
    digestTime: '09:00',
  });
  expect(container.textContent).toContain('保存しました');
});
