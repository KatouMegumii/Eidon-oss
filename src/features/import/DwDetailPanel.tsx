import { Fragment, useRef, useState } from 'react'
import {
  ChevronRight,
  ChevronDown,
  ChevronUp,
  ArrowUp,
  ArrowDown,
  Plus,
  Trash2,
  MoreHorizontal,
} from 'lucide-react'
import type { FieldProfile } from '../../lib/fileIngestApi'
import { attachDragGhost, type DragGhost } from '../../lib/dragGhost'
import { lockDrag, unlockDrag } from '../../lib/splitterDrag'
import type { PreviewFilter, PreviewSort, FilterOp } from '../../lib/fileIngestApi'
import { fmtNum } from '../../lib/displayFormat'
import { IconButton } from '../../components/controls/IconButton'
import { Select } from '../../components/controls/Select'
import { Menu } from '../../components/controls/Menu'
import { CollapsibleSection } from '../../components/controls/CollapsibleSection'
import { Splitter } from '../../components/controls/Splitter'
import { needsValueForOp, wranglerOpLabel, wranglerOpsFor } from '../../lib/filterOps'

/** 右侧 Data Wrangler 风格 Detail 面板：3 个可折叠 + 可调高 + 独立滚动的块。
 *  数据摘要(含统计信息子区) / 筛选器 / 排序；块间横向分割线可拖拽调整高度。 */

// `needsValue` / 操作符中文名 / 操作符清单与顺序都收到 `lib/filterOps.ts`
// （原来 DwDetailPanel 与 DataVersionPreview 各写一遍，连顺序都不一样）：
// 这里只留 import，不再自己判断"要不要值"、也不再自己排一遍顺序。

export function DwDetailPanel({
  field,
  rowCount,
  sorts,
  filters,
  keepMatching,
  fieldNames,
  onSortsChange,
  onFiltersChange,
  onKeepMatchingChange,
  fieldDtypes,
  dwVisible,
}: {
  field: FieldProfile | null
  rowCount: number
  sorts: PreviewSort[]
  filters: PreviewFilter[]
  keepMatching: boolean
  /** 可选列（排序/筛选的列下拉）。 */
  fieldNames: string[]
  /** 列名 → dtype（按列类型过滤筛选操作符）。 */
  fieldDtypes: Record<string, string>
  onSortsChange: (s: PreviewSort[]) => void
  onFiltersChange: (f: PreviewFilter[]) => void
  onKeepMatchingChange: (b: boolean) => void
  /** 数据洞察标题行 ⋯ 菜单：选择展示哪些块（数据摘要/筛选器/排序）。 */
  dwVisible: { summary: boolean; filters: boolean; sorts: boolean }
}) {
  const isNum = (dtype?: string) => dtype === 'integer' || dtype === 'decimal' || dtype === 'float'
  const dtype = field?.dtype
  const numeric = isNum(dtype)
  const DTYPE: Record<string, string> = {
    float: 'float64',
    string: 'str',
    integer: 'integer',
    decimal: 'decimal',
    boolean: 'boolean',
    json: 'json',
    date: 'date',
    time: 'time',
    timestamp: 'timestamp',
    unknown: 'unknown',
  }

  const summaryRows: [string, string][] = [
    ['数据类型', DTYPE[dtype ?? ''] ?? dtype ?? '—'],
    ['行', rowCount.toLocaleString()],
    ['非重复值', field ? field.unique_count.toLocaleString() : '—'],
    ['缺少值', field ? field.null_count.toLocaleString() : '—'],
  ]
  const statRows: [string, string][] = numeric
    ? field
      ? ([
          ['平均值', fmt3(field.mean)],
          ['标准偏差', fmt3(field.stddev)],
          ['最小值', fmtRange3(field.min)],
          ['P25', fmt3(field.q1)],
          ['中位数', fmt3(field.median)],
          ['P75', fmt3(field.q3)],
          ['最大值', fmtRange3(field.max)],
          ['总和', fmt3(field.sum)],
        ].filter(([, v]) => v !== '—') as [string, string][])
      : []
    : field && field.top_values.length > 0
      ? [
          ['最常见值', field.top_values[0].value],
          ['频率', field.top_values[0].count.toLocaleString()],
        ]
      : []

  /**
   * 按列类型返回可用操作符（避免文本列选「大于」等 → 后端 CAST 空串报错）。
   *
   * 清单与**顺序**都在 `lib/filterOps.ts`：这一处与导入预览的筛选浮层原来是两份、
   * 两个顺序（这里是「等于」在前，那边是「包含」在前）。
   */
  const opListFor = (column: string): readonly FilterOp[] =>
    wranglerOpsFor(isNum(fieldDtypes[column]))
  /** 默认操作符（未选列时按文本 contains；选中列按类型）。 */
  const defaultOpFor = (column: string): FilterOp =>
    isNum(column && fieldDtypes[column]) ? 'equals' : 'contains'

  const opLabel = (o: FilterOp) => wranglerOpLabel(o)
  /** 操作符下拉的选项（数值/文本各一套，顺序来自共享清单）。 */
  const opOptions = (column: string) =>
    opListFor(column).map((o) => ({ value: o, label: opLabel(o) }))

  // ── 排序 ──────────────────────────────────────────────────────────────
  const setSort = (i: number, patch: Partial<PreviewSort>) => {
    onSortsChange(sorts.map((s, idx) => (idx === i ? { ...s, ...patch } : s)))
  }
  const addSort = () => onSortsChange([...sorts, { column: '', dir: 'asc', nulls_first: false }])
  const delSort = (i: number) => onSortsChange(sortsRef.current.filter((_, idx) => idx !== i))
  const moveSort = (from: number, to: number) => onSortsChange(move(sortsRef.current, from, to))
  const toggleNullsFirst = () => {
    const next = !(sorts.length > 0 && sorts.every((s) => s.nulls_first))
    onSortsChange(sorts.map((s) => ({ ...s, nulls_first: next })))
  }
  // 行/组旁 ⋯ 菜单（hover 显示；点击开合：删除 / 上移 / 下移）。锚定那枚 ⋯，右缘对齐、往下开
  const [menu, setMenu] = useState<{
    kind: 'sort' | 'fgroup'
    i: number
    el: HTMLElement
  } | null>(null)
  const openMenu = (kind: 'sort' | 'fgroup', e: React.MouseEvent, i: number) => {
    e.stopPropagation()
    const el = e.currentTarget as HTMLElement
    setMenu((prev) => (prev?.el === el ? null : { kind, i, el }))
  }
  const closeMenu = () => setMenu(null)
  const delSortMenu = (i: number) => {
    delSort(i)
    closeMenu()
  }
  const moveSortUp = (i: number) => {
    moveSort(i, i - 1)
    closeMenu()
  }
  const moveSortDown = (i: number) => {
    moveSort(i, i + 1)
    closeMenu()
  }
  const delFGroupMenu = (gi: number) => {
    delGroup(gi)
    closeMenu()
  }
  const moveFGroupUp = (gi: number) => {
    moveGroup(gi, gi - 1)
    closeMenu()
  }
  const moveFGroupDown = (gi: number) => {
    moveGroup(gi, gi + 1)
    closeMenu()
  }

  // 筛选器/排序「收起头」右侧 ⋯ 菜单（清除所有筛选器/排序；同上，右缘对齐、往下开）
  const [blkMenu, setBlkMenu] = useState<{
    kind: 'filters' | 'sorts'
    el: HTMLElement
  } | null>(null)
  const openBlkMenu = (kind: 'filters' | 'sorts', e: React.MouseEvent) => {
    e.stopPropagation()
    const el = e.currentTarget as HTMLElement
    setBlkMenu((prev) => (prev?.el === el ? null : { kind, el }))
  }
  const closeBlkMenu = () => setBlkMenu(null)
  const clearGroup = (kind: 'filters' | 'sorts') => {
    if (kind === 'filters') onFiltersChange([])
    else onSortsChange([])
    closeBlkMenu()
  }

  // ── 筛选器（组 → 条件）────────────────────────────────────────────────
  const setGroupColumn = (gi: number, column: string) => {
    onFiltersChange(
      filters.map((g, i) => {
        if (i !== gi) return g
        const dflt = defaultOpFor(column)
        const conditions = g.conditions.map((c) =>
          c.op && opListFor(column).includes(c.op) ? c : { ...c, op: dflt, value: c.value ?? '' },
        )
        return { ...g, column, conditions }
      }),
    )
  }
  const toggleGroupLogic = (gi: number) => {
    onFiltersChange(
      filters.map((g, i) => (i !== gi ? g : { ...g, logic: g.logic === 'or' ? 'and' : 'or' })),
    )
  }
  const setCondOp = (gi: number, ci: number, op: FilterOp) => {
    onFiltersChange(
      filters.map((g, i) =>
        i !== gi
          ? g
          : { ...g, conditions: g.conditions.map((c, j) => (j !== ci ? c : { ...c, op })) },
      ),
    )
  }
  const setCondValue = (gi: number, ci: number, value: string) => {
    onFiltersChange(
      filters.map((g, i) =>
        i !== gi
          ? g
          : { ...g, conditions: g.conditions.map((c, j) => (j !== ci ? c : { ...c, value })) },
      ),
    )
  }
  const toggleCondLogic = (gi: number, ci: number) => {
    onFiltersChange(
      filters.map((g, i) =>
        i !== gi
          ? g
          : {
              ...g,
              conditions: g.conditions.map((c, j) =>
                j !== ci ? c : { ...c, logic: c.logic === 'or' ? 'and' : 'or' },
              ),
            },
      ),
    )
  }
  /** 切换某条件是否区分大小写（实际接入后端：ILIKE/LIKE）。 */
  const toggleCondCase = (gi: number, ci: number) => {
    onFiltersChange(
      filters.map((g, i) =>
        i !== gi
          ? g
          : {
              ...g,
              conditions: g.conditions.map((c, j) =>
                j !== ci ? c : { ...c, case_sensitive: !c.case_sensitive },
              ),
            },
      ),
    )
  }
  const addCond = (gi: number) => {
    const col = filters[gi].column
    onFiltersChange(
      filters.map((g, i) =>
        i !== gi
          ? g
          : {
              ...g,
              conditions: [...g.conditions, { op: defaultOpFor(col), value: '', logic: 'and' }],
            },
      ),
    )
  }
  const delCond = (gi: number, ci: number) => {
    onFiltersChange(
      filters.map((g, i) =>
        i !== gi ? g : { ...g, conditions: g.conditions.filter((_, j) => j !== ci) },
      ),
    )
  }
  const addGroup = () => {
    onFiltersChange([
      ...filters,
      { column: '', logic: 'and', conditions: [{ op: 'contains', value: '', logic: undefined }] },
    ])
  }
  const delGroup = (gi: number) => onFiltersChange(filtersRef.current.filter((_, i) => i !== gi))
  const moveGroup = (from: number, to: number) =>
    onFiltersChange(move(filtersRef.current, from, to))

  const totalConds = filters.reduce((n, g) => n + (g.conditions?.length ?? 0), 0)

  // ── 三块高度（flex-grow 权重）+ 横向分割线拖拽调整 ─────────────────────
  const panelRef = useRef<HTMLDivElement>(null)
  const [weights, setWeights] = useState<[number, number, number]>([1, 1, 1])
  const [vsDrag, setVsDrag] = useState(false) // 拖动分割线时关闭 flex 过渡（否则拖感滞后）
  const MIN_W = 0.4
  // 每块折叠状态（块头 chevron 收起/展开）；折叠后把权重转给相邻吸收块（优先下方，否则上方）
  const [openBlk, setOpenBlk] = useState<[boolean, boolean, boolean]>([true, true, true])
  // 「统计信息」子区（数据摘要内）可折叠；标题黑色
  const [statsOpen, setStatsOpen] = useState(true)
  const toggleBlock = (i: number) =>
    setOpenBlk((o) => o.map((v, j) => (j === i ? !v : v)) as [boolean, boolean, boolean])
  const blockKeys = ['summary', 'filters', 'sorts'] as const
  /** 有效权重：折叠块权重 → 0，并转给「相邻可见且展开的块」（优先下方，其次上方），
      使收起时下方块向上/上方向下动态填满，而更上方的块几乎不动。
      顶部块折叠保持原行为：直接放弃权重，让下方各块自然向上填满。 */
  const effWeight = [...weights] as [number, number, number]
  {
    const visibleIdxs = [0, 1, 2].filter((i) => dwVisible[blockKeys[i]])
    const topVisible = visibleIdxs.length ? visibleIdxs[0] : -1
    const visibleOpen = [0, 1, 2].filter((i) => dwVisible[blockKeys[i]] && openBlk[i])
    for (let i = 0; i < 3; i++) {
      if (openBlk[i] || !dwVisible[blockKeys[i]]) continue
      if (i === topVisible) {
        effWeight[i] = 0
        continue
      } // 顶部块：下方自然填满
      const below = visibleOpen.filter((idx) => idx > i)
      const above = visibleOpen.filter((idx) => idx < i)
      const ab = below.length ? below[0] : above.length ? above[above.length - 1] : -1
      if (ab >= 0) effWeight[ab] += effWeight[i]
      effWeight[i] = 0
    }
  }
  /** 拖动「上块 up」与「下块 down」之间的分割线：调整这两块的权重（up/down 为权重下标）。 */
  /** 块间再分配：单位是**权重**（原语给的是像素位移，按 `dx/ph*tot` 换算）；`coalesce` 一帧一次。 */
  const dragRef = useRef({ tot: 0, ph: 600, up: 0, down: 0, start: [1, 1, 1] as number[] })
  const redistribute = (next: number) => {
    const { tot, ph, up, down, start } = dragRef.current
    if (tot <= 0 || ph <= 0) return
    const wDelta = ((next - start[up]) / ph) * tot
    const upper = Math.max(MIN_W, start[up] + wDelta)
    const applied = upper - start[up]
    setWeights((prev) => {
      const out: [number, number, number] = [...prev]
      out[up] = upper
      out[down] = Math.max(MIN_W, start[down] - applied)
      return out
    })
  }

  // ── 行/组内拖拽排序（pointer 事件，drop 时换位；源行高亮 + 插入线） ────
  const sortRowEls = useRef<(HTMLDivElement | null)[]>([])
  const groupEls = useRef<(HTMLDivElement | null)[]>([])
  const sortsRef = useRef(sorts)
  sortsRef.current = sorts
  const filtersRef = useRef(filters)
  filtersRef.current = filters
  const [drag, setDrag] = useState<{
    from: number
    over: number
    lineY: number
    left: number
    width: number
  } | null>(null)
  const dragFromRef = useRef(-1)
  const dragOverRef = useRef(-1)
  // 拖动虚影：与侧栏 / 画布图层树同一套（`lib/dragGhost`），不再自己克隆 + 自己挂层
  const ghostRef = useRef<DragGhost | null>(null)
  const startRowDrag =
    (
      moveFn: (i: number, j: number) => void,
      i: number,
      els: React.MutableRefObject<(HTMLDivElement | null)[]>,
    ) =>
    (e: React.PointerEvent) => {
      if (e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      const el = els.current[i]
      if (!el) return
      const body = el.closest('.dw-blk-body')?.getBoundingClientRect()
      ghostRef.current = attachDragGhost(el, e.clientX, e.clientY)
      dragFromRef.current = i
      dragOverRef.current = i
      setDrag({
        from: i,
        over: i,
        lineY: e.clientY,
        left: body?.left ?? 0,
        width: body?.width ?? 0,
      })
      lockDrag('layer')
      const onMove = (ev: PointerEvent) => {
        const rows = els.current
        const last = rows[rows.length - 1]
        let target = rows.length - 1
        let lineY = last ? last.getBoundingClientRect().bottom : ev.clientY
        for (let j = 0; j < rows.length; j++) {
          const r = rows[j]
          if (!r) continue
          const b = r.getBoundingClientRect()
          if (ev.clientY < b.top + b.height / 2) {
            target = j
            lineY = b.top
            break
          }
        }
        dragOverRef.current = target
        setDrag((prev) => (prev ? { ...prev, over: target, lineY } : prev))
        ghostRef.current?.move(ev.clientX, ev.clientY)
      }
      const onUp = () => {
        if (dragOverRef.current !== dragFromRef.current) {
          moveFn(dragFromRef.current, dragOverRef.current)
        }
        dragFromRef.current = -1
        dragOverRef.current = -1
        setDrag(null)
        ghostRef.current?.remove()
        ghostRef.current = null
        unlockDrag()
        document.removeEventListener('pointermove', onMove)
        document.removeEventListener('pointerup', onUp)
      }
      document.addEventListener('pointermove', onMove)
      document.addEventListener('pointerup', onUp)
    }

  // 按可见性组装三个块；相邻两个可见块之间自动插入分割线（中间块隐藏时分割线仍生效）
  const visibleBlocks: { key: string; idx: number; node: React.ReactNode }[] = []
  if (dwVisible.summary)
    visibleBlocks.push({
      key: 'summary',
      idx: 0,
      node: (
        <DwBlock
          title="数据摘要"
          badge={field?.name}
          weight={effWeight[0]}
          open={openBlk[0]}
          onToggle={() => toggleBlock(0)}
        >
          {summaryRows.map(([l, v]) => (
            <div key={l} className="dw-row">
              <span className="dw-lbl">{l}</span>
              <span className="dw-val">{v}</span>
            </div>
          ))}
          <button type="button" className="dw-subtitle" onClick={() => setStatsOpen((o) => !o)}>
            {statsOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />} 统计信息
          </button>
          {statsOpen &&
            (statRows.length ? (
              statRows.map(([l, v]) => (
                <div key={l} className="dw-row">
                  <span className="dw-lbl">{l}</span>
                  <span className="dw-val">{v}</span>
                </div>
              ))
            ) : (
              <div className="dw-empty">—</div>
            ))}
        </DwBlock>
      ),
    })
  if (dwVisible.filters)
    visibleBlocks.push({
      key: 'filters',
      idx: 1,
      node: (
        <DwBlock
          title="筛选器"
          count={filters.length}
          weight={effWeight[1]}
          open={openBlk[1]}
          onToggle={() => toggleBlock(1)}
          headMenu={(e) => openBlkMenu('filters', e)}
        >
          <div className="dw-desc">根据一个或多个条件筛选行。</div>
          <label className="dw-chk">
            <input
              type="checkbox"
              checked={keepMatching}
              onChange={(e) => onKeepMatchingChange(e.target.checked)}
            />
            保留匹配的行
          </label>
          <div className="dw-summary">
            {filters.length} 个筛选器，具有 {totalConds} 个条件
          </div>
          {filters.length === 0 ? (
            <div className="dw-empty">无筛选器</div>
          ) : (
            filters.map((g, gi) => (
              <div
                key={gi}
                className={`dw-fgroup${drag?.from === gi ? ' dw-dragging' : ''}`}
                ref={(el) => {
                  groupEls.current[gi] = el
                }}
              >
                <div className="dw-fgroup-head">
                  <span
                    className="dw-grip"
                    title="拖动调整筛选器顺序"
                    onPointerDown={startRowDrag((a, b) => moveGroup(a, b), gi, groupEls)}
                  >
                    ⠿
                  </span>
                  {gi > 0 && (
                    <button
                      className={`dw-logic-toggle${g.logic === 'or' ? ' dw-logic-toggle--or' : ''}`}
                      title="点击切换 和/或"
                      onClick={() => toggleGroupLogic(gi)}
                    >
                      {g.logic === 'or' ? '或' : '和'}
                    </button>
                  )}
                  <Select
                    className="dw-input dw-fselect"
                    size="sm"
                    value={g.column}
                    placeholder="选择列"
                    options={fieldNames.map((n) => ({ value: n, label: n }))}
                    onChange={(v) => setGroupColumn(gi, v)}
                    ariaLabel="筛选列"
                  />
                  <IconButton
                    size="md"
                    variant="quiet"
                    label="更多选项"
                    title="更多选项..."
                    className={`dw-hoverbtn${menu?.kind === 'fgroup' && menu.i === gi ? ' dw-open' : ''}`}
                    onClick={(e) => openMenu('fgroup', e, gi)}
                  >
                    <MoreHorizontal size={12} />
                  </IconButton>
                </div>
                {g.conditions.map((c, ci) => (
                  <div key={ci} className="dw-cond">
                    <span className="dw-cond-gutter" />
                    <div className="dw-cond-main">
                      {ci > 0 && (
                        <button
                          className={`dw-logic-toggle${c.logic === 'or' ? ' dw-logic-toggle--or' : ''}`}
                          title="点击切换 和/或"
                          onClick={() => toggleCondLogic(gi, ci)}
                        >
                          {c.logic === 'or' ? '或' : '和'}
                        </button>
                      )}
                      <Select
                        className={`dw-input dw-op${needsValueForOp(c.op) ? '' : ' dw-op--fill'}`}
                        size="sm"
                        value={c.op ?? defaultOpFor(g.column)}
                        options={opOptions(g.column)}
                        onChange={(v) => setCondOp(gi, ci, v as FilterOp)}
                        ariaLabel="筛选操作符"
                      />
                      {needsValueForOp(c.op) && (
                        <input
                          className="dw-input dw-val"
                          placeholder="值"
                          value={c.value ?? ''}
                          onChange={(e) => setCondValue(gi, ci, e.target.value)}
                        />
                      )}
                    </div>
                    <div className="dw-cond-right">
                      <IconButton
                        size="md"
                        variant="quiet"
                        label="区分大小写"
                        className={`dw-aa${c.case_sensitive ? ' dw-aa--on' : ''}`}
                        onClick={() => toggleCondCase(gi, ci)}
                      >
                        Aa
                      </IconButton>
                      {ci > 0 ? (
                        <IconButton
                          size="md"
                          variant="quiet"
                          label="删除条件"
                          className="dw-hoverbtn"
                          onClick={() => delCond(gi, ci)}
                        >
                          <Trash2 size={12} />
                        </IconButton>
                      ) : (
                        <span className="dw-del-slot" aria-hidden />
                      )}
                    </div>
                  </div>
                ))}
                <button className="dw-add dw-add--indent" onClick={() => addCond(gi)}>
                  <Plus size={12} /> 添加条件
                </button>
              </div>
            ))
          )}
          <button className="dw-add" onClick={addGroup}>
            <Plus size={12} /> 添加筛选器
          </button>
        </DwBlock>
      ),
    })
  if (dwVisible.sorts)
    visibleBlocks.push({
      key: 'sorts',
      idx: 2,
      node: (
        <DwBlock
          title="排序"
          count={sorts.length}
          weight={effWeight[2]}
          open={openBlk[2]}
          onToggle={() => toggleBlock(2)}
          headMenu={(e) => openBlkMenu('sorts', e)}
        >
          <div className="dw-sort-heading">对值进行排序</div>
          <div className="dw-desc">根据一列或多列对数据进行排序。</div>
          <label className="dw-chk">
            <input
              type="checkbox"
              checked={sorts.length > 0 && sorts.every((s) => s.nulls_first)}
              onChange={toggleNullsFirst}
            />
            首先为缺少值
          </label>
          <div className="dw-summary">{sorts.length} 个排序</div>
          {sorts.map((s, i) => (
            <div
              key={i}
              className={`dw-cond${drag?.from === i ? ' dw-dragging' : ''}`}
              ref={(el) => {
                sortRowEls.current[i] = el
              }}
            >
              <span
                className="dw-grip"
                title="拖动调整排序顺序"
                onPointerDown={startRowDrag((a, b) => moveSort(a, b), i, sortRowEls)}
              >
                ⠿
              </span>
              <Select
                className="dw-input"
                size="sm"
                value={s.column}
                placeholder="选择列"
                options={fieldNames.map((n) => ({ value: n, label: n }))}
                onChange={(v) => setSort(i, { column: v })}
                ariaLabel={`排序字段 ${i + 1}`}
              />
              <IconButton
                size="md"
                variant="quiet"
                label="方向"
                onClick={() => setSort(i, { dir: s.dir === 'asc' ? 'desc' : 'asc' })}
              >
                {s.dir === 'desc' ? <ArrowDown size={12} /> : <ArrowUp size={12} />}
              </IconButton>
              <IconButton
                size="md"
                variant="quiet"
                label="更多选项"
                title="更多选项..."
                className={`dw-hoverbtn${menu?.kind === 'sort' && menu.i === i ? ' dw-open' : ''}`}
                onClick={(e) => openMenu('sort', e, i)}
              >
                <MoreHorizontal size={12} />
              </IconButton>
            </div>
          ))}
          <button className="dw-add" onClick={addSort}>
            <Plus size={12} /> 添加排序
          </button>
        </DwBlock>
      ),
    })

  return (
    <div className={`dw-panel${vsDrag ? ' dw-vdrag' : ''}`} ref={panelRef}>
      {visibleBlocks.map((b, i) => (
        <Fragment key={b.key}>
          {b.node}
          {i < visibleBlocks.length - 1 && (
            <Splitter
              axis="row"
              invert
              coalesce
              value={weights[b.idx]}
              onChange={redistribute}
              onDraggingChange={(on) => {
                setVsDrag(on)
                if (!on) return
                const down = visibleBlocks[i + 1].idx
                dragRef.current = {
                  tot: weights[b.idx] + weights[down],
                  ph: panelRef.current?.clientHeight ?? 600,
                  up: b.idx,
                  down,
                  start: [...weights],
                }
              }}
              min={MIN_W}
              homeValue={weights[b.idx]}
              step={24}
              label="调整块高度"
              title="拖动调整上下块高度（也可用 ↑ ↓）"
            />
          )}
        </Fragment>
      ))}

      {/* 行/组 ⋯ 菜单（排序 / 筛选器组共用；删除 / 上移 / 下移） */}
      {menu && (
        <Menu
          anchor={menu.el}
          open
          onClose={closeMenu}
          className="dw-sort-menu"
          align="end"
          sideOffset={2}
        >
          {menu.kind === 'sort' ? (
            <>
              <button className="dw-mitem" onClick={() => delSortMenu(menu.i)}>
                <Trash2 size={12} /> 删除
              </button>
              <button
                className="dw-mitem"
                disabled={menu.i === 0}
                onClick={() => moveSortUp(menu.i)}
              >
                <ChevronUp size={12} /> 按顺序向上移动
              </button>
              <button
                className="dw-mitem"
                disabled={menu.i >= sorts.length - 1}
                onClick={() => moveSortDown(menu.i)}
              >
                <ChevronDown size={12} /> 按顺序向下移动
              </button>
            </>
          ) : (
            <>
              <button className="dw-mitem" onClick={() => delFGroupMenu(menu.i)}>
                <Trash2 size={12} /> 删除筛选组
              </button>
              <button
                className="dw-mitem"
                disabled={menu.i === 0}
                onClick={() => moveFGroupUp(menu.i)}
              >
                <ChevronUp size={12} /> 按顺序向上移动
              </button>
              <button
                className="dw-mitem"
                disabled={menu.i >= filters.length - 1}
                onClick={() => moveFGroupDown(menu.i)}
              >
                <ChevronDown size={12} /> 按顺序向下移动
              </button>
            </>
          )}
        </Menu>
      )}

      {/* 筛选器/排序「收起头」⋯ 菜单（清除所有筛选器/排序） */}
      {blkMenu && (
        <Menu
          anchor={blkMenu.el}
          open
          onClose={closeBlkMenu}
          className="dw-sort-menu"
          align="end"
          sideOffset={2}
        >
          <button className="dw-mitem" onClick={() => clearGroup(blkMenu.kind)}>
            <Trash2 size={12} /> {blkMenu.kind === 'filters' ? '清除所有筛选器' : '清除所有排序'}
          </button>
        </Menu>
      )}

      {/* 拖拽插入线：明确落点（源行高亮 + 目标线） */}
      {drag && drag.over !== drag.from && (
        <div
          className="dw-drop-line"
          style={{ left: drag.left, top: drag.lineY, width: drag.width }}
        />
      )}

      {/* 拖动虚影层（跟随鼠标的被拖行/组浮影） */}
    </div>
  )
}

/** 一个可折叠、可调高、内部滚动块（flex-grow=weight 控制高度；折叠时收缩为标题行）。
    受控折叠：open/onToggle 由父层管理（便于折叠时把权重转给相邻块）。
    headMenu：可选，在收起头右侧渲染 ⋯ 按钮（点击触发弹窗）。
    **开合本身走共用原语 `CollapsibleSection`**（与画布右栏 inspector 同一份实现）。 */
function DwBlock({
  title,
  badge,
  count,
  weight,
  open,
  onToggle,
  headMenu,
  children,
}: {
  title: string
  badge?: string
  count?: number
  weight: number
  open: boolean
  onToggle: () => void
  headMenu?: (e: React.MouseEvent) => void
  children: React.ReactNode
}) {
  const style = open
    ? { flexGrow: weight, flexBasis: 0 }
    : { flexGrow: 0, flexBasis: 32, flexShrink: 0 }
  return (
    <CollapsibleSection
      className={`dw-blk ${open ? 'open' : 'collapsed'}`}
      style={style}
      headClassName="dw-blk-head"
      bodyClassName="dw-blk-body"
      open={open}
      onToggle={onToggle}
      title={
        <>
          <span className="dw-blk-title">
            {title}
            {typeof count === 'number' ? `(${count})` : ''}
          </span>
          {badge && <span className="dw-blk-badge">{badge}</span>}
        </>
      }
      right={
        headMenu && (
          <IconButton
            size="md"
            variant="quiet"
            label="更多选项"
            title="更多选项..."
            className="dw-headmenu"
            onClick={(e) => {
              e.stopPropagation()
              headMenu(e)
            }}
          >
            <MoreHorizontal size={13} />
          </IconButton>
        )
      }
    >
      {children}
    </CollapsibleSection>
  )
}

/** 通用数组换位（拖拽用）。 */
function move<T>(arr: T[], from: number, to: number): T[] {
  if (from === to || to < 0 || to >= arr.length) return arr
  const next = [...arr]
  const [m] = next.splice(from, 1)
  next.splice(to, 0, m)
  return next
}

function fmt3(v: number | null | undefined): string {
  return v == null ? '—' : fmtNum(v)
}
function fmtRange3(v: string | null | undefined): string {
  if (v == null) return '—'
  const n = Number(v)
  return Number.isFinite(n) ? fmt3(n) : v
}
