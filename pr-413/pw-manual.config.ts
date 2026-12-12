// レビュー用（git 管理外）: 手動確認の操作を記録するための設定。BASE で対象の dev サーバーを選ぶ
import { devices } from '@playwright/test';

export default {
  testDir: '.',
  testMatch: ['briefs-check.spec.ts'],
  reporter: 'list',
  outputDir: './pw-results',
  workers: 1,
  use: { ...devices['Desktop Chrome'], baseURL: process.env.BASE ?? 'http://localhost:3100' },
};
