import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react'

// 工作台样式只在这条路由上加载（原来挂在 styles/index.css：全站首屏白背 118KB）
import {
  alignNodes,
  boundNodes,
  withGridSnap,
  distributeNodes,
  equalizeSize,
  type AlignAction,
} from '../../lib/pageEditor/canvas'
import { duplicateNode, makeNode } from '../../lib/pageEditor/nodes'

import { boundGuides } from '../../lib/pageEditor/userGuides'
import {
  type DividerDir,
  type ChartMark,
  type NodeKind,
  type PageLayout,
  type PageNode,
  type PageSettings,
} from '../../lib/pageLayoutApi'

/**
 * PageEditorPage — 页面编辑器（画布）。
 *
 * **位置**：跟数据集详情页（数据预览）一样在 `AppShell` 里——侧边栏一直在，顶栏是那一条
 * 共用的（context = 项目名 / 页面名，actions = 这一页自己的动作），正文是全宽的一列。
 *
 * **三栏贴边 + 1px 分割条**（用户 2026-09-23：「左右的栏你别用圆角了，直接分割？」）：

/**
 * 画布的"节点动作"（2026-10-22，判据 7）。
 *
 * 加组件、对齐 / 分布 / 统一尺寸、删除选区、改 box、改页面设置、复制选区、锁/隐藏。
 * 全部走同一条 `commitEdit`（可撤销），所以耦合面只有 `layoutRef` / `selection` / `commitEdit` 几个口子。
 */

export function useCanvasNodeActions({
  layoutRef,
  selection,
  setSelection,
  commitEdit,
  alignTarget,
  notify,
  setConfirmingRemove,
  liveEdit,
  endEdit,
  setInspectorTab,
}: {
  layoutRef: RefObject<PageLayout | null>
  selection: string[]
  setSelection: Dispatch<SetStateAction<string[]>>
  commitEdit: (nodes: PageNode[], settings?: Partial<PageSettings>) => void
  alignTarget: 'selection' | 'canvas'
  notify: (kind: 'success' | 'error', title: string, detail?: string) => void
  setConfirmingRemove: (on: boolean) => void
  liveEdit: (key: string, next: PageNode[], settings?: Partial<PageSettings>) => void
  endEdit: () => void
  setInspectorTab: (t: 'data' | 'style' | 'interaction') => void
}) {
  const addNode = (kind: NodeKind, dir?: DividerDir, mark?: ChartMark) => {
    const cur = layoutRef.current
    if (!cur) return
    // 新组件落在第一个空位（网格布局下再量化 + 避让，并把画布撑到刚好装下）
    const made = makeNode(kind, cur.page, cur.nodes, { dir, mark })
    commitEdit(made.nodes, { height: made.height })
    setSelection([made.node.id])
    setInspectorTab('data')
  }

  /** 对齐 / 分布 / 统一尺寸（工具栏与右栏共用） */
  const align = (action: AlignAction) => {
    const cur = layoutRef.current
    if (!cur) return
    const nodes = cur.nodes.filter((n) => selection.includes(n.id) && !n.hidden && !n.locked)
    if (nodes.length === 0) return
    const toCanvas = alignTarget === 'canvas' || nodes.length === 1
    const aligned = new Map(alignNodes(cur.page, nodes, action, toCanvas).map((n) => [n.id, n]))
    commitEdit(cur.nodes.map((n) => aligned.get(n.id) ?? n))
  }

  const distribute = (axis: 'h' | 'v') => {
    const cur = layoutRef.current
    if (!cur) return
    const nodes = cur.nodes.filter((n) => selection.includes(n.id) && !n.hidden && !n.locked)
    const out = distributeNodes(nodes, axis)
    if (!out) {
      notify('error', '选区空间不足', '先拉开最外侧组件，再等间距分布')
      return
    }
    const map = new Map(out.map((n) => [n.id, n]))
    commitEdit(cur.nodes.map((n) => map.get(n.id) ?? n))
  }

  const equalSize = (axis: 'w' | 'h') => {
    const cur = layoutRef.current
    if (!cur) return
    const nodes = cur.nodes.filter((n) => selection.includes(n.id) && !n.hidden && !n.locked)
    const map = new Map(equalizeSize(nodes, axis).map((n) => [n.id, n]))
    commitEdit(cur.nodes.map((n) => map.get(n.id) ?? n))
  }

  const toggleLock = useCallback(() => {
    const cur = layoutRef.current
    if (!cur) return
    const anyUnlocked = cur.nodes.some((n) => selection.includes(n.id) && !n.locked)
    commitEdit(cur.nodes.map((n) => (selection.includes(n.id) ? { ...n, locked: anyUnlocked } : n)))
  }, [commitEdit, selection, layoutRef])

  /** 标题行那枚移除按钮只**打开**确认弹窗；真正删在弹窗里（用户 2026-10-13："需要二次确认"）。 */
  const removeSelection = () => {
    const cur = layoutRef.current
    if (!cur || selection.length === 0) return
    commitEdit(cur.nodes.filter((n) => !selection.includes(n.id)))
    setSelection([])
    setConfirmingRemove(false)
  }

  /** 画布拖动/缩放的每一帧：整页预览（画布已经算好让位），松手收一次手势 */
  const dragNodes = (next: PageNode[], phase: 'move' | 'end') => {
    const cur = layoutRef.current
    if (!cur) return
    if (phase === 'move') liveEdit('drag', next, {})
    else {
      liveEdit('drag', next, {}) // 手势已压过快照，这里不会再压
      endEdit()
    }
  }

  /** 右栏改几何（X/Y/W/H 或网格列/行）：走同一条"量化 + 避让"的路 */
  const setBox = (box: { x: number; y: number; w: number; h: number }, commit: boolean) => {
    const cur = layoutRef.current
    const node = cur?.nodes.find((n) => n.id === selection[0])
    if (!cur || !node) return
    const edited = { ...node, ...box }
    const next = cur.nodes.map((n) => (n.id === node.id ? edited : n))
    liveEdit(`box:${node.id}`, next, {})
    if (commit) endEdit()
  }

  /** 改页面设置：缩小画布/加列之后把组件重新夹一遍（网格布局再避让一次） */
  const patchPage = (patch: Partial<PageSettings>, commit: boolean) => {
    const cur = layoutRef.current
    if (!cur) return
    // 显示网格 ⇄ 吸附 的联动在这里统一走一遍（工具栏、将来的任何入口都守同一条不变式）
    const effective = withGridSnap(cur.page, patch)
    const nextPage = { ...cur.page, ...effective }
    const clamped = boundNodes(nextPage, cur.nodes)
    // 参考线也是页面内容：画布改小时跟组件一样夹回页面内（没动就返回同一个数组）
    const clampedGuides = boundGuides(nextPage, cur.page.userGuides)
    liveEdit('page', clamped, { ...effective, userGuides: clampedGuides })
    if (commit) endEdit()
  }

  /** ⌘D / 画布右键菜单：选中的都复制一份（锁定的跳过）。工具栏那枚按钮已删（用户 2026-10-13） */
  const duplicateSelection = useCallback(() => {
    const cur = layoutRef.current
    if (!cur) return
    let nodes = cur.nodes
    let height = cur.page.height
    const ids: string[] = []
    for (const n of cur.nodes) {
      if (!selection.includes(n.id) || n.locked) continue
      const made = duplicateNode(n, { ...cur.page, height }, nodes)
      nodes = made.nodes
      height = made.height
      ids.push(made.node.id)
    }
    if (ids.length === 0) return
    commitEdit(nodes, { height })
    setSelection(ids)
  }, [commitEdit, selection, layoutRef, setSelection])

  /** 图层/右栏的锁定与隐藏开关 */
  const toggleNodeFlag = (id: string, flag: 'locked' | 'hidden') => {
    const cur = layoutRef.current
    const target = cur?.nodes.find((n) => n.id === id)
    if (!cur || !target) return
    commitEdit(cur.nodes.map((n) => (n.id === id ? { ...n, [flag]: !n[flag] } : n)))
  }

  return {
    addNode,
    align,
    distribute,
    equalSize,
    removeSelection,
    setBox,
    patchPage,
    duplicateSelection,
    toggleNodeFlag,
    toggleLock,
    dragNodes,
  }
}
