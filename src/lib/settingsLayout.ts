import { ROUTES } from './routeUtils'

/**
 * 设置族页面的**内容列宽度**（唯一一份）。
 *
 * 为什么要有这个文件：那几个数（720 / 800 / 1000）原来写在**三处**——`SettingsPage` 的内容列、
 * `SettingsShortcutsPage` 的内容列、以及 `WorkspaceShell` 里为了"顶栏 context/actions 跟内容列
 * 左右边界对齐"又抄了一遍。三处里改一处就会错位（顶栏与内容列对不齐，肉眼看得出来）。
 *
 * 数值：设置页 720、快捷键页 800（快捷键表格更宽）、账户与连接 / 用量 1000（见下）。
 */
export const SETTINGS_CONTENT_WIDTH = 720
export const SETTINGS_SHORTCUTS_CONTENT_WIDTH = 800
/**
 * 「账户与连接」「用量」比普通设置页宽：身份行一行要放下 名字 / 说明 / 右侧值 / 状态 / 动作，
 * 用量热力图也要横向放下一整年。顶栏 context 也跟着这条列宽对齐，别让它退回全宽帧。
 */
export const SETTINGS_STATS_CONTENT_WIDTH = 1000

/**
 * 某个路由下设置族内容列的宽度；`0` 表示"不是设置族页面"（按全宽帧算）。
 *
 * 2026-11-17 补：`/settings/workspace` 与 `/settings/memory` 也是 720 居中列 —— 原来这里
 * 只认 `/settings` 与 `/settings/shortcuts*`，那两页的**顶栏 context 就按全宽帧贴边**，
 * 而页面内容居中，于是标题比内容靠左一大截（用户："记忆和工作区的 context 好像都对不对，
 * 但是外观是对的"）。上新页时记得在这里登记，否则顶栏对齐会悄悄错位。
 */
export function settingsContentWidthFor(pathname: string): number {
  if (pathname === ROUTES.settings) return SETTINGS_CONTENT_WIDTH
  if (pathname === ROUTES.settingsStats) return SETTINGS_STATS_CONTENT_WIDTH
  if (pathname === ROUTES.settingsUsage) return SETTINGS_STATS_CONTENT_WIDTH
  if (pathname === ROUTES.settingsWorkspace) return SETTINGS_CONTENT_WIDTH
  if (pathname === ROUTES.settingsMemory) return SETTINGS_CONTENT_WIDTH
  // 快捷键现在按作用域分三个子路由（/settings/shortcuts/editor 等），整族都用这条窄列
  if (pathname.startsWith(ROUTES.settingsShortcuts)) return SETTINGS_SHORTCUTS_CONTENT_WIDTH
  return 0
}
