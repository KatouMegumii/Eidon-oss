import { useMemo, useRef, useState } from 'react'
import { IconButton } from '../../components/controls/IconButton'
import { Input } from '../../components/controls/Input'
import { Select } from '../../components/controls/Select'
import type { FilterOp, PlanFilter } from '../../lib/queryPlan'
import { ChartFieldPicker, type PickableField } from './ChartFieldPicker'
import { filterOpsFor } from './chartFieldOptions'
import { DbIcon } from './dbIcons'

/**
 * 「筛选」通道（2026-11-20 接入）。
 *
 * 一条条件 = 两行：字段 + 操作符 + 移除在上一行，取值在下一行（右栏只有两百来像素宽，
 * 挤成一行时字段名和取值会互相吃）。**不写"筛选条件"这类小标题**：卡头已经说了。
 *
 * 语义与 `QueryPlan.filters` 一一对应（后端 `query_plan::validate` 对着版本 schema 判、
 * `query_sql::condition_sql` 参数化拼 WHERE）。**半条不算数**：选了字段还没填值的条件
 * 只留在界面上，不进查询（`chartSpec.specFilters` 同一套判据），不会把图打成红色错误。
 */
export function ChartFilterGroup({
  fields,
  filters,
  onChange,
}: {
  fields: PickableField[]
  filters: PlanFilter[]
  /** 写回整份条件表（顺序即条件顺序）。 */
  onChange: (next: PlanFilter[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [replaceIndex, setReplaceIndex] = useState<number | null>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const [portal, setPortal] = useState<HTMLElement | null>(null)
  const [cardWidth, setCardWidth] = useState<number | undefined>(undefined)

  const openPicker = (index: number | null) => {
    const card = sectionRef.current
    if (!card) return
    setPortal(card.closest<HTMLElement>('.dash'))
    setCardWidth(Math.round(card.getBoundingClientRect().width))
    setReplaceIndex(index)
    setOpen(true)
  }

  /** 挑中字段：新增一条（操作符给默认「等于」，取值留空等人填）或换掉这一条。 */
  const pick = (name: string) => {
    const dtype = fields.find((f) => f.name === name)?.dtype ?? ''
    const op = (filterOpsFor(dtype)[0]?.value ?? 'eq') as FilterOp
    const next = [...filters]
    if (replaceIndex !== null && next[replaceIndex]) {
      // 换字段同时把操作符校正到这一列支持的档（数值列上残留「包含」会直接被后端拒）
      next[replaceIndex] = { ...next[replaceIndex]!, field: name, op, values: [] }
    } else {
      next.push({ field: name, op, value: null, values: [] })
    }
    onChange(next)
    setOpen(false)
  }

  const patch = (index: number, put: Partial<PlanFilter>) => {
    const next = filters.map((f, i) => (i === index ? { ...f, ...put } : f))
    onChange(next)
  }

  const remove = (index: number) => onChange(filters.filter((_, i) => i !== index))

  const dtypeOf = useMemo(() => new Map(fields.map((f) => [f.name, f.dtype])), [fields])

  return (
    <section ref={sectionRef} className="chart-group" data-channel="filters">
      <button
        type="button"
        className="chart-group__head"
        aria-label="添加筛选条件"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-chart-picker-trigger=""
        onClick={() => (open ? setOpen(false) : openPicker(null))}
      >
        <DbIcon name="funnel" className="chart-group__icon" />
        <span className="chart-group__label">筛选</span>
        <span className="chart-group__plus" aria-hidden="true">
          <DbIcon name="plus" />
        </span>
      </button>

      <div className="chart-group__body">
        {filters.length > 0 ? (
          <div className="chart-filters">
            {filters.map((filter, index) => {
              const ops = filterOpsFor(dtypeOf.get(filter.field) ?? '')
              const op = ops.find((o) => o.value === filter.op) ?? ops[0]
              return (
                <div className="chart-filter" key={`${filter.field}-${index}`}>
                  <div className="chart-filter__row">
                    <button
                      type="button"
                      className="chart-filter__field"
                      aria-label={`筛选字段：${filter.field}`}
                      title={filter.field}
                      onClick={() => openPicker(index)}
                    >
                      {filter.field}
                    </button>
                    <Select
                      variant="panel"
                      className="chart-filter__op"
                      ariaLabel="筛选方式"
                      value={filter.op}
                      options={ops.map((o) => ({ value: o.value, label: o.label }))}
                      onChange={(v) =>
                        patch(index, {
                          op: v as FilterOp,
                          value:
                            (ops.find((o) => o.value === v)?.needsValue ?? true)
                              ? filter.value
                              : null,
                        })
                      }
                    />
                    <IconButton
                      label="移除筛选"
                      variant="quiet"
                      hideTitle
                      className="chart-filter__rm"
                      data-tooltip="移除"
                      onClick={() => remove(index)}
                    >
                      <DbIcon name="close" />
                    </IconButton>
                  </div>
                  {op?.needsValue && (
                    <Input
                      variant="panel"
                      className="chart-filter__value"
                      aria-label="筛选取值"
                      placeholder="输入值…"
                      value={filter.value ?? ''}
                      onChange={(e) => patch(index, { value: e.target.value })}
                    />
                  )}
                </div>
              )
            })}
          </div>
        ) : (
          <button
            type="button"
            className="chart-group__empty"
            aria-label="选择筛选字段"
            aria-haspopup="dialog"
            aria-expanded={open}
            data-chart-picker-trigger=""
            onClick={() => (open ? setOpen(false) : openPicker(null))}
          >
            <DbIcon name="plus" />
            添加条件
          </button>
        )}
      </div>

      <ChartFieldPicker
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={sectionRef}
        width={cardWidth}
        title={replaceIndex !== null ? '更换筛选字段' : '按字段筛选'}
        ariaName="选择筛选字段"
        fields={fields}
        isSelected={(name) =>
          replaceIndex !== null ? filters[replaceIndex]?.field === name : false
        }
        onChoose={pick}
        onUnchoose={() => {}}
        emptyHint="这份数据集还没有字段"
        container={portal}
      />
    </section>
  )
}
