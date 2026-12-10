import { z } from 'zod';

/**
 * 新タスク構造の入力スキーマ。操作層（src/lib/taskItems/operations）と画面フォームの両方が使う。
 */

const titleSchema = z
  .string()
  .trim()
  .min(1, '必須項目です。')
  .max(100, '100文字以内で入力してください。');

/**
 * 日時の入力。終日なら startAt / dueAt は日付（時刻は見ない）で、dueAt は画面に出る締切日。
 * 保存値への変換（補完・翌日 00:00:00・秒未満の切り捨て）は src/lib/taskItems/dates.ts が行う。
 */
export const taskItemDatesInputSchema = z.object({
  startAt: z.date().nullable(),
  dueAt: z.date().nullable(),
  allDay: z.boolean(),
});

export const createTaskItemInputSchema = z.object({
  title: titleSchema,
  parentId: z.string().nullable().default(null),
  categoryId: z.string().nullable().default(null),
  assigneeId: z.string().nullable().default(null),
  description: z.string().max(2000).nullable().default(null),
  dates: taskItemDatesInputSchema.default({ startAt: null, dueAt: null, allDay: false }),
  /** 作成時の状態。省略するか、チームの状態に無い ID なら先頭の状態で作る */
  columnId: z.string().optional(),
});

/** 日時・状態・親以外の項目の更新。省略した項目は変えない */
export const updateTaskItemInputSchema = z.object({
  title: titleSchema.optional(),
  categoryId: z.string().nullable().optional(),
  assigneeId: z.string().nullable().optional(),
  description: z.string().max(2000).nullable().optional(),
});

/** タイトル・説明・カテゴリ・担当者・日時・状態をまとめて変える。省略した項目は変えない */
export const applyTaskItemUpdateInputSchema = updateTaskItemInputSchema.extend({
  dates: taskItemDatesInputSchema.optional(),
  columnId: z.string().optional(),
});

/** 進め方からの生成。締切は親の締切日（終日） */
export const generateTaskItemsInputSchema = z.object({
  title: titleSchema,
  dueDate: z.date({ error: '必須項目です。' }),
  playbookId: z.string().min(1, '必須項目です。'),
});

export type TaskItemDatesInput = z.infer<typeof taskItemDatesInputSchema>;
export type CreateTaskItemInput = z.infer<typeof createTaskItemInputSchema>;
export type UpdateTaskItemInput = z.infer<typeof updateTaskItemInputSchema>;
export type ApplyTaskItemUpdateInput = z.infer<typeof applyTaskItemUpdateInputSchema>;
export type GenerateTaskItemsInput = z.infer<typeof generateTaskItemsInputSchema>;
