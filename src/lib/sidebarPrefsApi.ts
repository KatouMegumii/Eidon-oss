/**
 * 侧栏偏好：手动排序、项目折叠、项目置顶（用户 2026-11-06）。
 *
 * 存在 SQLite 的 `app_settings`（键 `sidebar`），所以**换次启动还在**；
 * 以前折叠状态在 localStorage 里，重装 / 清缓存就丢（用户点名的正是这件事）。
 */
import { invoke } from './invoke'

export interface SidebarPrefs {
  /** **会话**列表的排序方式（项目顺序不归它管：项目始终可拖）。 */
  order_by: 'updated' | 'manual'
  /** 手动排序下的项目顺序；没列到的项目按后端顺序排在后面。 */
  project_order: string[]
  /** 每个项目里会话的完整顺序（含归档项）；没列到的按当前排序补在后面。 */
  session_order: Record<string, string[]>
  /** 收起了子项的项目 id。 */
  collapsed_projects: string[]
  /** 置顶的项目 id。 */
  pinned_projects: string[]
}

/** 没读到 / 从没改过时的默认值（全部展开、不置顶、按后端顺序）。 */
export const EMPTY_SIDEBAR_PREFS: SidebarPrefs = {
  // 默认「最近更新」（DSH 口径）。
  order_by: 'updated',
  project_order: [],
  session_order: {},
  collapsed_projects: [],
  pinned_projects: [],
}

export const sidebarPrefsApi = {
  get: () => invoke<SidebarPrefs>('sidebar_prefs_get'),
  /** 整份写回；返回**实际存下去的那份**（后端会去重 / 截断）。 */
  set: (prefs: SidebarPrefs) => invoke<SidebarPrefs>('sidebar_prefs_set', { prefs }),
}
