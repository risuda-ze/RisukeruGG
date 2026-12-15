# 最終レポート PR #449（Closes #337）

チームから退出した直後（「現在のチームから退出する」・「脱退して参加」）に、旧チームの購読がブラウザのコンソールに permission-denied を出していた不具合の修正。

- 原因: 旧チームの購読は `users/{uid}` の currentTeamId 変化を受けてから解除していた。退出の Callable はメンバー削除と currentTeamId 更新を同じトランザクションでコミットするため、旧チームの購読の拒否が users の更新より先に届いていた
- 修正: `src/stores/auth.ts` に `leaveTeam(teamId)` を追加。アクティブチームの退出なら Callable の前に購読を解除する。失敗したら（currentTeamId が同じなら）旧チームを購読し直し、例外はそのまま投げる。新チームの購読は従来どおり currentTeamId の変化で張る。`LeaveTeamDialog`・`TeamJoinForm` はこの関数を使う
- エラーを無視するハンドラは足していない（原因側の修正）

## 二次レビュー結果まとめ

- 最終セットの結論: 一次は受入条件 AC-1〜AC-4 をテストケース T1〜T7 で確認した。修正前のビルドと修正後のビルドを Emulator 上で比べ、修正前は E2E 2 件が失敗し、修正後は permission-denied 0 件。二次は、全 AC の網羅、変更した関数の呼び出し元（`leaveSpecificTeam` のクライアント呼び出しは store だけになった。`TeamJoinForm` を使う /team・/dashboard の両方を確認済み）、同種の購読（/dashboard の statuses・schedules・collabs・categories は退出で変わらないので拒否されない）を確かめ、一次の判定を妥当とした
- 二次が不適切と判定した一次の指摘: なし
- 別 Issue に切り出した指摘: なし（チーム解散は #338 で起票済み）

| セット | 範囲 | 一次判定 | 二次判定 | 主な指摘・判断 |
| ------ | ---- | -------- | -------- | -------------- |
| 最終 | full | 合格（要修正 0） | pass | R1（推奨・対応不要）: サーバーでは退出がコミット済みなのにクライアントへ失敗が返る場合（タイムアウトなど）、旧チームを購読し直すので、users の更新が届くまで permission-denied が出うる。クライアントでは区別できず、AC-3（失敗時は旧チームを維持）を優先した設計で、users の更新で自然に回復する。二次も妥当と判定 |

CI: E2E（emulator・smoke）、Lint & TypeScript、Unit がすべて pass。

## 画面の変更

画面の部品や文言は変えていない。違いは退出後の表示の切り替わりと、コンソールのエラー有無。

| 画面・操作 | 変更前 | 変更後 |
| ---------- | ------ | ------ |
| チームタブ: 他チームのスタッフとして退出（自分のソロチームに切り替わる） | ![before](before-leave-step1.png) | ![after](after-leave-step1.png) |
| チームタブ: 続けて唯一の所属のソロチームから退出（新しいソロチームが作られる）。変更前は旧ソロチームのコードが残ったまま | ![before](before-leave-step2.png) | ![after](after-leave-step2.png) |
| ダッシュボード: ソロのユーザーが「脱退して参加」。変更前はコンソールに permission-denied 2 件（見た目は同じ） | ![before](before-dashboard-leave-join.png) | ![after](after-dashboard-leave-join.png) |
| 退出の Callable が失敗したとき（AC-3）: ダイアログに失敗メッセージ、チームはそのまま | なし（新しい経路） | ![after](after-leave-failure-dialog.png) |
| 失敗後もチーム情報が更新される（購読し直している） | なし（新しい経路） | ![after](after-leave-failure-team.png) |

## lint / E2E 定義の変更

| 変更 | 内容 | 理由（finding Issue など） |
| ---- | ---- | -------------------------- |
| `tests/e2e/team/leave-team-subscription.spec.ts` を追加 | テスト内で Auth Emulator にユーザーを作り（シードユーザーは変えない）、2 件を検査する。(1) スタッフ退出 → ソロチーム退出、(2) 脱退して参加。どちらもコンソールの permission-denied が 0 件で、退出後に新しいアクティブチームのコードが画面本体（main）に表示されること | #337 の回帰防止。修正前のビルドでは 2 件とも失敗することを確認済み |
| `playwright.config.ts` の emulator プロジェクトの testMatch に上記 spec を追加 | ログイン後の画面なので emulator プロジェクトに置く | AGENTS.md のテスト配置規約 |

- 違反したときのエラー例: 修正前のビルドでは `expect(denied).toEqual([])` が失敗し、Firestore の permission-denied（チームドキュメントの get と members の list）2 件が出力された
- 待ち合わせは `expect.poll` と表示待ちだけで、固定 sleep・retry・skip はない
- lint ルールの変更はなし。既存コードの違反件数への影響なし
- CI の実行時間: emulator ジョブは 5 分 39 秒（今回の実行）。Functions Emulator の onUserCreate・退出・参加を待つため、spec のタイムアウトは 180 秒にしている。必須チェックの構成は変えていない

## 人が確認すべき点

- 退出の Callable の処理中（数百 ms）は旧チームの購読が止まり、直前の表示のまま固まる。体感で問題ないか
- R1 の経路（サーバーでは退出済みなのにクライアントでは失敗表示）は、まれだが「失敗しました」と出て実際は退出している状態になりうる。修正前からある Callable 一般の性質で、この PR では対応していない
- AC-3（失敗時）の確認は、レビュー用の一時テストで Callable を 500 にして行った。リポジトリの E2E には入れていない（順序はユニットテストで固定）
