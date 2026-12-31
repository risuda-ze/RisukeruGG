---
name: run-and-debug
description: 実装・レビュー中に自分でアプリを起動し、ブラウザで操作して挙動を確かめる・不具合を再現してデバッグを行う
---

# run-and-debug

## 起動

`.env.local` は作らない・読まない。`.env.local.example` の値を、プロセスの環境変数に読み込んで起動する。

1. ポート 3000 の持ち主を確かめる（下の「ポートの持ち主」）。条件に合う行で起動する

| 状況                                                                   | 起動方法                                                                                                                                       |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Emulator が起動していて、3000 が空いているか自分の worktree のサーバー | `node --env-file=.env.local.example scripts/agent/dev-up.mjs`                                                                                  |
| 3000 を別の worktree のサーバーが使っている                            | Bash ツールの `run_in_background` で `set -a && . ./.env.local.example && set +a && pnpm dev -p <空きポート>`。以降の URL のポートを読み替える |
| Emulator が停止している                                                | 未認証の画面は、上の行のコマンドで起動して確認する                                                                                             |

- `dev-up.mjs` は、3000 を使うのが別の worktree のサーバーでも「準備完了」と出す
- Emulator は全 worktree の共有。自分で起動・再起動・seed しない（`dev-up.mjs` が起動方法を表示しても）
  - ログイン後の画面は、呼び出し元に起動を頼む。確認できなかった操作も返す
- 別の担当のサーバーは止めない。自分が起動したサーバーは、終わりに止める

### ポートの持ち主

PowerShell ツールで実行する。`\node_modules` の前のフォルダが自分の worktree（`git rev-parse --show-toplevel`）なら、自分の画面。エラーになれば空き。

```powershell
$id = (Get-NetTCPConnection -LocalPort 3000 -State Listen | Select-Object -First 1).OwningProcess
(Get-CimInstance Win32_Process -Filter "ProcessId=$id").CommandLine
```

自分のサーバーを止めるときは、親（`next dev`）ごと止める。`<ポート>` は起動したポート。

```powershell
$id = (Get-NetTCPConnection -LocalPort <ポート> -State Listen | Select-Object -First 1).OwningProcess
taskkill /PID (Get-CimInstance Win32_Process -Filter "ProcessId=$id").ParentProcessId /T /F
```

## ログイン

ログインが必要な画面は Auth Emulator のユーザーで入る。

- 手順は `tests/helpers/auth.ts`（`signInWithEmulator`）と同じ方法を Playwright MCP の `browser_evaluate` 等で行う。テストデータの中身は `scripts/seed.mjs`

## 確認

1. 受入条件の操作を `browser_navigate` → `browser_snapshot` → `browser_click` / `browser_fill_form` で人と同じ順に行う
2. 操作ごとに `browser_console_messages`（エラー・警告）と `browser_network_requests`（4xx/5xx）を確認する
3. 状態が変わる操作は Emulator UI（http://localhost:4000）か Firestore を読み、保存内容まで確認する
4. 結果は `browser_take_screenshot` で残し、パスを報告に書く

## デバッグ

1. 仮説を1つ立て、ログ・ブレークポイント相当の確認（コンソール出力、ネットワーク応答、Firestore の値）で検証する
2. 原因箇所を直したら、同じ関数の他の呼び出し元が壊れていないことを確認する
3. 再現手順は回帰テスト（unit か e2e）にする

調査用に入れた `console.*` やデバッグコードは push 前に消す（lint でも検出される）。
