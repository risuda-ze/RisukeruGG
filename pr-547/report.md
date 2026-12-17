# 最終レポート

対象: PR #547「所属チームが 1 つのときアカウントメニューの『チーム変更』を出さない」（Issue #367、bug）。HEAD `c46e95a`

## 変更内容

- `src/components/layout/AccountMenu.tsx`: アカウントメニューの「チーム変更」を、所属チーム数（`teamIds.length`）が 2 以上のときだけ出す。1 チーム以下では項目を出さない（無効化ではなく非表示）。項目の中身は変更なし
- `tests/e2e/team/account-menu-team-switch.spec.ts`: 新規 e2e（5 件）
- `playwright.config.ts`: 新 spec を emulator プロジェクトに追加

## 二次レビュー結果まとめ

- 最終セットの結論: 一次（code-reviewer）は受入条件 AC-1〜AC-4 を e2e で自動化し、Emulator 接続の dev サーバーで 1 チームのユーザー（kenta）と 2 チームのユーザー（taro）を PC 1440px・モバイル 375px で確認。変更前の現象の再現、変更を戻すと新 spec が 2 件落ちることの確認、コンソール・ネットワークのエラー 0 件も記録。二次は diff・呼び出し元（`AccountMenu` を使うのは `TopBar.tsx` だけ）・サイドバーの `TeamSwitcher` と表示条件がそろっていること・シードと spec の前提の一致・CI 全 pass を確かめ、一次を妥当と判定
- 二次が不適切と判定した一次の指摘: なし（一次の指摘 0 件）
- 別 Issue に切り出した指摘: なし

| セット | 範囲 | 一次判定 | 二次判定 | 主な指摘・判断 |
| ------ | ---- | -------- | -------- | -------------- |
| 1（最終） | full | pass（要修正 0） | pass | 指摘なし。受入条件・動作確認・呼び出し元の確認に漏れなし |

## 画面の変更

操作: ログイン後、画面右上のアカウントボタンを押してアカウントメニューを開く。2 チームのユーザーは「チーム変更」を押すと「チームを変更」モーダルが開く。

| 画面・操作 | 変更前 | 変更後 |
| ---------- | ------ | ------ |
| 所属 1 チーム（kenta）、PC でメニューを開く | ![変更前](before-kenta-pc-menu.png) | ![変更後](after-kenta-pc-menu.png) |
| 所属 1 チーム（kenta）、モバイルでメニューを開く | ![変更前](before-kenta-mobile-menu.png) | ![変更後](after-kenta-mobile-menu.png) |
| 所属 2 チーム（taro）、PC でメニューを開く | ![変更前](before-taro-pc-menu.png) | ![変更後](after-taro-pc-menu.png) |
| 所属 2 チーム（taro）、モバイルでメニューを開く | ![変更前](before-taro-mobile-menu.png) | ![変更後](after-taro-mobile-menu.png) |
| 所属 2 チーム（taro）、PC で「チーム変更」を押す | ![変更前](before-taro-pc-modal.png) | ![変更後](after-taro-pc-modal.png) |
| 所属 2 チーム（taro）、モバイルで「チーム変更」を押す | ![変更前](before-taro-mobile-modal.png) | ![変更後](after-taro-mobile-modal.png) |

kenta は変更前に「チーム変更」が出ていた（Issue の現象）。変更後は出ない。taro は変更前後で同じ。

## lint / E2E 定義の変更

| 変更 | 内容 | 理由（finding Issue など） |
| ---- | ---- | -------------------------- |
| `tests/e2e/team/account-menu-team-switch.spec.ts` 新規 | 1 チームで「チーム変更」なし（PC・モバイル）、2 チームで表示（PC・モバイル）、押すとモーダルにチームスイッチャーが出る、の 5 件。データは読むだけ | 受入条件 AC-1〜AC-4 の自動化 |
| `playwright.config.ts` | emulator プロジェクトの `testMatch` に上記 spec を 1 行追加 | ログイン後の画面のため emulator プロジェクトに置く |

- 違反したときのエラーメッセージ例: 変更前の `AccountMenu.tsx` に戻して流すと、AC-1 の 2 件（PC・モバイル）が「チーム変更」ボタンの件数が 0 でないとして失敗（一次の手動確認で 2 件失敗を確認）
- 既存コードの違反件数と、この PR での修正件数: lint ルールの追加なし。該当なし
- CI の実行時間・必須チェックへの影響: emulator の e2e が 5 件増える（ログインと画面表示のみ）。必須チェックの構成は変更なし。CI は全 pass

## 人が確認すべき点

- 所属 0 チームのとき「チーム変更」が出ないことは、コード（`teamIds.length >= 2`）でのみ確認。テストなし、シードに該当ユーザーなし
- サイドバー折りたたみ時の `TeamSwitcher` アイコンの表示は今回の範囲外（変更仕様で対象外。`TeamSwitcher` は変更なし）
- この PR はエージェントの権限ではマージできないため、人間のマージが必要
