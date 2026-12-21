import { redirect } from 'next/navigation';
import type { NextRequest } from 'next/server';

/** 直接URLアクセス（/collabs/:id）をコラボ調整画面にリダイレクト */
export function GET(_req: NextRequest) {
  redirect('/collabs');
}
