# collab model

## モデル方針

CollabSession は外部相手との日程調整単位を表し、CollabComment は公開回答時に回答者が書いたコメント（回答コメント）を表す。

このカテゴリでは、コラボ作成、公開回答、確定、再調整に直接関係する項目だけを正本化する。月次上限判定は plan、確定後に生成されるスケジュール詳細は schedule、通知配送条件は integration を参照する。

## CollabSession

| フィールド                                            | 型 / 例                                                     | 意味                                                                                                                                                                            |
| ----------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                                  | string                                                      | コラボセッション ID                                                                                                                                                             |
| `title`                                               | string                                                      | コラボの件名                                                                                                                                                                    |
| `partnerName`                                         | string                                                      | 外部相手の表示名                                                                                                                                                                |
| `teamId`                                              | string                                                      | 打診側チーム ID                                                                                                                                                                 |
| `proposedDates`                                       | `Date[]`                                                    | 候補日程一覧                                                                                                                                                                    |
| `responses`                                           | object \| null                                              | 直近送信の集約回答。`dates`、`alternativeDates`、`respondedAt`、`note` を持つ                                                                                                   |
| `expiresAt`                                           | Date                                                        | 公開回答の有効期限                                                                                                                                                              |
| `status`                                              | `open` \| `confirmed` \| `expired` \| `cancelled`           | 現在状態                                                                                                                                                                        |
| `confirmedDate`                                       | Date \| null                                                | 確定日時                                                                                                                                                                        |
| `linkedScheduleId`                                    | string \| null                                              | 確定時に自動作成したスケジュール ID                                                                                                                                             |
| `createdBy` / `createdAt` / `updatedBy` / `updatedAt` |                                                             | 作成者・作成日時・最終更新者・最終更新日時。[team/model.md](../team/model.md) の共通フィールド                                                                                  |
| `icon?`                                               | string \| null                                              | 表示アイコン。未設定は null として扱う                                                                                                                                          |
| `content?`                                            | string \| null                                              | コラボ内容メモ。未設定は null として扱う                                                                                                                                        |
| `participants?`                                       | `CollabParticipant[]`                                       | 内部 / 外部の参加者候補。未設定は `[]` として扱う                                                                                                                               |
| `participantResponses?`                               | `Record<string, Record<string, 'ok' \| 'ng' \| 'pending'>>` | 回答者ごとの候補日程回答。未設定は `{}` として扱う                                                                                                                              |
| `comments?`                                           | `CollabComment[]`                                           | 回答コメントの一覧。未設定は `[]` として扱う。`respondToCollab` だけが追記する。`authorId` が `participantResponses` のキーと一致する要素を、その回答者の回答コメントとして扱う |

## CollabParticipant

| フィールド | 型 / 例                | 意味                     |
| ---------- | ---------------------- | ------------------------ |
| `id`       | string                 | 参加者識別子             |
| `name`     | string                 | 表示名                   |
| `type`     | `member` \| `external` | 内部メンバーか外部相手か |

## CollabComment

| フィールド   | 型 / 例 | 意味                                                                        |
| ------------ | ------- | --------------------------------------------------------------------------- |
| `id`         | string  | コメント ID                                                                 |
| `authorId`   | string  | 回答者名から作る識別子（`participantResponses` のキーと同じ。UID ではない） |
| `authorName` | string  | 回答者名                                                                    |
| `text`       | string  | コメント本文                                                                |
| `createdAt`  | Date    | 作成日時                                                                    |

## Firestore コレクション配置

```text
teams/{teamId}/collabSessions/{sessionId}   ← CollabSession ドキュメント
```

- 共有 URL は `sessionId` と `teamId` から公開ページ URL を導出して利用する
- `linkedScheduleId` は `teams/{teamId}/schedules/{scheduleId}` を参照する

## 制約

- `proposedDates` は 1 件以上 5 件以下
- `expiresAt` は作成日時から 1〜30 日の範囲で設定する
- `status === 'confirmed'` のときは `confirmedDate` を持ち、通常は `linkedScheduleId` も保持する
- `status === 'open'` では共有 URL から回答可能、`confirmed` / `expired` / `cancelled` では新規回答を受け付けない
- `participantResponses` のキー（回答者のキー）は、回答者名の `.` `#` `$` `[` `]` `/` をそれぞれ `_` に置き換えて作る。置き換えた結果が次のどちらかに当たるときは、保存先の名前として使えないため、末尾に `.` を付ける。`.` は置き換えで必ず消える文字なので、他の回答者名のキーとは重ならない
  - `__` で始まり `__` で終わる 4 文字以上の名前（例: `[[名前]]` は `__名前__.`）
  - JavaScript の `Object.prototype` が持つ名前（例: `constructor` は `constructor.`）
- 同じ回答者のキーの回答は、最後に受け付けたもので上書きする
- 公開回答の入力の条件は [requirements.md](./requirements.md) の CO-033 で定める
- 候補日程の削除時は `participantResponses` の添字を再マッピングする
- 公開回答でコメントが入力されたときは、`respondToCollab` が `comments` に回答コメントを追記する。チーム内からは `comments` に書き込まない

## 状態遷移

```text
open -> confirmed
open -> expired
open -> cancelled
confirmed -> open
confirmed -> cancelled
```

- `confirmed -> open` は再調整でのみ許可する
- 再調整時は `confirmedDate` と `linkedScheduleId` をクリアする

## 関連する隣接モデル

### schedule 側で管理するもの

- 確定時に自動作成される `ScheduleEntry`
- `linkedScheduleId` で参照するスケジュールの詳細項目

### plan 側で管理するもの

- `monthlyCollabCount`
- LIGHT プランの月 3 件上限
