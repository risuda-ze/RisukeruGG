import { describe, expect, it } from 'vitest';
import { toTaskItem, toTaskItemEvent } from '@/lib/taskItems/convert';

const at = new Date('2026-12-01T00:00:00+09:00');
const ts = { toDate: () => at };
const dated = { createdAt: ts, updatedAt: ts };

/** 例外の文面に ID と項目名があり、「。」で終わらない（納品の処理が「。」で終わる文面を利用者に返すため） */
function expectMissing(read: () => unknown, id: string, field: string) {
  expect(read).toThrow(new RegExp(`${id} の ${field} .*[^。]$`));
}

describe('タスクの読み取りの変換', () => {
  it('AC-19: discord・videoRequestId・thumbnailRequestId の無いタスクは、3 項目を null として読む', () => {
    const item = toTaskItem('i1', {
      title: 't',
      columnId: 'c',
      createdBy: 'u',
      updatedBy: 'u',
      ...dated,
    });
    expect(item).toMatchObject({ discord: null, videoRequestId: null, thumbnailRequestId: null });
  });

  it('AC-19: opId・seq の無い記録は、opId が未設定、seq が 0 として読む', () => {
    const event = toTaskItemEvent('e1', {
      itemId: 'i1',
      rootId: 'i1',
      type: 'item.created',
      createdAt: ts,
    });
    expect(event.seq).toBe(0);
    expect('opId' in event).toBe(false);
  });

  it('項目を持つドキュメントは、値をそのまま読む', () => {
    const discord = { threadId: 'th', summaryMessageId: 'm', channelId: 'ch' };
    expect(
      toTaskItem('i1', { discord, videoRequestId: 'vr', thumbnailRequestId: 'tr', ...dated })
    ).toMatchObject({ discord, videoRequestId: 'vr', thumbnailRequestId: 'tr' });
    expect(toTaskItemEvent('e1', { opId: 'op', seq: 2, createdAt: ts })).toMatchObject({
      opId: 'op',
      seq: 2,
    });
  });

  it('AC-21: createdAt の無いタスクは例外', () => {
    expectMissing(() => toTaskItem('i1', { updatedAt: ts }), 'i1', 'createdAt');
  });

  it('AC-22: updatedAt が null のタスクは例外', () => {
    expectMissing(() => toTaskItem('i1', { createdAt: ts, updatedAt: null }), 'i1', 'updatedAt');
  });

  it('AC-23: createdAt の無い変更の記録は例外', () => {
    expectMissing(() => toTaskItemEvent('e1', {}), 'e1', 'createdAt');
  });

  it('AC-24: startAt・dueAt の無いタスクは null で読み、例外にしない', () => {
    expect(toTaskItem('i1', dated)).toMatchObject({
      createdAt: at,
      updatedAt: at,
      startAt: null,
      dueAt: null,
    });
  });
});
