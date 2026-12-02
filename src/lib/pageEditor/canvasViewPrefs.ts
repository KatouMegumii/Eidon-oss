import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/**
 * 画布的**视图偏好**（不是页面数据）。
 *
 * 为什么单独存：页面设置（宽高 / 网格 / 吸附…）在 SQLite 里是**一列一列**存的
 * （`db/migrations.rs` 那条 SELECT 能看出来），加一个字段就要动迁移与 DTO；而"要不要看小地图"
 * 是纯视图偏好，跟侧栏收不收起同一档，放 localStorage 就够了。
 *
 * 注意别跟 `EditorSettings.showMinimap` 混了 —— 那个是**代码编辑器（Monaco）**的小地图。
 */
export interface CanvasViewPrefs {
  /** 画布右下角的小地图（缩略图）开关 */
  minimap: boolean
}

export const DEFAULT_CANVAS_VIEW_PREFS: CanvasViewPrefs = {
  minimap: true,
}

interface CanvasViewStore extends CanvasViewPrefs {
  setMinimap: (on: boolean) => void
}

export const useCanvasViewPrefs = create<CanvasViewStore>()(
  persist(
    (set) => ({
      ...DEFAULT_CANVAS_VIEW_PREFS,
      setMinimap: (on) => set({ minimap: on }),
    }),
    { name: 'eidon-canvas-view' },
  ),
)
