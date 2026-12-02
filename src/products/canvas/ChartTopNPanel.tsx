import { FieldRow } from '../../components/controls/FieldRow'
import { NumberField } from '../../components/controls/NumberField'
import { Select } from '../../components/controls/Select'
import { Switch } from '../../components/controls/Switch'
import { Tabs } from '../../components/controls/Tabs'
import { aggLabelOf, clampTopN } from '../../lib/chartSpec'
import type { AnalysisProps, ChartYChannel } from '../../lib/pageLayoutApi'

/**
 * Top N（2026-11-20，按评审过的 demo 落地）。
 *
 * 关掉 = 不排序、不截取（查询返回什么就是什么）；打开后依次给：
 * **取前 N 行 · 排序指标 · 分组维度（可选）· 倒序/正序**。
 *
 * 为什么"排序指标"必须让用户选：多度量之后没有唯一答案 —— 按第一个指标排是常见默认，
 * 但一旦猜错，用户看到的是一张"看着对、其实选错行"的图，比报错更糟。
 * "分组维度"同理：多个维度时全局 Top N 会被某一个分组吃满（BI 里叫"每组前 N"）。
 */
export function ChartTopNPanel({
  spec,
  onPatch,
  values,
  rows,
}: {
  spec: AnalysisProps
  onPatch: (patch: Partial<AnalysisProps>, commit?: boolean) => void
  values: ChartYChannel[]
  rows: string[]
}) {
  const on = Boolean(spec.topn)
  const by = spec.topn_by?.field?.trim() ? spec.topn_by : (values[0] ?? null)

  // 排序指标的可选值 = 值里的每一个（同一字段两种聚合是两个选项）
  const measureOptions = values.map((v) => ({
    value: `${v.field}\u0000${v.agg ?? 'sum'}`,
    label: `${v.field} · ${aggLabelOf(v.agg)}`,
  }))
  const byValue = by ? `${by.field}\u0000${by.agg ?? 'sum'}` : ''

  return (
    <section className="chart-topn">
      <div className="chart-topn__head">
        <span className="chart-topn__k">Top N</span>
        <Switch
          size="sm"
          checked={on}
          label="启用 Top N"
          onChange={(next) =>
            onPatch(
              {
                topn: next,
                // 第一次打开时把缺省值补齐，右栏一打开就是可直接用的状态
                topn_n: spec.topn_n ?? spec.limit ?? 10,
                topn_dir: spec.topn_dir ?? 'desc',
              },
              true,
            )
          }
        />
      </div>
      {on && (
        <div className="chart-topn__body">
          <FieldRow label="取前" className="chart-topn__row">
            <span className="chart-topn__ctl">
              <NumberField
                variant="panel"
                ariaLabel="Top N 条数"
                min={1}
                max={1000}
                value={spec.topn_n ?? 10}
                onValue={(v, commit) => onPatch({ topn_n: clampTopN(v) }, commit)}
              />
              <span className="chart-topn__unit">行</span>
            </span>
          </FieldRow>
          <FieldRow label="排序指标" className="chart-topn__row">
            <Select
              variant="panel"
              ariaLabel="排序指标"
              value={byValue}
              placeholder={values.length ? '选一个指标' : '先添加指标'}
              disabled={values.length === 0}
              options={measureOptions}
              onChange={(v) => {
                const [field, agg] = v.split('\u0000')
                onPatch({ topn_by: { field: field ?? '', agg: agg ?? 'sum' } }, true)
              }}
            />
          </FieldRow>
          <FieldRow label="分组维度" className="chart-topn__row">
            <Select
              variant="panel"
              ariaLabel="分组维度"
              value={spec.topn_group ?? ''}
              placeholder="不分组"
              options={[
                { value: '', label: '不分组' },
                ...rows.map((r) => ({ value: r, label: r })),
              ]}
              onChange={(v) => onPatch({ topn_group: v || null }, true)}
            />
          </FieldRow>
          <FieldRow label="排序方向" className="chart-topn__row">
            <Tabs
              kind="segmented"
              className="segment"
              value={spec.topn_dir === 'asc' ? 'asc' : 'desc'}
              ariaLabel="排序方向"
              items={[
                { id: 'desc', label: '倒序' },
                { id: 'asc', label: '正序' },
              ]}
              onChange={(v) => onPatch({ topn_dir: v as 'desc' | 'asc' }, true)}
            />
          </FieldRow>
          {by && !values.length && (
            <p className="chart-topn__note">先在「值」里放一个指标，Top N 才知道按谁排。</p>
          )}
        </div>
      )}
    </section>
  )
}
