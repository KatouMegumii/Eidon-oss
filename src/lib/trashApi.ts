import { invoke } from './invoke'

/**
 * 回收站 API（2026-11-17，工作区 P5）。
 *
 * 删项目 / 页面 / 对话都只是"挪进回收站"：条目 id 是不透明 uuid，前端不碰路径。
 * 清空是**手动**的 —— 没有保留期，也不自动删。
 */
export type TrashKind = 'project' | 'page' | 'session'

export interface TrashEntryInfo {
  id: string
  kind: TrashKind
  /** 项目名 / 页面名 / 对话标题。 */
  name: string
  /** unix 秒。 */
  deleted_at: number
  /** 删除前的绝对路径（只用于展示）。 */
  origin: string
  project_id: string | null
  project_name: string | null
}

export interface TrashRestoreResult {
  kind: TrashKind
  name: string
  project_id: string | null
  /** 项目恢复时，快照里那些**数据集已经不在工作区**的引用（没恢复）。 */
  dropped_dataset_ids: string[]
}

export const trashApi = {
  list: (): Promise<TrashEntryInfo[]> => invoke<TrashEntryInfo[]>('trash_list'),

  /** 恢复一条：按条目里的 kind 由后端分派（项目 / 页面 / 对话）。 */
  restore: (entryId: string): Promise<TrashRestoreResult> =>
    invoke<TrashRestoreResult>('trash_restore', { entry_id: entryId }),

  /** 彻底删除一条（不可恢复）。 */
  purge: (entryId: string): Promise<boolean> =>
    invoke<boolean>('trash_purge', { entry_id: entryId }),

  /** 清空回收站；返回删掉几条。 */
  empty: (): Promise<number> => invoke<number>('trash_empty'),
}
