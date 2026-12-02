import { useState } from 'react'
import type { PreviewFilter, PreviewSort } from '../../lib/fileIngestApi'

/**
 * 数据集详情页"预览 + 右栏"这半边的界面状态（2026-10-22，判据 7）。
 *
 * 都是纯 UI 状态、没有副作用，所以能整块搬出来而不动渲染：
 * 选中列、字段表刷新计数、Profile 开关、每页行数、三个面板的宽度/可见性、排序与筛选、洞察标题菜单。
 *
 * 之所以先切这一块：主体 JSX 要 25+ 个 props，等这半边状态独立了，页面就能整体把它当
 * `preview` 对象传下去。
 */
export function useDatasetPreviewState() {
  const [activeField, setActiveField] = useState<string | null>(null)
  /** 字段表改过之后 +1，触发左栏重新取数。 */
  const [schemaVersion, setSchemaVersion] = useState(0)
  const [profileOn, setProfileOn] = useState(true)
  const [previewPageSize, setPreviewPageSize] = useState(100)
  /** 左栏宽度（可拖）。 */
  const [split, setSplit] = useState(240)
  /** 右栏（数据洞察）宽度（可拖）。 */
  const [dwWidth, setDwWidth] = useState(300)
  /** +1 让预览清空选中列（拖拽刚结束时不算）。 */
  const [clearSignal, setClearSignal] = useState(0)
  const [sorts, setSorts] = useState<PreviewSort[]>([])
  const [filters, setFilters] = useState<PreviewFilter[]>([])
  const [keepMatching, setKeepMatching] = useState(true)
  const [dwVisible, setDwVisible] = useState({ summary: true, filters: true, sorts: true })
  /** 「数据洞察」标题行 ⋯ 菜单的锚点（开着 = 非空） */
  const [dwMenu, setDwMenu] = useState<HTMLElement | null>(null)

  return {
    activeField,
    setActiveField,
    schemaVersion,
    setSchemaVersion,
    profileOn,
    setProfileOn,
    previewPageSize,
    setPreviewPageSize,
    split,
    setSplit,
    dwWidth,
    setDwWidth,
    clearSignal,
    setClearSignal,
    sorts,
    setSorts,
    filters,
    setFilters,
    keepMatching,
    setKeepMatching,
    dwVisible,
    setDwVisible,
    dwMenu,
    setDwMenu,
  }
}
