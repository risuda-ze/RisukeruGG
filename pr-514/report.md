# 最終レポート

## 何が変わったか

Dependabot のセキュリティアラート（tar 18 件・minimatch 3 件・semver 1 件）と、pnpm audit で見つかった @opentelemetry/core の脆弱性を、`pnpm-workspace.yaml` の overrides で修正版に上げて解消した。変更したのは `pnpm-workspace.yaml` と `pnpm-lock.yaml` だけで、アプリのコードは変えていない。対象はどれも開発依存（firebase-tools・ビルド・lint）経由のパッケージ。

| パッケージ | 旧 → 新 | 経路 |
| --- | --- | --- |
| tar | 7.5.24 → 8.1.9（メジャー更新） | firebase-tools、re2 から node-gyp |
| minimatch | 11.0.5 → 11.0.13 | Sentry のビルドプラグインから glob など |
| @opentelemetry/core | 1.30.1 → 2.9.0（メジャー更新） | firebase-tools から @google-cloud/pubsub |
| semver | 7.8.5 → 7.8.6、6.3.1 → 6.3.2 | babel・eslint 系 |

overrides はどれも「修正版以上、次のメジャー未満」の範囲で書いていて、固定の版にはしていない。

## 二次レビュー結果まとめ

- 最終セットの結論: 一次は、アドバイザリごとに旧版が該当し新版が該当しないこと、`pnpm audit` が 0 件であること、CI が全ジョブ成功していることを確認した。メジャー更新の 2 件は、依存元が実際に使っている API（firebase-tools の `tar.create`、pubsub の `W3CTraceContextPropagator`）で動作を確かめ、Emulator の起動も確認した。二次はこれらを lockfile・依存のソース・audit の再実行で照合し、一次の確認は妥当と判断した
- 二次が不適切と判定した一次の指摘: なし
- 別 Issue に切り出した指摘: なし

| セット | 範囲 | 一次判定 | 二次判定 | 主な指摘・判断 |
| ------ | ---- | -------- | -------- | -------------- |
| 1（最終） | full | pass | pass | 要修正なし。情報として、`@opentelemetry/core` の override が Sentry 側の peer 範囲の記載も書き換えるが、解決した 2.9.0 が元の peer 範囲を満たすので害はない |

## 人が確認すべき点

- tar と @opentelemetry/core は、依存元が宣言する範囲（firebase-tools は tar 7 系、pubsub は core 1 系）を越えて新しいメジャー版を強制している。今の使い方では動くことを確認したが、firebase-tools や pubsub を上げたときにこの overrides がまだ必要か、合っているかを見直す必要がある
- tar 8 は Node 22 以上が必要。CI と functions は Node 22 なので問題ないが、Node 20 以下の環境で firebase-tools を動かしている場合は動かない
- ローカルの unit テストは、マシンの高負荷で ESLint 設定を読み込むテスト 1 件がタイムアウトした。同じコミットの CI では成功している
- Emulator は既定のポートでは起動しておらず、別ポートでの起動と CI の Emulator ジョブで確認した
- Dependabot のアラートはデフォルトブランチに反映されたときに閉じる。リリース後にアラートが 0 件になったか確認すること
