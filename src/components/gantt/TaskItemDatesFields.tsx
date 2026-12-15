'use client';

import { addDays, startOfDay } from 'date-fns';
import { Button } from '@/components/ui/Button';
import { DateField } from '@/components/ui/DateField';
import { Switch } from '@/components/ui/Switch';
import { lastDayOf, rangeOf } from '@/lib/taskItems/dates';
import type { TaskItemDatesInput } from '@/lib/validations/taskItems';
import type { TaskItem } from '@/types/taskItems';

export const EMPTY_DATES: TaskItemDatesInput = { startAt: null, dueAt: null, allDay: false };

/** 保存値を入力値にする。終日の締切は画面に出る締切日（dueAt の前日） */
export function toDatesInput(
  item: Pick<TaskItem, 'startAt' | 'dueAt' | 'allDay'>
): TaskItemDatesInput {
  const r = rangeOf(item);
  if (!r) return EMPTY_DATES;
  return { startAt: r.startAt, dueAt: r.allDay ? lastDayOf(r) : r.dueAt, allDay: r.allDay };
}

interface Props {
  value: TaskItemDatesInput;
  onChange: (value: TaskItemDatesInput) => void;
  error?: string | null;
}

/** 開始・締切と、両方に共通の終日ボタン */
export function TaskItemDatesFields({ value, onChange, error }: Props) {
  function toggleAllDay(allDay: boolean) {
    if (allDay) {
      onChange({ ...value, allDay });
      return;
    }
    // 終日を外しても保存値が変わらないよう、締切を締切日の翌日 00:00 に戻す
    onChange({
      startAt: value.startAt && startOfDay(value.startAt),
      dueAt: value.dueAt && addDays(startOfDay(value.dueAt), 1),
      allDay,
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[150px] flex-1">
          <DateField
            label="開始"
            value={value.startAt}
            onChange={(startAt) => onChange({ ...value, startAt })}
            hideTime={value.allDay}
            placeholder="開始を選択"
          />
        </div>
        <div className="min-w-[150px] flex-1">
          <DateField
            label="締切"
            value={value.dueAt}
            onChange={(dueAt) => onChange({ ...value, dueAt })}
            hideTime={value.allDay}
            placeholder="締切を選択"
          />
        </div>
        <Switch
          label="終日"
          checked={value.allDay}
          onCheckedChange={toggleAllDay}
          className="pb-2.75"
        />
      </div>
      {(value.startAt || value.dueAt) && (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="self-start"
          onClick={() => onChange({ ...EMPTY_DATES, allDay: value.allDay })}
        >
          日時をクリア
        </Button>
      )}
      {error && (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
