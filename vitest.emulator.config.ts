import { defineConfig } from 'vitest/config';
import { resolve } from 'path';

// 日時は JST 基準（NFR-010）。CI ランナー（UTC）でもローカルと同じ時刻帯で走らせる。ワーカーは環境変数を引き継ぐ
process.env.TZ = 'Asia/Tokyo';

// Firestore Emulator に Admin SDK でつなぐテスト（tests/emulator/）。`pnpm test` には含めない。
// 実行: pnpm test:emulator
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/emulator/**/*.test.ts'],
    // 各ファイルが Emulator のデータを全消去してから始めるため、ファイルを並行で走らせない
    fileParallelism: false,
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
    },
  },
});
