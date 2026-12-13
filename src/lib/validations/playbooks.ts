import { z } from 'zod';

/** 進め方の入力スキーマ。進め方の編集画面と新タスクの生成が使う */

const keySchema = z
  .string()
  .min(1, '必須項目です。')
  .max(40)
  .regex(/^[a-z0-9_]+$/, '英小文字・数字・_ のみ使用できます');

export const stepDefSchema = z.object({
  key: keySchema,
  title: z.string().min(1, '必須項目です。').max(60, '60文字以内で入力してください。'),
  defaultAssigneeId: z.string().nullable().default(null),
  leadDays: z.number().int().min(0).max(365).default(0),
  durationDays: z
    .number()
    .int()
    .min(1, '1〜365 の整数で入力してください。')
    .max(365, '1〜365 の整数で入力してください。')
    .optional(),
  defaultCategoryId: z.string().nullable().optional(),
});

export const playbookInputSchema = z.object({
  name: z.string().min(1, '必須項目です。').max(60, '60文字以内で入力してください。'),
  origin: z.enum(['dialogue', 'manual', 'derived']).default('manual'),
  steps: z
    .array(stepDefSchema)
    .max(50)
    .default([])
    .refine((steps) => new Set(steps.map((s) => s.key)).size === steps.length, {
      message: '工程キーが重複しています',
    }),
});

export type PlaybookInput = z.infer<typeof playbookInputSchema>;
