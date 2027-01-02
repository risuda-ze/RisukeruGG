import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // リトライで通ったテスト（flaky）も CI では失敗にする。リトライは失敗時のトレース取得のためで、不安定を隠さない
  failOnFlakyTests: !!process.env.CI,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',
    // アプリは JST 基準（NFR-010）。CI の UTC に依らず JST のブラウザで動かす
    timezoneId: 'Asia/Tokyo',
  },
  projects: [
    // CIで実行するスモークテスト（Firebase Emulator不要）
    // ログイン・未認証リダイレクトなどの基本動作を確認する
    {
      name: 'smoke',
      testMatch: [
        '**/e2e/login.spec.ts',
        '**/e2e/schedule.spec.ts',
        '**/e2e/privacy-policy.spec.ts',
        '**/e2e/contact.spec.ts',
        '**/e2e/unavailability.spec.ts',
        '**/e2e/redirects.spec.ts',
        '**/e2e/not-found.spec.ts',
      ],
      use: { ...devices['Desktop Chrome'] },
    },
    // emulator プロジェクトの実行開始時の前提づくり。emulator プロジェクトの dependencies で先に動く
    {
      name: 'emulator-setup',
      testMatch: '**/e2e/emulator.setup.ts',
    },
    // Firebase Emulator + シードデータが必須（CI は e2e-emulator-tests job で実行）
    // ローカルは `pnpm test:e2e:emulator` で実行する
    {
      name: 'emulator',
      testMatch: [
        '**/e2e/visual.spec.ts',
        '**/e2e/dashboard-solo.spec.ts',
        '**/e2e/video-requests.spec.ts',
        '**/e2e/collabs/collab-ui-redesign.spec.ts',
        '**/e2e/collabs/collab-delete-permission.spec.ts',
        '**/e2e/collabs/collab-duplicate.spec.ts',
        '**/e2e/collabs/collab-response-error.spec.ts',
        '**/e2e/theme-toggle.spec.ts',
        '**/e2e/unavailability/unavailability-view.spec.ts',
        '**/e2e/unavailability/unavailability-edit.spec.ts',
        '**/e2e/schedule/schedule-duplicate.spec.ts',
        '**/e2e/chat/chat-partial-register.spec.ts',
        '**/e2e/chat/chat-waiting-state.spec.ts',
        '**/e2e/chat/chat-team-wait.spec.ts',
        '**/e2e/chat/chat-unreadable-proposal.spec.ts',
        '**/e2e/settings/delete-account-assignment.spec.ts',
        '**/e2e/settings/discord-thread-settings.spec.ts',
        '**/e2e/settings/discord-config-load-error.spec.ts',
        '**/e2e/settings/discord-notify-toggle.spec.ts',
        '**/e2e/settings/playbooks.spec.ts',
        '**/e2e/settings/categories.spec.ts',
        '**/e2e/settings/ai-preset-labels.spec.ts',
        '**/e2e/navigation.spec.ts',
        '**/e2e/gantt/gantt.spec.ts',
        '**/e2e/gantt/bulk-delete-team-switch.spec.ts',
        '**/e2e/gantt/list.spec.ts',
        '**/e2e/gantt/status-subscribe-error.spec.ts',
        '**/e2e/team/leave-team-subscription.spec.ts',
        '**/e2e/team/leave-team-switch.spec.ts',
        '**/e2e/team/member-filter.spec.ts',
        '**/e2e/team/account-menu-team-switch.spec.ts',
        '**/e2e/team/team-tab.spec.ts',
        '**/e2e/team/edit-dialog-team-switch.spec.ts',
      ],
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['emulator-setup'],
      // 全 spec が同じシードユーザー（taro@example.com）の現在のチームなどを読み書きするため、
      // 並列に動かすと互いの状態を書き換える。実行方法によらず 1 ワーカーで順に動かす
      workers: 1,
    },
  ],
  webServer: {
    command: 'pnpm dev',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
  },
});
