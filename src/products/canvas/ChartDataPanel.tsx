import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Select } from '../../components/controls/Select'
import { datasetApi } from '../../lib/datasetApi'
import { queryKeys } from '../../lib/queryKeys'
import type { AnalysisProps, ChartCalcField, ChartYChannel } from '../../lib/pageLayoutApi'
import { specCols, specRows, specValues } from '../../lib/chartSpec'
import { useSourceColumns } from '../../hooks/useSourceColumns'
import {
  ChartFieldGroup,
  type FieldChannel,
  type FieldItem,
  type PickableField,
} from './ChartFieldGroup'
import { ChartCalcFieldDialog } from './ChartCalcFieldDialog'
import { useChartChipDrag, type ChipChannel } from './useChartChipDrag'
import { ChartFilterGroup } from './ChartFilterGroup'
import { ChartTopNPanel } from './ChartTopNPanel'
import { DbIcon } from './dbIcons'
import { defaultAggOf } from './chartFieldOptions'

/**
 * 图表组件的「数据」页签（2026-11-18；2026-11-19 改成分组卡；2026-11-20 通道改成数组）。
 *
 * 右栏固定三块：**数据源 / 字段配置（行·列·值·筛选）/ Top N**。
 * 这一版起，行 / 列 / 值都能放**多个**字段：
 * - 行 = 分组维度（分类轴，嵌套顺序就是拼接顺序）；
 * - 列 = 系列维度（多列 + 多指标时图例是 `列 · 指标`）；
 * - 值 = 指标（每个带自己的聚合）。
 * 拖动排序与「行 ⇄ 列」互拖都在这一层收口：分组卡只上报"拖的是谁 / 落到第几位"。
 *
 * 老页面存的还是单通道（`x` / `y` / `split`）：读的时候经 `chartSpec` 折成数组，
 * 一旦在这里改过通道，就**只写数组并把旧键清空**，避免下次读又退回旧值。
 */
export function ChartDataPanel({
  spec,
  onPatch,
}: {
  spec: AnalysisProps
  onPatch: (patch: Partial<AnalysisProps>, commit?: boolean) => void
}) {
  const datasets = useQuery({
    queryKey: queryKeys.workspaceDatasets(false),
    queryFn: () => datasetApi.listAll(false),
  })

  const dataset = useMemo(
    () => (datasets.data ?? []).find((d) => d.id === spec.dataset_id) ?? null,
    [datasets.data, spec.dataset_id],
  )
  // 「跟随最新版本」：`version_id` 为空时就地解析最新版本（数据集有了新版本，字段列表跟着换）。
  const versionId = spec.version_id ?? dataset?.latest_version_id ?? null
  const columns = useSourceColumns(versionId ? [versionId] : [])

  const fields: PickableField[] = useMemo(() => {
    if (!versionId) return []
    const names = columns.columns[versionId] ?? []
    const dtypes = columns.dtypes[versionId] ?? {}
    const roles = columns.roles[versionId] ?? {}
    return names.map((name) => ({
      name,
      dtype: dtypes[name] ?? '',
      role: roles[name] ?? 'dimension',
    }))
  }, [columns, versionId])

  /**
   * 「自定义维度 / 指标」的计算字段（2026-11-20）：在图表的 spec 里，不在数据集里。
   * 它就是一列（后端派生出来的），所以两种通道都出现在候选里，类型标画 `ƒ`。
   */
  const calc = useMemo(() => spec.calc ?? [], [spec.calc])
  const calcFields: PickableField[] = useMemo(
    () => calc.map((c) => ({ name: c.name, dtype: 'decimal', role: 'measure', custom: true })),
    [calc],
  )
  const allFields: PickableField[] = useMemo(() => [...fields, ...calcFields], [fields, calcFields])

  const rows = useMemo(() => specRows(spec), [spec])
  const cols = useMemo(() => specCols(spec), [spec])
  const values = useMemo(() => specValues(spec), [spec])

  const datasetOptions = (datasets.data ?? [])
    .filter((d) => d.latest_version_id)
    .map((d) => ({ value: d.id, label: `${d.name} · v${d.latest_version_num ?? '?'}` }))

  /** 通道一次写全：数组写实、旧键清空（老页面折进来的值不会在下次读时"复活"）。 */
  const setChannels = (next: { rows?: string[]; cols?: string[]; values?: ChartYChannel[] }) =>
    onPatch(
      {
        rows: next.rows ?? rows,
        cols: next.cols ?? cols,
        values: next.values ?? values,
        x: null,
        y: null,
        split: null,
      },
      true,
    )

  const dimsOf = (channel: FieldChannel): string[] =>
    channel === 'rows' ? rows : channel === 'cols' ? cols : []

  /**
   * 拖动（2026-11-20 改成指针手势）：Tauri 窗口默认开着「拖文件进窗口」，HTML5 拖放会被截走，
   * 所以芯片拖动必须走指针事件 —— 手势在 `useChartChipDrag`，这里只接落点。
   */
  const { drag, hint, onGripPointerDown } = useChartChipDrag({
    onDrop: (channel, index) => dropAt(channel, index),
  })
  /**
   * 刚加进去的那一枚：加完把它滚进视野（用户 2026-11-20："新加字段会让整个侧边栏
   * 不完整显示" —— 字段一多，内容区就比面板高，新加的那枚与下面的 Top N 都在折叠线以下，
   * 看着就像侧栏被截断了）。内容区本来就能滚，这里只补"加完自己滚过去"。
   */
  const paneRef = useRef<HTMLDivElement>(null)
  const lastAdded = useRef<string>('')
  const [addedTick, setAddedTick] = useState(0)
  useEffect(() => {
    if (!addedTick) return
    const chip = paneRef.current?.querySelector<HTMLElement>(
      `[data-added='${CSS.escape(lastAdded.current)}']`,
    )
    chip?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [addedTick])

  /** 正在编辑的那一条计算字段（`null` = 弹窗关着；`name: null` = 新建）。 */
  const [calcEdit, setCalcEdit] = useState<{ name: string | null; channel: FieldChannel } | null>(
    null,
  )

  /**
   * 把某个名字在通道 / Top N 里的引用换掉（改名 / 删除时用）：返回**一份 patch**，
   * 由调用方和别的改动并成一次 `onPatch` —— 同一 tick 里连发两次 patch 的话，
   * 第二次会拿着上一帧的 spec 覆盖第一次（`onNodeProps` 是按当前 layout 合并的）。
   */
  const refsPatch = (from: string, to: string | null): Partial<AnalysisProps> => {
    const put = (list: string[]) => list.flatMap((n) => (n === from ? (to ? [to] : []) : [n]))
    const putValues = (list: ChartYChannel[]) =>
      list.flatMap((v) => (v.field === from ? (to ? [{ ...v, field: to }] : []) : [v]))
    const topnBy =
      spec.topn_by?.field === from ? (to ? { ...spec.topn_by, field: to } : null) : spec.topn_by
    return {
      rows: put(rows),
      cols: put(cols),
      values: putValues(values),
      topn_by: topnBy,
      topn_group: spec.topn_group === from ? to : spec.topn_group,
      x: null,
      y: null,
      split: null,
    }
  }

  const saveCalc = (next: ChartCalcField) => {
    const original = calcEdit?.name ?? null
    const exists = original ? calc.findIndex((c) => c.name === original) : -1
    const list = exists >= 0 ? calc.map((c, i) => (i === exists ? next : c)) : [...calc, next]
    // 一次写完：计算字段的定义 + 通道里的引用（两件事必须同一次 patch，见 `refsPatch`）
    const patch: Partial<AnalysisProps> = { calc: list }
    if (original && original !== next.name) Object.assign(patch, refsPatch(original, next.name))
    if (original === null && calcEdit) {
      // 新建：顺手放进刚才点的那根通道（少一步）
      const channel = calcEdit.channel
      if (channel === 'values') {
        patch.values = [...values, { field: next.name, agg: defaultAggOf('decimal') }]
      } else if (channel === 'rows') {
        patch.rows = [...rows, next.name]
      } else {
        patch.cols = [...cols, next.name]
      }
      patch.x = null
      patch.y = null
      patch.split = null
    }
    onPatch(patch, true)
    setCalcEdit(null)
  }

  const deleteCalc = (name: string) => {
    const patch: Partial<AnalysisProps> = { calc: calc.filter((c) => c.name !== name) }
    Object.assign(patch, refsPatch(name, null))
    onPatch(patch, true)
    setCalcEdit(null)
  }

  const addField = (channel: FieldChannel, name: string) => {
    const used =
      channel === 'values'
        ? values.some((v) => v.field === name)
        : rows.includes(name) || cols.includes(name)
    if (used) return
    lastAdded.current = name
    setAddedTick((n) => n + 1)
    if (channel === 'values') {
      const dtype = fields.find((f) => f.name === name)?.dtype ?? ''
      setChannels({ values: [...values, { field: name, agg: defaultAggOf(dtype) }] })
    } else if (channel === 'rows') {
      setChannels({ rows: [...rows, name] })
    } else if (channel === 'cols') {
      setChannels({ cols: [...cols, name] })
    }
  }

  const replaceField = (channel: FieldChannel, index: number, name: string) => {
    if (channel === 'values') {
      const dtype = fields.find((f) => f.name === name)?.dtype ?? ''
      const next = [...values]
      // 换字段就按新字段的 dtype 重新给默认聚合（`金额` 求和、`客户编号` 计数）——
      // 沿用上一列的 `sum` 会让文本列直接报错。
      next[index] = { field: name, agg: defaultAggOf(dtype) }
      setChannels({ values: next })
      return
    }
    const list = [...dimsOf(channel)]
    list[index] = name
    setChannels(channel === 'rows' ? { rows: list } : { cols: list })
  }

  const removeField = (channel: FieldChannel, index: number) => {
    if (channel === 'values') {
      setChannels({ values: values.filter((_, i) => i !== index) })
      return
    }
    const list = dimsOf(channel).filter((_, i) => i !== index)
    setChannels(channel === 'rows' ? { rows: list } : { cols: list })
  }

  const reorderValues = (index: number, agg: string) => {
    const next = [...values]
    next[index] = { ...next[index]!, agg }
    setChannels({ values: next })
  }

  /** 拖放：组内排序，或维度在「行 ⇄ 列」之间搬家；维度与指标不互通。 */
  const dropAt = (channel: ChipChannel, index: number) => {
    const source = drag
    if (!source) return
    const srcDim = source.channel === 'rows' || source.channel === 'cols'
    const dstDim = channel === 'rows' || channel === 'cols'
    if (srcDim !== dstDim) return

    if (source.channel === channel) {
      const list = channel === 'values' ? values.map((v) => v.field) : dimsOf(channel)
      const from = list.indexOf(source.name)
      if (from < 0) return
      const next = [...list]
      next.splice(from, 1)
      next.splice(from < index ? index - 1 : index, 0, source.name)
      if (channel === 'values') {
        const byName = new Map(values.map((v) => [v.field, v]))
        setChannels({ values: next.map((n) => byName.get(n)!).filter(Boolean) })
      } else {
        setChannels(channel === 'rows' ? { rows: next } : { cols: next })
      }
      return
    }

    // 行 ⇄ 列：同一份维度换一根通道
    const fromList = dimsOf(source.channel).filter((n) => n !== source.name)
    const toList = [...dimsOf(channel)]
    if (toList.includes(source.name)) return
    toList.splice(Math.max(0, Math.min(toList.length, index)), 0, source.name)
    setChannels(
      source.channel === 'rows'
        ? { rows: fromList, cols: toList }
        : { rows: toList, cols: fromList },
    )
  }

  const dimItems = (list: string[]): FieldItem[] => list.map((name) => ({ name }))
  const dimsUsed = [...rows, ...cols]

  return (
    <div className="property-section chart-panel" ref={paneRef}>
      <div className="property-title">数据源</div>
      <div className="chart-panel__source">
        <Select
          variant="panel-lg"
          leadingIcon={<DbIcon name="database" className="chart-panel__source-icon" />}
          ariaLabel="数据集"
          value={spec.dataset_id}
          placeholder={datasets.isPending ? '读取中…' : '选一个数据集'}
          options={datasetOptions}
          onChange={(v) =>
            // 换数据集把通道清掉：老列名在新数据集里多半不存在，留着只会是一串"未知字段"。
            onPatch(
              {
                dataset_id: v,
                version_id: null,
                rows: [],
                cols: [],
                values: [],
                x: null,
                y: null,
                split: null,
              },
              true,
            )
          }
        />
      </div>
      {dataset && !dataset.latest_version_id && (
        <div className="hint-text">这份数据集还没有就绪的版本，先导入一次。</div>
      )}

      {/* 字段配置：四张分组卡。行 = 分类轴、列 = 系列、值 = 指标、筛选 = 预留位。 */}
      <div className="property-title">字段配置</div>
      <div className="chart-groups">
        <ChartFieldGroup
          channel="rows"
          role="dimension"
          label="行"
          fields={allFields}
          items={dimItems(rows)}
          usedNames={dimsUsed}
          dragging={drag?.name ?? null}
          dropIndex={hint?.channel === 'rows' ? hint.index : null}
          onGripDown={(e, name) => onGripPointerDown(e, 'rows', name)}
          onAdd={(name) => addField('rows', name)}
          onReplace={(i, name) => replaceField('rows', i, name)}
          onRemove={(i) => removeField('rows', i)}
          onAgg={() => {}}
          onCreate={() => setCalcEdit({ name: null, channel: 'rows' })}
          onEditCustom={(name) => setCalcEdit({ name, channel: 'rows' })}
        />
        <ChartFieldGroup
          channel="cols"
          role="dimension"
          label="列"
          fields={allFields}
          items={dimItems(cols)}
          usedNames={dimsUsed}
          dragging={drag?.name ?? null}
          dropIndex={hint?.channel === 'cols' ? hint.index : null}
          onGripDown={(e, name) => onGripPointerDown(e, 'cols', name)}
          onAdd={(name) => addField('cols', name)}
          onReplace={(i, name) => replaceField('cols', i, name)}
          onRemove={(i) => removeField('cols', i)}
          onAgg={() => {}}
          onCreate={() => setCalcEdit({ name: null, channel: 'cols' })}
          onEditCustom={(name) => setCalcEdit({ name, channel: 'cols' })}
        />
        <ChartFieldGroup
          channel="values"
          role="measure"
          label="值"
          fields={allFields}
          items={values.map((v) => ({ name: v.field, agg: v.agg ?? 'sum' }))}
          usedNames={values.map((v) => v.field)}
          dragging={drag?.name ?? null}
          dropIndex={hint?.channel === 'values' ? hint.index : null}
          onGripDown={(e, name) => onGripPointerDown(e, 'values', name)}
          onAdd={(name) => addField('values', name)}
          onReplace={(i, name) => replaceField('values', i, name)}
          onRemove={(i) => removeField('values', i)}
          onAgg={reorderValues}
          onCreate={() => setCalcEdit({ name: null, channel: 'values' })}
          onEditCustom={(name) => setCalcEdit({ name, channel: 'values' })}
        />
        {/* 筛选：一条条件 = 字段 + 操作符 + 取值（后端对着版本 schema 校验、参数化拼 WHERE）。
            界面上画**整份条件表**（含还没填完的半条）；进查询时才由 `specFilters` 筛掉没填完的。 */}
        <ChartFilterGroup
          fields={fields}
          filters={spec.filters ?? []}
          onChange={(next) => onPatch({ filters: next }, true)}
        />
      </div>

      {/* 来源字段只用数据集自己的：计算字段不能再当别的计算字段的来源（一层派生就够） */}
      <ChartCalcFieldDialog
        open={calcEdit !== null}
        editing={calcEdit?.name ? (calc.find((c) => c.name === calcEdit.name) ?? null) : null}
        fields={fields}
        dims={fields.filter((f) => f.role === 'dimension').map((f) => f.name)}
        onClose={() => setCalcEdit(null)}
        onSave={saveCalc}
        onDelete={deleteCalc}
      />

      <ChartTopNPanel spec={spec} onPatch={onPatch} values={values} rows={rows} />
    </div>
  )
}
