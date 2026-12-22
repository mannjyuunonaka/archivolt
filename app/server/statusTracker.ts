/**
 * バックグラウンド処理タスク（スキャン・サムネイル生成・バックアップ）の稼働状態と
 * 直近エラーを軽量にメモリ保持するステータス追跡モジュール。
 */

export type BackgroundTaskType = 'scan' | 'thumbnail' | 'backup' | 'ai';

import { notifyAllTaskerTaskError } from './alltaskerNotifier.ts';

export interface ActiveTaskInfo {
  id: string;
  type: BackgroundTaskType;
  label: string;
  status: 'running';
  processed: number;
  total: number;
  detail: string;
}

const activeTasksMap = new Map<string, ActiveTaskInfo>();
let lastErrorMessage: string | null = null;

/**
 * 実行中タスクとして登録する
 */
export function startTrackedTask(task: Omit<ActiveTaskInfo, 'status'>): void {
  activeTasksMap.set(task.id, { ...task, status: 'running' });
}

/**
 * 実行中タスクの進捗・詳細を更新する
 */
export function updateTrackedTask(
  id: string,
  patch: Partial<Pick<ActiveTaskInfo, 'processed' | 'total' | 'detail' | 'label'>>
): void {
  const existing = activeTasksMap.get(id);
  if (!existing) return;
  activeTasksMap.set(id, { ...existing, ...patch });
}

/**
 * 実行中タスク一覧から完了・終了タスクを除去する
 */
export function finishTrackedTask(id: string): void {
  activeTasksMap.delete(id);
}

/**
 * 直近のバックグラウンド処理エラーを記録する
 */
export function recordTaskError(context: string, err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err);
  lastErrorMessage = `[${context}] ${msg}`;
  void notifyAllTaskerTaskError(context, err);
}

/**
 * 直近エラーをクリアする
 */
export function clearTaskError(): void {
  lastErrorMessage = null;
}

/**
 * 現在実行中のバックグラウンドタスク配列を返す
 */
export function getActiveTasks(): ActiveTaskInfo[] {
  return Array.from(activeTasksMap.values());
}

/**
 * 直近のエラー文字列（正常時は null）を返す
 */
export function getLastTaskError(): string | null {
  return lastErrorMessage;
}
