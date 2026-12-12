// レビュー用: このブランチの dev サーバー（3100）へ向けて E2E を走らせる（git 管理外）
import base from '../../playwright.config';

export default {
  ...base,
  testDir: '../../tests/e2e',
  reporter: 'list',
  outputDir: './pw-results',
  use: { ...base.use, baseURL: 'http://localhost:3100' },
  webServer: undefined,
};
