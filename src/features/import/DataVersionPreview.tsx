import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Filter,
  ListFilter,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react'
import {
  fileIngestApi,
  type DataPreview,
  type FieldProfile,
  type FilterOp,
  type PreviewFilter,
  type PreviewFilterCondition,
  type PreviewSort,
  type SchemaField,
  type VersionProfile,
} from '../../lib/fileIngestApi'
import {
  alignCellClass,
  displayCellValue,
  nullDisplayText,
  valignCellClass,
  wrapCellClass,
} from '../../lib/displayFormat'
import { AppInvokeError } from '../../lib/invoke'
import { writeClipboardText } from '../../lib/clipboardApi'
import { isDragGuardActive } from '../../lib/dragGuard'
import { useSplitter } from '../../hooks/useSplitter'
import {
  MAX_COL_WIDTH,
  MIN_COL_WIDTH,
  computeExpandWidth,
  estimateColumnWidth,
  noopDragging,
} from './columnWidth'
import { DtypeIcon } from '../../components/DtypeIcon'
import { Select } from '../../components/controls/Select'
import { Menu } from '../../components/controls/Menu'
import { Skeleton } from '../../components/states/Skeleton'
import { ErrorState } from '../../components/states/ErrorState'
import { needsValueForOp, wranglerOpLabel, wranglerOpsFor } from '../../lib/filterOps'
import { ColumnProfile } from './PreviewProfile'
import { Button } from '../../components/controls/Button'
import { PreviewProfileToggle } from './PreviewProfileToggle'

interface Props {
  versionId: string
  /** Bump to re-fetch the preview after a field edit (rename/dtype/visibility). */
  schemaVersion?: number
  /** Per-column quality profile — drives the in-column profile row. */
  profile?: VersionProfile | null
  /** Field selected in the left fields pane — the matching column is highlighted & scrolled into view. */
  highlightField?: string | null
  /** 点击列名选中整列（页面持有选择态）。 */
  onSelectColumn?: (name: string) => void
  /** 点击表格空白区域取消选择（列/单元格）。 */
  onClearSelection?: () => void
  /** 页面级空白点击信号——外部（页面）每次递增，组件据此清空单元格选中。 */
  clearSignal?: number
  /** Profile 开关 / 每页行数 — 由外部（页面）持有，控件在 PreviewHeader。 */
  profileOn?: boolean
  level?: 'compact' | 'detailed' | 'stats'
  pageSize?: number
  onProfileToggle?: (on: boolean) => void
  onLevelChange?: (level: 'compact' | 'detailed' | 'stats') => void
  onPageSizeChange?: (n: number) => void
  /** 排序/筛选为受控状态（提升到页面，右侧 Data Wrangler 面板共享）。 */
  sorts?: PreviewSort[]
  filters?: PreviewFilter[]
  keepMatching?: boolean
  onSortsChange?: (s: PreviewSort[]) => void
  onFiltersChange?: (f: PreviewFilter[]) => void
}

export type { FilterOp, PreviewFilter, PreviewSort } from '../../lib/fileIngestApi'

/** 菜单里的点击不往表格冒：表格的 onClick 是"点空白 = 取消选中"。 */
const stopClick = (e: React.MouseEvent) => e.stopPropagation()

const PAGE_SIZE_OPTIONS = [10, 50, 100]

/** 每页行数的下拉选项（值要字符串：`Select` 的契约；模块级常量，不每次渲染新建）。 */
const PAGE_SIZE_CHOICES = PAGE_SIZE_OPTIONS.map((n) => ({ value: String(n), label: `${n} 行` }))

/** 需要值才生效的筛选操作符（missing/nonmissing/nonempty/empty 无需值）。 */
function filterNeedsValue(op?: string): boolean {
  return !!op && !['missing', 'nonmissing', 'nonempty', 'empty'].includes(op)
}

/** 列宽（自定最小值 + 按 Profile 完整展示自适应）：
 *  取 max(最小宽度 140, 列头宽, Profile 内容宽, 内容采样宽)，上限 480。 */

/**
 * 数据预览 — 一体化列布局（v4 重构）。
 *
 * 每列 = 列头（identity：图标/名称/类型 + hover 排序/筛选按钮）+ 字段 Profile
 * （简洁：空值/唯一；详细：+ 分布/范围/Top）+ 单元格。列随视口横向滚动，
 * Profile 与列同宽同滚动（"Column Profile belongs to the column"）。
 * 排序与筛选全部在 Rust/DuckDB 端完成（白名单 + 参数绑定），React 只传条件。
 */
export function DataVersionPreview({
  versionId,
  schemaVersion = 0,
  profile = null,
  highlightField = null,
  onSelectColumn,
  onClearSelection,
  clearSignal = 0,
  profileOn = true,
  pageSize = 100,
  sorts = [],
  filters = [],
  keepMatching = true,
  onSortsChange,
  onFiltersChange,
}: Props) {
  const [data, setData] = useState<DataPreview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [offset, setOffset] = useState(0)
  /** 列头浮层：筛选▼ / 排序↑ / ⋯ 分别打开 —— 现用 openMenu(筛选)/openActions(⋯)。 */
  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const [openActions, setOpenActions] = useState<string | null>(null)
  /** 排序浮层目标列。 */
  const [sortMenuCol, setSortMenuCol] = useState<string | null>(null)
  /** 全局单选：同一时刻只有一个单元格被选中。 */
  const [selectedCell, setSelectedCell] = useState<{ col: string; row: number } | null>(null)

  // 页面级空白点击 → 外部递增信号 → 清空单元格选中（列选中由页面 onClearSelection 处理）。
  useEffect(() => {
    if (clearSignal) setSelectedCell(null)
  }, [clearSignal])
  /** 用户手动拖拽调整的列宽（覆盖估算值）。 */
  const [userWidths, setUserWidths] = useState<Record<string, number>>({})
  /** 复制成功右下角通知。 */
  const [copyToast, setCopyToast] = useState<string | null>(null)
  const toastTimer = useRef<number | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const previewColsRef = useRef<HTMLDivElement>(null)

  const notifyCopied = (label: string) => {
    setCopyToast(label)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setCopyToast(null), 1600)
  }
  const fetchSeq = useRef(0)

  // 每页行数变化 → 回到第一页（避免页码越界）。
  useEffect(() => {
    setOffset(0)
  }, [pageSize])

  useEffect(() => {
    const seq = ++fetchSeq.current
    setLoading(true)
    const timer = window.setTimeout(() => {
      fileIngestApi
        .previewVersionData(versionId, {
          offset,
          limit: pageSize,
          sorts,
          // 空值条件不触发：需要值(equals/contains/greater…)但 value 空的排除；
          // 空列「选择列」占位 / 无有效条件的分组不发送。
          filters: filters
            .map((g) => ({
              ...g,
              conditions: (g.conditions ?? []).filter(
                (c) => !filterNeedsValue(c.op) || (c.value ?? '').trim() !== '',
              ),
            }))
            .filter((g) => g.column && (g.conditions?.length ?? 0) > 0),
          keep_matching: keepMatching,
        })
        .then((d) => {
          if (seq !== fetchSeq.current) return
          setData(d)
          setLoading(false)
          // 字段被隐藏/重命名后，清理指向已不存在列的排序/筛选
          // （否则后端白名单校验会报「未知字段」）。
          const names = new Set(d.fields.map((f) => f.name))
          if (sorts.some((x) => x.column && !names.has(x.column))) {
            onSortsChange?.(sorts.filter((x) => !x.column || names.has(x.column)))
          }
          if (filters.some((x) => x.column && !names.has(x.column))) {
            onFiltersChange?.(filters.filter((x) => !x.column || names.has(x.column)))
          }
        })
        .catch((err) => {
          if (seq !== fetchSeq.current) return
          setError(err instanceof AppInvokeError ? err.message : String(err))
          setLoading(false)
        })
    }, 200)
    return () => window.clearTimeout(timer)
  }, [
    versionId,
    schemaVersion,
    offset,
    pageSize,
    sorts,
    filters,
    keepMatching,
    onSortsChange,
    onFiltersChange,
  ])

  /** 一体列换行：跨列同步每行高度。某列单元格因「自动换行」变高时，其余列同行动态补到该行
      最大高度，保持整行横向对齐（列宽不变）。按 data-crow 分组，量到自然高后取每行最大值写
      min-height；在 useLayoutEffect（绘制前）内同步，无闪烁。 */
  useLayoutEffect(() => {
    const root = previewColsRef.current
    if (!root || !data || data.rows.length === 0) return
    // No wrapping columns → every row is the default 27px height, so the
    // cross-column measurement is a no-op. Bail early: scanning every cell's
    // offsetHeight forces synchronous layout on each render, which freezes the
    // main thread on wide tables.
    if (!data.fields.some((f) => f.display_wrap)) return
    const cells = Array.from(root.querySelectorAll<HTMLElement>('[data-crow]'))
    if (!cells.length) return
    // 先清掉已有 min-height 以量到自然高度，避免被上一轮最大高度影响
    for (const c of cells) c.style.minHeight = ''
    const rowH = new Map<number, number>()
    for (const c of cells) {
      const r = Number(c.dataset.crow)
      rowH.set(r, Math.max(rowH.get(r) ?? 0, c.offsetHeight))
    }
    for (const c of cells) {
      const r = Number(c.dataset.crow)
      const h = rowH.get(r) ?? 0
      c.style.minHeight = h > 27 ? `${h}px` : ''
    }
  }, [data, userWidths])

  /** 关闭全部列头菜单（互斥；点外面 / Esc 由 `Menu` 调这里）。 */
  const closeAllMenus = useCallback(() => {
    setOpenMenu(null)
    setOpenActions(null)
    setSortMenuCol(null)
    // 清理无有效条件的空筛选组（添加筛选器后未输入内容 → 不保留筛选，icon 随之消失）
    const effective = filters.filter((g) =>
      g.conditions?.some((c) => !filterNeedsValue(c.op) || (c.value ?? '').trim() !== ''),
    )
    if (effective.length !== filters.length) onFiltersChange?.(effective)
  }, [filters, onFiltersChange])

  // 字段面板选择 → 高亮列并滚动到视野中央；列选中与单元格选中互斥。
  useEffect(() => {
    if (!highlightField) return
    setSelectedCell(null)
    const el = scrollRef.current?.querySelector(`[data-col="${CSS.escape(highlightField)}"]`)
    el?.scrollIntoView?.({ inline: 'center', block: 'nearest', behavior: 'smooth' })
  }, [highlightField])

  // 若该列已排序则移到末位并更新方向，否则作为新排序添加到末位（支持多列排序）。
  const upsertSort = (column: string, dir: 'asc' | 'desc'): PreviewSort[] => {
    const rest = sorts.filter((s) => s.column !== column)
    return [...rest, { column, dir, nulls_first: false }]
  }
  const sortAsc = (column: string) => {
    setOffset(0)
    onSortsChange?.(upsertSort(column, 'asc'))
  }
  const sortDesc = (column: string) => {
    setOffset(0)
    onSortsChange?.(upsertSort(column, 'desc'))
  }
  const clearSort = () => {
    setOffset(0)
    onSortsChange?.([])
  }
  /** 打开/关闭筛选浮层（列头筛选 icon，toggle；并关闭其它菜单）。 */
  const toggleFilterMenu = (column: string) => {
    setOpenActions(null)
    setSortMenuCol(null)
    setOpenMenu((prev) => (prev === column ? null : column))
  }
  /** 打开筛选浮层（⋯ 添加筛选器）：立即出现筛选 icon（创建待定空组），弹窗锚定 icon。 */
  const openFilter = (column: string) => {
    if (!groupFor(column)) {
      onFiltersChange?.([
        ...filters,
        { column, conditions: [{ op: 'contains', value: '', case_sensitive: false }] },
      ])
    }
    setOpenActions(null)
    setSortMenuCol(null)
    setOpenMenu(column)
  }
  const toggleActions = (column: string) => {
    setOpenMenu(null)
    setSortMenuCol(null)
    setOpenActions((prev) => (prev === column ? null : column))
  }
  const toggleSortMenu = (column: string) => {
    setOpenMenu(null)
    setOpenActions(null)
    setSortMenuCol((prev) => (prev === column ? null : column))
  }

  // 拖拽列右边线调整列宽（react-data-grid 风格）。
  // 双击列头：按内容（Profile + 数据）重算并应用该列宽（Data Wrangler 双击 max-content 语义）。
  const autoResizeColumn = (name: string) => {
    if (!data) return
    const f = data.fields.find((x) => x.name === name)
    if (!f) return
    const w = computeExpandWidth(
      name,
      data.rows,
      f,
      profile?.fields.find((p) => p.name === name),
    )
    setUserWidths((prev) => (prev[name] === w ? prev : { ...prev, [name]: w }))
  }

  /**
   * 记下用户拖出来的列宽（2026-10-22：拖动手势改由 `useSplitter` 提供，这里只负责落盘）。
   *
   * 原来这段是**手写的 pointer 监听**（`document.addEventListener` + 自己夹取），
   * 与数据集详情页那两条分隔条、复合数据集那两条是同一件事的第 N 份实现。
   * 现在夹取留在调用方（列宽的上下限是本页的领域知识），拖动/指针捕获/整窗锁/键盘由原语给。
   */
  const setColumnWidth = (name: string, w: number) => {
    const clamped = Math.max(MIN_COL_WIDTH, Math.min(MAX_COL_WIDTH, Math.round(w)))
    setUserWidths((prev) => (prev[name] === clamped ? prev : { ...prev, [name]: clamped }))
  }

  /** 该列的筛选器组（如有）。 */
  const groupFor = (column: string) => filters.find((f) => f.column === column)
  /** 设置/移除该列的筛选器组（空组移除）；并重置分页。 */
  const setFilterGroup = (column: string, group: PreviewFilter | null) => {
    setOffset(0)
    const others = filters.filter((f) => f.column !== column)
    onFiltersChange?.(group ? [...others, group] : others)
  }
  /** 更新组内第 ci 个条件（组不存在则新建单条件组）。 */
  const updateFilterCond = (column: string, ci: number, patch: Partial<PreviewFilterCondition>) => {
    const g = groupFor(column)
    const conditions = g
      ? g.conditions.map((c, i) => (i === ci ? { ...c, ...patch } : c))
      : [{ ...patch }]
    setFilterGroup(column, { column, conditions })
  }
  /** 更新第 ci 个条件的值（基础/高级共用；主条件清空则移除该列筛选）。 */
  const onFilterValue = (column: string, ci: number, raw: string) => {
    const value = raw.trim()
    if (ci === 0 && !value) {
      onFiltersChange?.(filters.filter((f) => f.column !== column))
      setOffset(0)
      return
    }
    const existing = groupFor(column)?.conditions?.[ci]
    updateFilterCond(column, ci, { ...(existing ? {} : { op: 'contains' }), value })
    setOffset(0)
  }
  /** 更新第 ci 个条件的操作符（高级选项）。 */
  const onFilterCondOp = (column: string, ci: number, op: FilterOp) => {
    setOffset(0)
    const g = groupFor(column)
    const cs = g?.conditions?.[ci]?.case_sensitive ?? false
    if (['nonempty', 'empty', 'missing'].includes(op)) {
      updateFilterCond(column, ci, { op, value: '', case_sensitive: false })
      return
    }
    updateFilterCond(column, ci, {
      op,
      value: g?.conditions?.[ci]?.value ?? '',
      case_sensitive: cs,
    })
  }
  /** 切换第 ci 个条件的大小写（Aa）。 */
  const onFilterCondCase = (column: string, ci: number) => {
    const g = groupFor(column)
    updateFilterCond(column, ci, {
      case_sensitive: !(g?.conditions?.[ci]?.case_sensitive ?? false),
    })
    setOffset(0)
  }
  /** 添加一个条件（高级选项）。 */
  const onAddCondition = (column: string) => {
    const g = groupFor(column)
    setFilterGroup(column, {
      column,
      conditions: [...(g?.conditions ?? []), { op: 'contains', value: '', case_sensitive: false }],
    })
  }
  /** 删除第 ci 个条件（高级选项）；组空则移除该组。 */
  const onRemoveCondition = (column: string, ci: number) => {
    const g = groupFor(column)
    if (!g) return
    const conditions = g.conditions.filter((_, i) => i !== ci)
    setFilterGroup(column, conditions.length === 0 ? null : { column, conditions })
  }
  /** 切换某条件的组内连接词（和/或，第 2 条起）。 */
  const onFilterCondLogic = (column: string, ci: number) => {
    const g = groupFor(column)
    updateFilterCond(column, ci, { logic: g?.conditions?.[ci]?.logic === 'or' ? 'and' : 'or' })
    setOffset(0)
  }
  /** Reset to basic filter：还原为单条默认「包含」条件（基本搜索）。 */
  const onResetToBasic = (column: string) => {
    const g = groupFor(column)
    const first = g?.conditions?.[0]
    setFilterGroup(column, {
      column,
      conditions: [
        {
          op: 'contains',
          value: first?.value ?? '',
          case_sensitive: first?.case_sensitive ?? false,
        },
      ],
    })
    setOffset(0)
  }
  /** 切换该列筛选器组的组间连接词（和/或；其余筛选器前置连接词）。 */
  const onFilterGroupLogic = (column: string) => {
    const g = groupFor(column)
    const next: PreviewFilter = {
      ...(g ?? { column, conditions: [] }),
      logic: g?.logic === 'or' ? 'and' : 'or',
    }
    setFilterGroup(column, next)
    setOffset(0)
  }

  // 单列快捷展示：派生自受控多组（有列才视为生效筛选；「选择列」占位不计）。
  /** 真正生效的筛选器（含至少一个有效条件）——用于「没有匹配的数据」提示/分页。 */
  const appliedFilter =
    filters.find(
      (g) =>
        g.column &&
        g.conditions?.some((c) => !filterNeedsValue(c.op) || (c.value ?? '').trim() !== ''),
    ) ?? null
  /** 生效筛选器组（忽略「选择列」占位）——用于列头筛选顺序计数。 */
  const effectiveFilters = filters.filter((g) => g.column)
  const filterCount = effectiveFilters.length

  const page = Math.max(1, Math.floor(offset / pageSize) + 1)
  const totalPages = Math.max(1, Math.ceil((data?.total_rows ?? 0) / pageSize))
  const from = data && data.total_rows > 0 ? offset + 1 : 0
  const to = data ? Math.min(offset + data.rows.length, data.total_rows) : 0
  const showProfile = profileOn && profile != null

  if (error)
    return (
      <ErrorState
        message={error}
        onRetry={() => {
          setError(null)
          fetchSeq.current++
          setLoading(true)
          fileIngestApi
            .previewVersionData(versionId, {
              offset,
              limit: pageSize,
              sorts,
              filters,
              keep_matching: keepMatching,
            })
            .then((d) => {
              setData(d)
              setLoading(false)
            })
            .catch((e) => {
              setError(String(e))
              setLoading(false)
            })
        }}
      />
    )

  return (
    <div className="data-preview-wrap">
      {/* 一体化列滚动区 */}
      <div
        className="preview-scroll"
        ref={scrollRef}
        onClick={(e) => {
          // 点击非单元格/非列头/非浮层的空白区域 → 取消列与单元格选择。
          const t = e.target as Element
          if (isDragGuardActive()) return
          if (
            !t.closest('.cell') &&
            !t.closest('.col-identity') && // 列头（含 ⋮ 列操作按钮）点击不取消选中
            !t.closest('.col-actions-menu') &&
            !t.closest('.col-filter-menu') &&
            !t.closest('.cell-ctx-menu')
          ) {
            setSelectedCell(null)
            onClearSelection?.()
          }
        }}
      >
        {!data || data.rows.length === 0 ? (
          <p className="preview-empty">
            {!data ? '暂无数据' : offset > 0 || appliedFilter ? '没有匹配的数据' : '暂无数据'}
          </p>
        ) : (
          <div className="preview-cols" ref={previewColsRef}>
            {data.fields.map((f) => (
              <PreviewColumn
                key={f.name}
                field={f}
                rows={data.rows}
                rowOffset={offset}
                colWidth={
                  userWidths[f.name] ??
                  estimateColumnWidth(
                    f.name,
                    profile?.fields.find((p) => p.name === f.name),
                  )
                }
                fieldProfile={profile?.fields.find((p) => p.name === f.name)}
                rowCount={profile?.row_count ?? 0}
                onResize={(w: number) => setColumnWidth(f.name, w)}
                onAutoResize={() => autoResizeColumn(f.name)}
                filter={filters.find((g) => g.column === f.name) ?? null}
                sorts={sorts}
                sortMenuCol={sortMenuCol}
                menuOpen={openMenu === f.name}
                actionsOpen={openActions === f.name}
                showProfile={showProfile}
                highlighted={highlightField === f.name}
                onSelectColumn={() => onSelectColumn?.(f.name)}
                selectedCell={selectedCell}
                onSelectCell={(row: number) => {
                  // 选中单元格 → 取消列选中（互斥）
                  onClearSelection?.()
                  setSelectedCell((prev) =>
                    prev && prev.col === f.name && prev.row === row ? null : { col: f.name, row },
                  )
                }}
                onSelectCellExact={(row: number) => {
                  onClearSelection?.()
                  setSelectedCell({ col: f.name, row })
                }}
                onCopied={notifyCopied}
                onSortAsc={() => sortAsc(f.name)}
                onSortDesc={() => sortDesc(f.name)}
                onClearSort={clearSort}
                onToggleActions={() => toggleActions(f.name)}
                onToggleSortMenu={() => toggleSortMenu(f.name)}
                onToggleFilter={() => toggleFilterMenu(f.name)}
                onOpenFilter={() => openFilter(f.name)}
                onCloseMenus={closeAllMenus}
                filterIndex={effectiveFilters.findIndex((g) => g.column === f.name)}
                filterCount={filterCount}
                onFilterValue={(ci, v) => onFilterValue(f.name, ci, v)}
                onCondOp={(ci, op) => onFilterCondOp(f.name, ci, op)}
                onCondCase={(ci) => onFilterCondCase(f.name, ci)}
                onClearFilter={() => {
                  onFiltersChange?.(filters.filter((x) => x.column !== f.name))
                  setOffset(0)
                  setOpenMenu(null)
                }}
                onAddCondition={() => onAddCondition(f.name)}
                onRemoveCondition={(ci) => onRemoveCondition(f.name, ci)}
                onCondLogic={(ci) => onFilterCondLogic(f.name, ci)}
                onResetToBasic={() => onResetToBasic(f.name)}
                onGroupLogic={() => onFilterGroupLogic(f.name)}
              />
            ))}
          </div>
        )}
        {loading && (
          <div className="preview-loading" role="status" aria-label="正在载入预览">
            {/* 表格形状的骨架：翻页/换筛选时读起来是"行在来"，不是"页面在转圈"。 */}
            <div className="preview-skeleton" aria-hidden="true">
              <Skeleton className="skel-preview-head" />
              {[92, 83, 74, 65, 56, 47].map((width) => (
                <Skeleton key={width} className="skel-preview-row" style={{ width: `${width}%` }} />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 复制成功右下角通知（Data Wrangler 风格） */}
      {copyToast && (
        <div className="preview-copy-toast" role="status">
          {copyToast}
        </div>
      )}

      {/* 分页（过滤状态不再在底栏显示；筛选状态看列头 icon） */}
      {(data?.total_rows ?? 0) > pageSize || appliedFilter ? (
        <div className="data-preview-pager">
          <span className="data-preview-pager__spacer" />
          <Button
            variant="ghost"
            size="sm"
            disabled={page <= 1}
            onClick={() => setOffset(Math.max(0, offset - pageSize))}
            aria-label="上一页"
          >
            <ChevronLeft size={13} />
          </Button>
          <span className="data-preview-pager__label">
            第 {from}–{to} 行 · 共 {(data?.total_rows ?? 0).toLocaleString()} 行
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={page >= totalPages}
            onClick={() => setOffset(offset + pageSize)}
            aria-label="下一页"
          >
            <ChevronRight size={13} />
          </Button>
        </div>
      ) : null}
    </div>
  )
}

/** 单列：列头（⋮ 菜单 / 点列名选中）+ 筛选浮层 + 字段 Profile + 单元格（单选 + 右键复制）。 */
function PreviewColumn({
  field,
  rows,
  rowOffset,
  colWidth,
  fieldProfile,
  rowCount,
  filter,
  sorts,
  sortMenuCol,
  menuOpen,
  actionsOpen,
  showProfile,
  highlighted,
  onSelectColumn,
  selectedCell,
  onSelectCell,
  onSelectCellExact,
  onCopied,
  onResize,
  onAutoResize,
  onSortAsc,
  onSortDesc,
  onClearSort,
  onToggleActions,
  onToggleSortMenu,
  onToggleFilter,
  onOpenFilter,
  onCloseMenus,
  filterIndex,
  filterCount,
  onFilterValue,
  onCondOp,
  onCondCase,
  onAddCondition,
  onRemoveCondition,
  onCondLogic,
  onResetToBasic,
  onGroupLogic,
  onClearFilter,
}: {
  field: SchemaField
  rows: Record<string, unknown>[]
  rowOffset: number
  colWidth: number
  fieldProfile?: FieldProfile
  rowCount: number
  filter: PreviewFilter | null
  sorts: PreviewSort[]
  sortMenuCol: string | null
  menuOpen: boolean
  actionsOpen: boolean
  showProfile: boolean
  highlighted: boolean
  onSelectColumn: () => void
  selectedCell: { col: string; row: number } | null
  onSelectCell: (row: number) => void
  onSelectCellExact: (row: number) => void
  onCopied: (label: string) => void
  onResize: (width: number) => void
  onAutoResize: () => void
  onSortAsc: () => void
  onSortDesc: () => void
  onClearSort: () => void
  onToggleActions: () => void
  onToggleSortMenu: () => void
  onToggleFilter: () => void
  onOpenFilter: () => void
  onCloseMenus: () => void
  filterIndex: number
  filterCount: number
  onFilterValue: (ci: number, v: string) => void
  onCondOp: (ci: number, op: FilterOp) => void
  onCondCase: (ci: number) => void
  onAddCondition: () => void
  onRemoveCondition: (ci: number) => void
  onCondLogic: (ci: number) => void
  onResetToBasic: () => void
  onGroupLogic: () => void
  onClearFilter: () => void
}) {
  /**
   * 列宽把手 = 分隔条原语（2026-10-22）。`invert`：把手在列的**右缘**，往右拖才是变宽；
   * 夹取留在 `onResize`（`MIN/MAX_COL_WIDTH` 是本页的领域知识），原语只管手势与键盘。
   */
  const widthSplitter = useSplitter({
    axis: 'col',
    invert: true,
    value: colWidth,
    onChange: onResize,
    min: MIN_COL_WIDTH,
    homeValue: MIN_COL_WIDTH * 2,
    step: 16,
    onDraggingChange: noopDragging,
  })
  // 该字段在排序列表中的条目（支持多列排序：icon 反映自身方向与位次，
  // 与右侧排序管理器共享同一 sorts 状态，任何增删/改向都会同步到这里）。
  const fieldSort = sorts.find((x) => x.column === field.name) ?? null
  const sortActive = !!fieldSort
  const filterActive = filter?.column === field.name
  const colFilter = filterActive ? filter : null
  const sortMenuOpen = sortMenuCol === field.name
  const sortIndex = fieldSort ? sorts.findIndex((x) => x.column === field.name) : -1
  // 列头三个菜单的锚点（菜单 portal 到 body，不被表格的 overflow 截断；从锚点左下往下开）。
  // 筛选菜单锚定筛选 icon；从 ⋯「添加筛选器」打开的那一拍 icon 还没出来，先锚 ⋯
  const filterIconRef = useRef<HTMLButtonElement>(null)
  const sortIconRef = useRef<HTMLButtonElement>(null)
  const actionsRef = useRef<HTMLButtonElement>(null)
  const alignCls = alignCellClass(field.display_align, field.dtype)
  const cellAlignCls = alignCls.includes('right')
    ? ' cell--num'
    : alignCls.includes('center')
      ? ' cell--center'
      : ''
  // 单元格单选（全局状态 selectedCell）与右键菜单（固定定位在鼠标处）。
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; row: number } | null>(null)
  const cellSelected = (i: number) => selectedCell?.col === field.name && selectedCell?.row === i
  // 选中单元格所在行：整行浅灰（Data Wrangler row-selected）
  const rowSelected = (i: number) => selectedCell?.row === i

  /**
   * 单元格文本按 `[rows, field]` 缓存。
   *
   * `displayCellValue` 里是 `toLocaleString` —— **每格一次**，一页几百行 × 十几列就是几千次；
   * 而选中单元格、开列菜单只是换个 class，原来也要把整列重新格式化一遍。格式化结果只跟
   * 数据与字段配置有关（与选中态无关），所以缓存起来，选中/菜单只重渲染不加计算。
   */
  const rendered: (ReactNode | null)[] = useMemo(
    () =>
      rows.map((row) => {
        const v = row[field.name]
        return v === null || v === undefined ? null : displayCellValue(v, field)
      }),
    [rows, field],
  )

  const cellValue = (row: Record<string, unknown>) => {
    const v = row[field.name]
    return v === null || v === undefined
      ? nullDisplayText(field.null_display)
      : String(displayCellValue(v, field))
  }

  const [copiedCell, setCopiedCell] = useState<number | null>(null)
  const copyText = (text: string, label: string, rowIdx: number) => {
    // 优先用 Tauri clipboard 插件（WKWebView 的 navigator.clipboard 在自定义
    // scheme 下不可用）；失败回退到浏览器 clipboard。
    void writeClipboardText(text).catch(() => navigator.clipboard?.writeText(text).catch(() => {}))
    onCopied(label)
    // react-data-grid 风格：复制后单元格短暂蓝紫高亮反馈
    setCopiedCell(rowIdx)
    window.setTimeout(() => setCopiedCell((prev) => (prev === rowIdx ? null : prev)), 900)
  }

  return (
    <div
      className={`preview-col${highlighted ? ' preview-col--highlight' : ''}`}
      data-col={field.name}
      style={{ width: colWidth }}
    >
      {/* 列宽拖拽手柄（右缘，hover 显示）：拖动/指针捕获/整窗锁/键盘都走共享原语 */}
      <div
        className="preview-col-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label={`调整「${field.name}」列宽`}
        tabIndex={0}
        onPointerDown={widthSplitter.onPointerDown}
        onPointerMove={widthSplitter.onPointerMove}
        onPointerUp={widthSplitter.onPointerUp}
        onKeyDown={widthSplitter.onKeyDown}
        onDoubleClick={() => onAutoResize()}
        title="拖动或双击调整列宽"
      />
      {/* 列头 identity：类型icon + 名称 + 右侧状态icon(筛选/排序·激活才常驻) + ⋯(hover)；
          状态icon 排列在 ⋯ 左侧：按 筛选→排序→⋯ 弹性；双击 = 自动扩展列宽 */}
      <div className="col-identity" onDoubleClick={() => onAutoResize()}>
        <span className="col-identity__icon">
          <DtypeIcon dtype={field.dtype} size={12} />
        </span>
        <span
          className="col-identity__name"
          title={`${field.name}（点击选中整列）`}
          onClick={onSelectColumn}
        >
          {field.name}
        </span>
        <span
          className={`col-identity__actions${actionsOpen || menuOpen ? ' col-identity__actions--open' : ''}`}
        >
          {filterActive && (
            <button
              className="col-action col-action--state"
              ref={filterIconRef}
              onClick={onToggleFilter}
              aria-label={`筛选 ${field.name}`}
              title="筛选"
            >
              <Filter size={12} />
            </button>
          )}
          {sortActive && (
            <button
              className="col-action col-action--state"
              ref={sortIconRef}
              onClick={onToggleSortMenu}
              aria-label={`排序 ${field.name}`}
              title="排序"
            >
              {fieldSort?.dir === 'desc' ? <ArrowDown size={12} /> : <ArrowUp size={12} />}
            </button>
          )}
          <button
            className="col-action"
            ref={actionsRef}
            onClick={onToggleActions}
            aria-label={`列操作 ${field.name}`}
            title="列操作"
          >
            <MoreHorizontal size={12} />
          </button>
        </span>
      </div>

      {/* 排序菜单（从排序 icon 往下开）。三个菜单的点击都不往表格冒（表格点空白 = 取消选中） */}
      <Menu
        anchor={sortIconRef}
        open={sortMenuOpen && sortActive}
        onClose={onCloseMenus}
        className="col-sort-menu"
        sideOffset={2}
        onClick={stopClick}
      >
        <div className="cell-menu-head">
          排序顺序：{sortIndex === -1 ? '—' : `${sortIndex + 1}/${sorts.length}`}
        </div>
        <button
          className={`cam-item${sortActive && fieldSort?.dir === 'asc' ? ' cam-item--on' : ''}`}
          onClick={() => {
            onSortAsc()
            onCloseMenus()
          }}
        >
          按升序排序
        </button>
        <button
          className={`cam-item${sortActive && fieldSort?.dir === 'desc' ? ' cam-item--on' : ''}`}
          onClick={() => {
            onSortDesc()
            onCloseMenus()
          }}
        >
          按降序排序
        </button>
        <button
          className="cam-item"
          onClick={() => {
            onClearSort()
            onCloseMenus()
          }}
        >
          删除排序
        </button>
        <div className="cam-sep" />
        <button className="cam-item" onClick={() => onCloseMenus()}>
          首先为缺少值
        </button>
      </Menu>

      {/* ⋯ 列操作菜单（添加筛选器 / 升 / 降序） */}
      <Menu
        anchor={actionsRef}
        open={actionsOpen}
        onClose={onCloseMenus}
        className="col-actions-menu"
        sideOffset={2}
        onClick={stopClick}
      >
        <button className="cam-item" onClick={onOpenFilter}>
          <Filter size={12} /> 添加筛选器
        </button>
        <button
          className={`cam-item${sortActive && fieldSort?.dir === 'asc' ? ' cam-item--on' : ''}`}
          onClick={() => {
            onSortAsc()
            onCloseMenus()
          }}
        >
          <ArrowUp size={12} /> 按升序排序
        </button>
        <button
          className={`cam-item${sortActive && fieldSort?.dir === 'desc' ? ' cam-item--on' : ''}`}
          onClick={() => {
            onSortDesc()
            onCloseMenus()
          }}
        >
          <ArrowDown size={12} /> 按降序排序
        </button>
      </Menu>

      {/* 筛选菜单（搜索值 + Aa + 高级）。里面的操作符 `Select` 是它的 React 子孙，点那里不算点外面 */}
      <Menu
        anchor={filterActive ? filterIconRef : actionsRef}
        open={menuOpen}
        onClose={onCloseMenus}
        className="col-filter-menu"
        sideOffset={2}
        onClick={stopClick}
      >
        <FilterMenu
          filter={colFilter}
          dtype={field.dtype}
          filterIndex={filterIndex + 1}
          filterCount={filterCount}
          onValue={onFilterValue}
          onOp={onCondOp}
          onCase={onCondCase}
          onAddCondition={onAddCondition}
          onRemoveCondition={onRemoveCondition}
          onCondLogic={onCondLogic}
          onResetToBasic={onResetToBasic}
          onGroupLogic={onGroupLogic}
          onClear={onClearFilter}
        />
      </Menu>

      {/* 字段 Profile（Data Wrangler 风格） */}
      <div className={`col-profile${showProfile && fieldProfile ? '' : ' col-profile--hidden'}`}>
        {showProfile && fieldProfile && <ColumnProfile field={fieldProfile} rowCount={rowCount} />}
      </div>

      {/* 单元格：点击选中（高亮）、右键弹出复制菜单 */}
      <div className="col-cells">
        {rendered.map((cell, i) => (
          <div
            key={rowOffset + i}
            data-crow={i}
            className={`cell${cellAlignCls}${valignCellClass(field.display_valign)}${wrapCellClass(field)}${cellSelected(i) ? ' cell--selected' : rowSelected(i) ? ' cell--row-sel' : ''}${copiedCell === i ? ' cell--copied' : ''}`}
            onClick={() => onSelectCell(i)}
            onContextMenu={(e) => {
              e.preventDefault()
              // 右键直接选中（不做 toggle，避免取消已有选中样式）
              onSelectCellExact(i)
              setCtxMenu({ x: e.clientX, y: e.clientY, row: i })
            }}
          >
            {cell === null ? (
              <span className="cell--null">{nullDisplayText(field.null_display)}</span>
            ) : (
              cell
            )}
          </div>
        ))}
      </div>

      {/* 右键菜单：复制单元格 / 复制整行（从鼠标处展开；再右键别的格子 = 关掉这个、在那里重开） */}
      {ctxMenu && (
        <Menu
          point={ctxMenu}
          open
          onClose={() => setCtxMenu(null)}
          className="cell-ctx-menu"
          sideOffset={0}
          onClick={stopClick}
        >
          <span className="cell-ctx-menu__head">
            {field.name} · 行 {rowOffset + ctxMenu.row + 1}
          </span>
          <button
            className="cam-item"
            onClick={() => {
              copyText(cellValue(rows[ctxMenu.row]), '已复制单元格', ctxMenu.row)
              setCtxMenu(null)
            }}
          >
            复制单元格
          </button>
          <button
            className="cam-item"
            onClick={() => {
              const row = rows[ctxMenu.row]
              const line = Object.entries(row)
                .map(
                  ([k, val]) =>
                    `${k}: ${val === null || val === undefined ? nullDisplayText(field.null_display) : String(val)}`,
                )
                .join('\t')
              copyText(line, '已复制整行', ctxMenu.row)
              setCtxMenu(null)
            }}
          >
            复制整行
          </button>
        </Menu>
      )}
    </div>
  )
}

/** 列头筛选浮层（Data Wrangler）：筛选顺序 + 清除列所有筛选器 + 显示/隐藏高级(单条件)或Reset to basic(多条件)；
 *  多条件时每条(除首条)前置 和/或 组内连接词；默认操作符「包含」。 */
function FilterMenu({
  filter,
  dtype,
  filterIndex,
  filterCount,
  onValue,
  onOp,
  onCase,
  onAddCondition,
  onRemoveCondition,
  onCondLogic,
  onResetToBasic,
  onGroupLogic,
  onClear,
}: {
  filter: PreviewFilter | null
  dtype: string
  filterIndex: number
  filterCount: number
  onValue: (ci: number, v: string) => void
  onOp: (ci: number, op: FilterOp) => void
  onCase: (ci: number) => void
  onAddCondition: () => void
  onRemoveCondition: (ci: number) => void
  onCondLogic: (ci: number) => void
  onResetToBasic: () => void
  onGroupLogic: () => void
  onClear: () => void
}) {
  const [advanced, setAdvanced] = useState(false)
  const conds = filter?.conditions ?? []
  const multiCond = conds.length > 1
  /** 多条件时直接展开高级；单条件由 advanced 开关控制。 */
  const showAdv = advanced || multiCond
  const isNum = dtype === 'integer' || dtype === 'decimal' || dtype === 'float'
  // 组间连接词：不是第一个筛选器时，首条前显示 和/或。
  const showGroupLogic = filterIndex > 1
  // 按列类型显示操作符（数值列无文本操作符，文本列无数值比较）。
  // 清单与**顺序**都来自 `lib/filterOps.ts`——这一处与数据集详情页那个筛选面板原来各排一套。
  const opOptions = useMemo(
    () => wranglerOpsFor(isNum).map((o) => ({ value: o, label: wranglerOpLabel(o) })),
    [isNum],
  )
  // 默认 contains → 显示值输入框（"要不要值"这件事只有一份实现，见 lib/filterOps.ts）
  const needsInput = (op?: FilterOp) => needsValueForOp(op ?? 'contains')
  // 组内连接词槽：首条 → 组间；其后条 → 组内。
  const Connector = ({ ci, logic }: { ci: number; logic?: 'and' | 'or' }) => {
    if (ci === 0) {
      // 首个筛选器：无「和/或」，也不留占位（搜索值/操作符直接靠左）
      if (!showGroupLogic) return null
      const gOr = filter?.logic === 'or'
      return (
        <button
          className={`cfm-logic${gOr ? ' cfm-logic--or' : ''}`}
          title="点击切换 和/或"
          onClick={onGroupLogic}
        >
          {gOr ? '或' : '和'}
        </button>
      )
    }
    const or = logic === 'or'
    return (
      <button
        className={`cfm-logic${or ? ' cfm-logic--or' : ''}`}
        title="点击切换 和/或"
        onClick={() => onCondLogic(ci)}
      >
        {or ? '或' : '和'}
      </button>
    )
  }

  return (
    // 外壳（`.col-filter-menu`、role=menu、挡点击）在调用方的 `Menu` 上
    <>
      <div className="cfm-head">
        筛选顺序: {filterIndex}/{filterCount}
      </div>
      {filter && (
        <button className="cfm-row cfm-row--danger" onClick={onClear}>
          <Trash2 size={12} /> 清除列的所有筛选器
        </button>
      )}
      {multiCond ? (
        <button className="cfm-row" onClick={onResetToBasic}>
          <RotateCcw size={12} /> Reset to basic filter
        </button>
      ) : (
        <button
          className={`cfm-row${showAdv ? ' cfm-row--on' : ''}`}
          onClick={() => setAdvanced((a) => !a)}
        >
          <ListFilter size={12} /> {showAdv ? '隐藏高级筛选选项' : '显示高级筛选选项'}
        </button>
      )}

      {!showAdv ? (
        <div className="cfm-search">
          <Connector ci={0} logic={conds[0]?.logic} />
          <input
            className="cfm-input"
            placeholder="搜索值"
            value={conds[0]?.value ?? ''}
            autoFocus
            spellCheck={false}
            onChange={(e) => onValue(0, e.target.value)}
          />
          <button
            className={`cfm-aa${conds[0]?.case_sensitive ? ' cfm-aa--on' : ''}`}
            title="区分大小写"
            onClick={() => onCase(0)}
          >
            Aa
          </button>
        </div>
      ) : (
        <div className="cfm-adv">
          {(conds.length ? conds : [null]).map((c, ci) => (
            <div className="cfm-adv-row" key={ci}>
              <Connector ci={ci} logic={c?.logic} />
              <Select
                className="cfm-opsel"
                size="sm"
                value={c?.op ?? 'contains'}
                options={opOptions}
                onChange={(v) => onOp(ci, v as FilterOp)}
                ariaLabel="筛选操作符"
              />
              {needsInput(c?.op) && (
                <input
                  className="cfm-input"
                  placeholder="值"
                  value={c?.value ?? ''}
                  spellCheck={false}
                  onChange={(e) => onValue(ci, e.target.value)}
                />
              )}
              <button
                className={`cfm-aa${c?.case_sensitive ? ' cfm-aa--on' : ''}`}
                title="区分大小写"
                onClick={() => onCase(ci)}
              >
                Aa
              </button>
            </div>
          ))}
          <div className="cfm-adv-actions">
            <button className="cfm-add" onClick={onAddCondition}>
              <Plus size={12} /> 添加
            </button>
            <button className="cfm-del" onClick={() => onRemoveCondition(conds.length - 1)}>
              <Trash2 size={12} /> 删除
            </button>
          </div>
        </div>
      )}
    </>
  )
}

/**
 * 预览头部：标题 + 控件（Profile 开关 / 显示行数）。
 * 放在页面「数据预览」标题同一行右侧；AddDatasetModal 等场景单独使用。
 */
export function PreviewHeader({
  title = '数据预览',
  profile = null,
  profileOn = true,
  onProfileToggle,
  pageSize = 100,
  onPageSizeChange,
}: {
  title?: string
  profile?: VersionProfile | null
  profileOn?: boolean
  onProfileToggle?: (on: boolean) => void
  pageSize?: number
  onPageSizeChange?: (n: number) => void
}) {
  return (
    <>
      {/* 空标题就不渲染元素：留一个空 span 会让标题行的 space-between 多算一个子节点 */}
      {title !== '' && <span className="preview-header__title">{title}</span>}
      <div className="preview-header__controls">
        {profile != null && (
          <>
            {onProfileToggle && <PreviewProfileToggle on={profileOn} onToggle={onProfileToggle} />}
          </>
        )}
        {onPageSizeChange && (
          <span className="preview-ctl">
            <span className="preview-ctl__label">显示</span>
            <Select
              size="sm"
              value={String(pageSize)}
              options={PAGE_SIZE_CHOICES}
              onChange={(v) => onPageSizeChange(Number(v))}
              ariaLabel="每页行数"
            />
          </span>
        )}
      </div>
    </>
  )
}
