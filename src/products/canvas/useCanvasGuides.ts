import { useCallback } from 'react'
import type { PageLayout, PageNode, PageSettings } from '../../lib/pageLayoutApi'
import {
  addGuide,
  moveGuide,
  removeGuides,
  setGuideColor,
  type GuideAxis,
  type UserGuide,
} from '../../lib/pageEditor/userGuides'

/**
 * 用户参考线的动作（2026-10-22，判据 7）。
 *
 * 参考线不是组件、不进 `layout.nodes`，但**是页面内容**：存在 `page.userGuides` 里，
 * 跟组件走同一个撤销栈、同样置脏、同样由节流保存写回。
 *
 * 所以这里不自己实现"压快照 / 手势去重"，只用引擎给的两条通路：
 * `commitEdit`（离散改动）与 `liveEdit`（手势中的每帧）。
 */
export function useCanvasGuides({
  layoutRef,
  commitEdit,
  liveEdit,
  endEdit,
  menu,
  setSelectedGuide,
}: {
  layoutRef: { current: PageLayout | null }
  commitEdit: (nodes: PageNode[], settings?: Partial<PageSettings>) => void
  liveEdit: (key: string, next: PageNode[], settings?: Partial<PageSettings>) => void
  endEdit: () => void
  menu: { canvasX: number; canvasY: number } | null
  setSelectedGuide: (fn: (sel: string | null) => string | null) => void
}) {
  const commitGuides = useCallback(
    (next: UserGuide[]) => {
      const cur = layoutRef.current
      if (!cur) return
      commitEdit(cur.nodes, { userGuides: next })
    },
    [commitEdit, layoutRef],
  )

  const liveGuides = useCallback(
    (key: string, next: UserGuide[]) => {
      const cur = layoutRef.current
      if (!cur) return
      liveEdit(key, cur.nodes, { userGuides: next })
    },
    [layoutRef, liveEdit],
  )

  const dragGuide = useCallback(
    (id: string, pos: number, phase: 'move' | 'end') => {
      const cur = layoutRef.current
      const guide = cur?.page.userGuides.find((g) => g.id === id)
      if (!cur || !guide) return
      const limit = guide.axis === 'v' ? cur.page.width : cur.page.height
      const next = moveGuide(cur.page.userGuides, id, pos, limit)
      if (next) liveGuides(`guide:${id}`, next)
      if (phase === 'end') endEdit()
    },
    [endEdit, layoutRef, liveGuides],
  )

  const removeGuide = useCallback(
    (id: string) => {
      const cur = layoutRef.current
      if (!cur) return
      const next = removeGuides(cur.page.userGuides, [id])
      if (next) commitGuides(next)
      setSelectedGuide((sel) => (sel === id ? null : sel))
      endEdit()
    },
    [commitGuides, endEdit, layoutRef, setSelectedGuide],
  )

  const recolorGuide = useCallback(
    (id: string, color: string) => {
      const cur = layoutRef.current
      if (!cur) return
      const next = setGuideColor(cur.page.userGuides, id, color)
      if (next) commitGuides(next)
    },
    [commitGuides, layoutRef],
  )

  const addUserGuide = useCallback(
    (axis: GuideAxis) => {
      const cur = layoutRef.current
      if (!cur || !menu) return
      const limit = axis === 'v' ? cur.page.width : cur.page.height
      const pos = axis === 'v' ? menu.canvasX : menu.canvasY
      commitGuides(addGuide(cur.page.userGuides, axis, pos, limit))
    },
    [commitGuides, layoutRef, menu],
  )

  return { commitGuides, liveGuides, dragGuide, removeGuide, recolorGuide, addUserGuide }
}
