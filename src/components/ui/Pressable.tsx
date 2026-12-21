'use client';

import type { ButtonHTMLAttributes, Ref } from 'react';
import { cn } from '@/lib/utils/cn';

export interface PressableProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  ref?: Ref<HTMLButtonElement>;
}

/**
 * 見た目を持たない押下領域。カレンダーのマス・一覧の行・タブ・メニュー項目・選択チップのように、
 * Button の形（高さ固定・中央寄せ・1 行）に合わないものに使う。アクションのボタンには Button を使う。
 */
export function Pressable({ className, ...props }: PressableProps) {
  return (
    <button
      data-slot="pressable"
      className={cn(
        'cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:pointer-events-none disabled:opacity-40',
        className
      )}
      {...props}
    />
  );
}
