import { defined } from '../../helpers/defined';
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
  const text = container.textContent;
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
  const save = defined(
    [...container.querySelectorAll('button')].find((b) => b.textContent === '保存する')
  );
  await act(async () => save.click());
  const [url, init] = defined(fetchMock.mock.calls.at(-1));
  expect(url).toBe('/api/discord/update-brief-settings');
  expect(JSON.parse(defined(init).body as string)).toEqual({
    teamId: 't1',
    briefThreadsEnabled: false,
    briefChannelId: null,
    digestEnabled: true,
    digestChannelId: null,
    digestTime: '09:00',
    taskReminderDays: [1],
  });
  expect(container.textContent).toContain('保存しました');
});

/** 「締切前リマインドを送る日」のチェックボックス（ラベル → チェックの有無） */
const reminderChecks = () =>
  Object.fromEntries(
    [...container.querySelectorAll('fieldset label')].map((l) => [
      l.textContent,
      defined(l.querySelector('input')).checked,
    ])
  );

it('AC-113: 設定の無いチームでは「1 日前」だけにチェックが入っている', () => {
  expect(container.textContent).toContain('締切前リマインドを送る日');
  expect(reminderChecks()).toEqual({ 当日: false, '1 日前': true, '3 日前': false });
});

it('AC-112: 「当日」と「3 日前」にチェックを入れ「1 日前」を外して保存すると、[0, 3] を送る', async () => {
  const box = (label: string) =>
    defined(
      defined(
        [...container.querySelectorAll('fieldset label')].find((l) => l.textContent === label)
      ).querySelector('input')
    );
  await act(async () => box('3 日前').click());
  await act(async () => box('1 日前').click());
  await act(async () => box('当日').click());
  expect(reminderChecks()).toEqual({ 当日: true, '1 日前': false, '3 日前': true });
  const save = defined(
    [...container.querySelectorAll('button')].find((b) => b.textContent === '保存する')
  );
  await act(async () => save.click());
  const [, init] = defined(fetchMock.mock.calls.at(-1));
  expect(JSON.parse(defined(init).body as string).taskReminderDays).toEqual([0, 3]);
});

it('AC-112: 保存済みの [0, 3] で開き直すと、同じチェックが入っている', async () => {
  await act(async () =>
    root.render(
      <DiscordBriefSettings
        key="reopen"
        teamId="t1"
        idToken="token"
        config={{ taskReminderDays: [0, 3] } as DiscordTeamConfig}
        onSaved={() => {}}
      />
    )
  );
  expect(reminderChecks()).toEqual({ 当日: true, '1 日前': false, '3 日前': true });
});
