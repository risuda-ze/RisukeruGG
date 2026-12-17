/**
 * 進め方（親タスクと子タスクを一括生成する型）のエンティティ定義。
 *
 * 正本: docs/仕様・計画/task/model.md
 * Firestore 配置: teams/{teamId}/playbooks/{playbookId}
 */

/** 進め方の中の工程（生成する子タスク 1 件分）の型 */
export interface StepDef {
  /** 進め方内で一意なキー */
  key: string;
  title: string;
  defaultAssigneeId: string | null;
  /** 親の締切の何日前を子の締切とするか */
  leadDays: number;
  /** 所要日数（1〜365）。子の開始日を決める。未設定は 1 として扱う */
  durationDays?: number;
  /** 子に入れるカテゴリ */
  defaultCategoryId?: string | null;
}

export type PlaybookOrigin = 'dialogue' | 'manual' | 'derived';

export interface Playbook {
  id: string;
  name: string;
  /** 更新のたびに +1。生成した親タスクは生成時の版を記録する */
  version: number;
  origin: PlaybookOrigin;
  steps: StepDef[];
  createdAt: Date;
  updatedAt: Date;
  /** 作成者・最終更新者の uid。記録のない既存データは null */
  createdBy?: string | null;
  updatedBy?: string | null;
}
