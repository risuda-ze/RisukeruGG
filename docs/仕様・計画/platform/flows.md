# platform flows

## 今後詳細化するフロー

### PWA インストールフロー

- インストール可能判定
- プロンプト表示
- ユーザー選択
- ホーム画面追加

### オフライン閲覧フロー

- 通信断検知
- キャッシュ読込
- 閲覧継続
- 書き込み時メッセージ表示

## リリースノート閲覧フロー

1. ユーザーが個人設定の「アプリ情報」タブを開く
2. システムが `v{version}` を表示する
3. ユーザーがバージョンをクリックする
4. システムが `/release-notes` を別タブで開き、全バージョンを新しい順に表示する

未ログインの閲覧者は LP フッターの「リリースノート」または URL の直接入力で同じページを開く。ログインは求めない。

## リリース準備フロー

1. 開発者が orchestrator に、リリースの準備を指示する。上げるバージョンを指定してもよい
2. AI が `node scripts/agent/release-prep.mjs` を実行する。スクリプトは、最新のタグ `v{version}` のコミット時刻より後に `develop` へマージされた PR の一覧（番号・タイトル・ラベル・閉じた Issue。リリース準備 PR を除く）、そのタグと `origin/develop` の間で変わったファイルのうち Firebase へのデプロイ・移行に関わるもの（`firestore.rules`・`firestore.indexes.json`・`functions/`・`scripts/migration-runbook.md`）、open のリリース準備 PR とリリース PR を出力する。PR が 0 件なら、AI は PR を作らずに「リリースする変更が無い」と報告して終える
3. AI が `package.json` の現在の `version` を読み、一覧から次のバージョンを決める（[requirements.md](./requirements.md) PF-010）。開発者が指定したときはその値にする。現在の `version`（open のリリース準備 PR があればその PR の `version`）が最新のタグの `version` より大きいとき（準備済み）は、PF-010 の「準備済みのとき」に従い、上げ直すかどうかを決める
4. `package.json` の `version` か準備済みの原稿を変えるとき、AI が `develop` から `feature/release-v{version}` を切り、`package.json` と `functions/package.json` の `version` を上げ、`src/lib/releaseNotes.ts` の先頭に 1 件足す（PF-009。公開日は原稿を足す当日の JST）。準備済みの原稿（`version` がタグに無い先頭の 1 件）があるときは、1 件足さずにその 1 件の `version`・公開日・本文を書き換える（新しく入った変更を本文に足すときも同じ）。書き換えた原稿の公開日は、書き換えた当日の JST にする（open のリリース準備 PR を更新するときも、PR の作成日ではなく更新した当日）。open のリリース準備 PR があるときは、新しいブランチと PR を作らずにそのブランチへ変更を足し、PR のタイトルを `v{version}` にする。`develop` 向けのリリース準備 PR を作り（または更新し）、レビューセットを行う
5. AI がパッチノート（PF-023）を書き、それを本文にした `develop` → `main` のリリース PR を作る。open のリリース PR が既にあれば、新しく作らずに本文を書き換える
6. 開発者がパッチノートで変更内容を確認し、リリース準備 PR を `develop` へマージする
7. 「リリースフロー」へ進む

バージョンを上げないリリース、および準備済みで `version` も原稿も変えないときは 4・6 を行わない（バージョンを上げないリリースでは `version` が上がらないため、`main` へのマージで Release は作られない）。リリース PR を作った後に `develop` へリリース準備 PR 以外の PR がマージされたときは、開発者がもう一度リリースの準備を指示し、パッチノートを作り直させる。公開済みの原稿は、誤記の訂正を除いて書き換えない。

### Release の公開（`main` への push）

GitHub Actions（`.github/workflows/release.yml`）が次を行う。

1. `package.json` の `version` を読み、タグ `v{version}` が既にあれば何もしない
2. push されたコミットに結び付く、`main` へマージされた PR を取得する
3. タグ `v{version}`・Target 当該コミット・タイトル `v{version}`・本文をその PR の本文にした Release を公開する

`version` が `X.Y.Z` 形式でないとき、タグの有無を確認できないとき、PR が見つからないとき、PR の本文が空のときは、タグと Release を作らずにジョブを失敗させる。

## リリースフロー（`develop` → `main`）

1. 開発者が、パッチノートの「デプロイ・移行」で次の 2 つを確認する
   - Firebase へのデプロイが要る変更（`firestore.rules`・`firestore.indexes.json`・`functions/`）
   - `scripts/migration-runbook.md` の「適用待ちの一回性スクリプト」
2. 「リリース準備フロー」を終えている（リリース準備 PR が `develop` にマージ済み、またはバージョンを上げないリリース）
3. [requirements.md](./requirements.md) の「入れ替えるキー」のうち、旧キーが発行時に失効しないものを発行元で新しく発行し、設定先（Vercel の環境変数・Cloud Functions の Secret）へ設定する。この時点では本番は旧キーで動いている（Google ログインの OAuth クライアントシークレットだけは保存した時点で反映されるため、保存の直後にログインを確認する）
4. 旧キーが発行時に失効するキーを入れ替え、設定先へ設定する。ここから 6 の完了まで、そのキーを使う機能は止まる
5. パッチノートの「対象範囲」にある比較リンク（対象範囲の `develop` の HEAD から現在の `develop` まで）を開き、その間のコミットがリリース準備 PR のマージだけ（または 0 件）であることを確認する。リリース準備 PR 以外の PR が入っていれば、リリースの準備を再指示してパッチノートを作り直させ、作り直した本文でもう一度確認する。確認できたら、リリース PR を merge commit でマージする。Vercel が新しい環境変数で本番へデプロイする
6. Firebase へのデプロイを行う。Functions は変更の有無にかかわらず再デプロイし（`firebase deploy --only functions`）、1 で確認した rules・indexes があれば合わせてデプロイする（`firebase deploy --only firestore`）
7. 入れ替えたキーを使う機能が本番で動くことを確認する（Google ログイン、AI 相談、Discord への通知、お問い合わせメールの送信、ログイン後のデータ取得）
8. 旧キーを発行元で無効化する
9. 適用待ちの移行スクリプトを runbook の手順で実行する（dry-run → `--apply` → もう一度 dry-run で対象 0 件を確認）。実行タイミングの指定が runbook にあればそれに従う。実行には 3 で発行した新しいサービスアカウントの鍵を使う
10. 適用したスクリプトと runbook の該当行を削除する PR を `develop` へ出す
11. GitHub Actions が「Release の公開」を行ったことを、Release の一覧で確認する。ジョブが失敗したら原因を直してジョブを再実行する
12. [requirements.md](./requirements.md) の PF-020〜PF-022 と「片付ける対象」に従って、ブランチ・ワークツリー・作業用ファイルを片付ける

1 で移行スクリプトの該当が無ければ 9・10 を行わない。7 で動かない機能があれば、8 へ進まずに設定先の値を確認する。
