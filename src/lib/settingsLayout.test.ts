import { describe, it, expect } from 'vitest'
import { ROUTES } from './routeUtils'
import {
  SETTINGS_CONTENT_WIDTH,
  SETTINGS_SHORTCUTS_CONTENT_WIDTH,
  SETTINGS_STATS_CONTENT_WIDTH,
  settingsContentWidthFor,
} from './settingsLayout'

/**
 * 设置族内容列宽度（顶栏 context 与页面内容对齐的唯一依据）。
 *
 * 坑：这个表没登记的路由 → `0` → 顶栏按**全宽帧**贴边，而页面内容是居中的窄列，
 * 于是标题比内容靠左一大截（用户 2026-11-17："记忆和工作区的 context 好像都对不对"）。
 * 所以每个"窄列设置页"都必须在这里登记。
 */
describe('settingsContentWidthFor', () => {
  it('窄列设置页都是 720（含单独成页的工作区 / 记忆）', () => {
    for (const path of [ROUTES.settings, ROUTES.settingsWorkspace, ROUTES.settingsMemory]) {
      expect(settingsContentWidthFor(path), path).toBe(SETTINGS_CONTENT_WIDTH)
    }
  })

  it('快捷键整族是 800', () => {
    for (const path of [
      ROUTES.settingsShortcuts,
      ROUTES.settingsShortcutsApp,
      ROUTES.settingsShortcutsEditor,
      ROUTES.settingsShortcutsCanvas,
    ]) {
      expect(settingsContentWidthFor(path), path).toBe(SETTINGS_SHORTCUTS_CONTENT_WIDTH)
    }
  })

  it('「账户与连接」与「用量」比普通设置页宽，仍是居中列', () => {
    expect(settingsContentWidthFor(ROUTES.settingsStats)).toBe(SETTINGS_STATS_CONTENT_WIDTH)
    expect(settingsContentWidthFor(ROUTES.settingsUsage)).toBe(SETTINGS_STATS_CONTENT_WIDTH)
  })

  it('全宽页（数据集、对话）不参与居中', () => {
    expect(settingsContentWidthFor('/datasets')).toBe(0)
    expect(settingsContentWidthFor('/chat')).toBe(0)
  })
})
