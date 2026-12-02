import { useCallback, useRef, useState } from 'react'
import type { CanvasChange } from '../../contracts/canvas'
import type { PageLayout, PageNode } from '../../lib/pageLayoutApi'

/** 右键菜单的落点：视口坐标（定位面板）+ 画布坐标（"在点到的位置加参考线"）。 */
export type MenuAt = {
  x: number
  y: number
  canvasX: number
  canvasY: number
  nodeId: string | null
  guideId: string | null
}

/**
 * 工作台的**界面状态**（2026-10-22，判据 7）。
 *
 * 全是 `useState` 与两个 ref —— 没有副作用、没有业务判断，所以能整块搬出来。
 * 单独一个文件的理由很实际：编排那个文件已经有 380 行，再把状态塞回去就过 400 的上限了
 * （`structure.test` 的规矩：新文件不得超过 400 行）。
 */
export function useCanvasEditorState() {
  const [layout, setLayout] = useState<PageLayout | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selection, setSelection] = useState<string[]>([])
  const [dirty, setDirty] = useState(false)
  const [preview, setPreview] = useState(false)
  /** 缩放：数字 = 具体比例；'fit' = 适合宽度（画布自己量视口算） */
  const [zoomMode, setZoomMode] = useState<number | 'fit'>('fit')
  const [scale, setScale] = useState(1)
  /**
   * 「适应页面内容」的**重新居中令牌**（用户 2026-10-13："现在如果大小合适，然后移动了视区
   * 位置，不会回到两向都居中"）。每次请求 fit 都 +1：**即使当前缩放已经等于 fit 比例**
   * （`setZoomMode('fit')` 同值会被 React 挡掉、scale 也没变），令牌一变就能让画布那条
   * `useLayoutEffect` 重跑一遍居中。两个入口（档位菜单 + 状态栏一键）共用这一个计数器。
   */
  const [fitNonce, setFitNonce] = useState(0)
  const requestZoom = useCallback((mode: number | 'fit') => {
    if (mode === 'fit') setFitNonce((n) => n + 1)
    setZoomMode(mode)
  }, [])
  /** 画布工具：选择 / 平移（工具栏与空格键都能切） */
  const [tool, setTool] = useState<'select' | 'hand'>('select')
  /** 右栏那三个 tab 由页面持有（画布双击要能把它切到「数据」） */
  const [inspectorTab, setInspectorTab] = useState<'data' | 'style' | 'interaction'>('data')
  /** 对齐参考：所选组件边界 / 整个画布 */
  const [alignTarget, setAlignTarget] = useState<'selection' | 'canvas'>('canvas')
  /** 切到网格布局要先问一句（不可无损还原） */
  /** ⌘C/⌘V 与右键菜单共用的剪贴板（会话内）；用 state 而不是 ref —— 菜单要跟着它反显"粘贴"能不能点 */
  const [clipboard, setClipboard] = useState<PageNode[]>([])
  /** 画布右键菜单（null = 关着） */
  const [menu, setMenu] = useState<MenuAt | null>(null)
  /**
   * 选中的那条参考线（左键点中 / 右键命中）—— 「删除」只删它这一条，不再"空右键删全部"
   * （用户 2026-10-13："参考线的删除，是选中参考线，右键才可以删除"）。
   */
  const [selectedGuide, setSelectedGuide] = useState<string | null>(null)
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({})

  const [renaming, setRenaming] = useState(false)
  const [confirmingRename, setConfirmingRename] = useState<string | null>(null)
  /** 移除组件也要二次确认（与改名 / 删页面同一套弹窗） */
  const [confirmingRemove, setConfirmingRemove] = useState(false)
  // 四个确认/改名浮层的"关掉这一层"（Esc + 点遮罩）—— 走共享钩子（原来都没有 Esc）。
  /**
   * 组件改名：**弹窗里改**（用户 2026-10-13："改名改成弹出一个弹窗，然后在弹窗里修改，
   * 然后确认，基本样式跟确认弹窗一致，就是揉进去一个输入框改名的内容"）。
   * `null` = 关着；开着时草稿在 `renameDraft`。
   */
  const [renamingNode, setRenamingNode] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')

  /** 撤销/重做栈（会话内）：每项是"整页的一份快照"，与落库的形状一致。 */
  /** 供卸载时的兜底保存读（effect 的清理函数不能靠闭包里的旧值） */
  const layoutRef = useRef<PageLayout | null>(null)
  /** 选区的最新值：桥的 `getSelection` 要读它，不能闭包住注册那一刻的 `[]`。 */
  const selectionRef = useRef<string[]>([])
  /** AI 正要改的组件（确认期间在画布上高亮；`null` = 没有）。 */
  const [aiPreview, setAiPreview] = useState<CanvasChange[] | null>(null)
  const dirtyRef = useRef(false)
  layoutRef.current = layout
  dirtyRef.current = dirty
  selectionRef.current = selection

  return {
    aiPreview,
    alignTarget,
    clipboard,
    confirmingRemove,
    confirmingRename,
    dirty,
    dirtyRef,
    fitNonce,
    imageUrls,
    inspectorTab,
    layout,
    layoutRef,
    loadError,
    menu,
    preview,
    renameDraft,
    renaming,
    renamingNode,
    requestZoom,
    scale,
    selectedGuide,
    selection,
    selectionRef,
    setAiPreview,
    setAlignTarget,
    setClipboard,
    setConfirmingRemove,
    setConfirmingRename,
    setDirty,
    setFitNonce,
    setImageUrls,
    setInspectorTab,
    setLayout,
    setLoadError,
    setMenu,
    setPreview,
    setRenameDraft,
    setRenaming,
    setRenamingNode,
    setScale,
    setSelectedGuide,
    setSelection,
    setTool,
    setZoomMode,
    tool,
    zoomMode,
  }
}
