import { describe, it, expect, beforeEach } from 'vitest'
import { useCanvasViewPrefs, DEFAULT_CANVAS_VIEW_PREFS } from './canvasViewPrefs'

/**
 * 画布视图偏好的那条 store（2026-10-22 补：`lib/pageEditor/*` 里只有它没有测试）。
 *
 * 它小，但有两件**会静默出事**的东西：
 * 1. **localStorage 的 key** 是 `eidon-canvas-view` —— 改这个字符串不会报错，
 *    但所有用户的偏好会被当成"没设置过"而重置成默认值；
 * 2. **默认值** `minimap: true` —— 默认关掉的话，画布右下角那张缩略图会莫名其妙消失，
 *    而代码里看不出"是谁关的"。
 *
 * 另外它跟 `EditorSettings.showMinimap` 是两个东西（那个是 Monaco 的小地图），别合并。
 */
describe('canvasViewPrefs — 画布视图偏好', () => {
  beforeEach(() => {
    localStorage.clear()
    useCanvasViewPrefs.setState({ minimap: DEFAULT_CANVAS_VIEW_PREFS.minimap })
  })

  it('默认显示小地图', () => {
    expect(DEFAULT_CANVAS_VIEW_PREFS.minimap).toBe(true)
    expect(useCanvasViewPrefs.getState().minimap).toBe(true)
  })

  it('setMinimap 能关也能开', () => {
    useCanvasViewPrefs.getState().setMinimap(false)
    expect(useCanvasViewPrefs.getState().minimap).toBe(false)
    useCanvasViewPrefs.getState().setMinimap(true)
    expect(useCanvasViewPrefs.getState().minimap).toBe(true)
  })

  it('持久化的 key 是 `eidon-canvas-view`（改它 = 静默重置所有用户的偏好）', () => {
    useCanvasViewPrefs.getState().setMinimap(false)
    // zustand persist 把整份 state 写在这个 key 下
    const raw = localStorage.getItem('eidon-canvas-view')
    expect(raw, 'localStorage 里没有 eidon-canvas-view —— persist key 被改过？').not.toBeNull()
    expect(JSON.parse(raw as string).state.minimap).toBe(false)
  })
})
