import { defineConfig } from 'vitest/config';
import { resolve } from 'path';

// Firestore Emulator に Admin SDK でつなぐテスト（tests/emulator/）。`pnpm test` には含めない。
// 実行: pnpm exec firebase emulators:exec --only firestore --project demo-risukeru "pnpm exec vitest run --config vitest.emulator.config.ts"
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/emulator/**/*.test.ts'],
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
    },
  },
});
