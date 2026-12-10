import { describe, expect, it } from 'vitest';
import { toTaskItem, toTaskItemEvent } from '@/lib/taskItems/convert';

describe('新タスクの読み取りの変換', () => {
  it('AC-19: discord・videoRequestId・thumbnailRequestId の無いタスクは、3 項目を null として読む', () => {
    const item = toTaskItem('i1', { title: 't', columnId: 'c', createdBy: 'u', updatedBy: 'u' });
    expect(item).toMatchObject({ discord: null, videoRequestId: null, thumbnailRequestId: null });
  });

  it('AC-19: opId・seq の無い記録は、opId が未設定、seq が 0 として読む', () => {
    const event = toTaskItemEvent('e1', { itemId: 'i1', rootId: 'i1', type: 'item.created' });
    expect(event.seq).toBe(0);
    expect('opId' in event).toBe(false);
  });

  it('項目を持つドキュメントは、値をそのまま読む', () => {
    const discord = { threadId: 'th', summaryMessageId: 'm', channelId: 'ch' };
    expect(
      toTaskItem('i1', { discord, videoRequestId: 'vr', thumbnailRequestId: 'tr' })
    ).toMatchObject({ discord, videoRequestId: 'vr', thumbnailRequestId: 'tr' });
    expect(toTaskItemEvent('e1', { opId: 'op', seq: 2 })).toMatchObject({ opId: 'op', seq: 2 });
  });
});
