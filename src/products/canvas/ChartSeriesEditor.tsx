import { useRef, useState } from 'react'
import { Button } from '../../components/controls/Button'
import { ColorPicker } from '../../components/controls/ColorPicker'
import { Select } from '../../components/controls/Select'
import { chartStyleOf } from '../../lib/chartProps'
import type { AnalysisProps, ChartSeriesStyle, ChartStyle } from '../../lib/chartProps'
import { lockDrag, unlockDrag } from '../../lib/splitterDrag'
import type { ChartSeries } from './chartModel'
import { DbIcon, type DbIconName } from './dbIcons'
import {
  COLOR_FALLBACK,
  PALETTE_OPTIONS,
  SERIES_AXIS_OPTIONS,
  SHAPE_OPTIONS,
  stylePatch,
  withSeriesStyle,
  withoutSeriesStyle,
} from './chartStyleOptions'

/** 图形下拉的触发器只画一枚图标（原型那套做法）：面板只有 300 宽，塞不下三个文字下拉。 */
const SHAPE_ICON: Record<string, DbIconName> = {
  inherit: 'chart-column',
  bar: 'chart-column',
  line: 'chart-line',
  area: 'chart-area',
}

/**
 * 图表的「系列」列表（2026-11-20，2026-11-20 改为真实系列）。
 *
 * 一行 = **一个真实系列**（`列值 × 指标`，由 `useChartModel` 摊平后传进来）：
 * 名字 / 颜色 / 图形 / 数值轴 / 上移下移 / 恢复。
 * 覆盖存在 `style.series`（`{ key: 系列 id, color, shape, axis }`），
 * 顺序存在 `style.series_order`（系列 id 数组；空 = 按数据摊平顺序）。
 *
 * 旧的「按指标字段名」覆盖仍然兼容：读的时候先找系列 id，找不到再找字段名
 * （见 `ChartSeriesEditor` 的 `overrideOf` 与渲染层 `chartScale.overrideOf`）。
 */
export function ChartSeriesEditor({
  spec,
  onPatch,
  series,
  mark,
}: {
  spec: AnalysisProps
  onPatch: (patch: Partial<AnalysisProps>, commit?: boolean) => void
  series: ChartSeries[]
  /** 当前画法：`跟随` 那枚图标要跟着它变，否则用户以为跟随没生效。 */
  mark: AnalysisProps['mark']
}) {
  const style = chartStyleOf(spec)
  const order = series.map((s) => s.id)
  const [drag, setDrag] = useState<{ id: string; over: string | null; after: boolean } | null>(null)
  const dragRef = useRef(drag)
  const putDrag = (next: typeof drag) => {
    dragRef.current = next
    setDrag(next)
  }
  const write = (changes: Partial<ChartStyle>, commit = true) =>
    onPatch(stylePatch(spec, changes), commit)
  const palette = PALETTE_OPTIONS.find((p) => p.id === style.palette) ?? PALETTE_OPTIONS[0]!
  /** 跟随 = 当前画法的图标；选过覆盖就用覆盖的图标。 */
  const inheritIcon: DbIconName =
    mark === 'line' ? 'chart-line' : mark === 'area' ? 'chart-area' : 'chart-column'
  const shapeIcon = (shape: ChartSeriesStyle['shape']) =>
    shape === 'bar' || shape === 'line' || shape === 'area' ? SHAPE_ICON[shape]! : inheritIcon

  /** 指针拖系列排序（Tauri 里 HTML5 拖放会被窗口抢走，走和字段 chip 同一条指针路线）。 */
  const startDrag = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return
    e.preventDefault()
    lockDrag('scrub')
    putDrag({ id, over: null, after: false })
    const move = (ev: PointerEvent) => {
      const el = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest(
        '[data-series]',
      ) as HTMLElement | null
      const over = el?.dataset['series'] ?? null
      if (!over) return
      const rect = el!.getBoundingClientRect()
      const current = dragRef.current
      if (current) {
        putDrag({ ...current, over, after: ev.clientY > rect.top + rect.height / 2 })
      }
    }
    const finish = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      unlockDrag()
      const d = dragRef.current
      putDrag(null)
      if (!d?.over || d.over === d.id) return
      const from = order.indexOf(d.id)
      const target = order.indexOf(d.over)
      if (from < 0 || target < 0) return
      const next = order.filter((x) => x !== d.id)
      const at = next.indexOf(d.over) + (d.after ? 1 : 0)
      next.splice(at, 0, d.id)
      write({ series_order: next })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish, { once: true })
  }

  if (series.length === 0) return null

  return (
    <div className="chart-style__series">
      <div className="chart-style__series-head" aria-hidden="true">
        <span>系列</span>
        <span>图形</span>
        <span>颜色</span>
        <span>数值轴</span>
        <span />
      </div>
      {series.map((item) => {
        const override =
          style.series.find((s) => s.key === item.id) ??
          style.series.find((s) => s.key === item.field)
        const label = item.name
        const setSeries = (patch: Partial<Omit<ChartSeriesStyle, 'key'>>, commit = true) =>
          write({ series: withSeriesStyle(style, item.id, patch) }, commit)
        return (
          <div
            key={item.id}
            className={`chart-style__series-row${
              drag?.id === item.id ? ' is-dragging' : ''
            }${drag?.over === item.id ? (drag.after ? ' drop-after' : ' drop-before') : ''}`}
            data-series={item.id}
          >
            <span
              className="chart-style__series-name"
              data-tooltip={label}
              data-tooltip-side="top"
              data-tooltip-align="start"
            >
              <button
                type="button"
                className="chart-style__series-grip"
                aria-label={`拖动排序 ${label}`}
                onPointerDown={(e) => startDrag(e, item.id)}
              >
                <DbIcon name="grip" />
              </button>
              <span>{label}</span>
            </span>
            <Select
              variant="panel"
              size="sm"
              className="chart-style__series-shape"
              ariaLabel={`${label} 图形`}
              value={override?.shape ?? 'inherit'}
              triggerIcon={<DbIcon name={shapeIcon(override?.shape)} />}
              options={SHAPE_OPTIONS}
              onChange={(v) =>
                setSeries({ shape: v === 'inherit' ? null : (v as ChartSeriesStyle['shape']) })
              }
            />
            <ColorPicker
              label={`${label} 颜色`}
              gradient={false}
              value={override?.color || COLOR_FALLBACK}
              className="color-swatch-btn chart-style__series-color"
              onChange={(v, commit) => setSeries({ color: v }, commit)}
            >
              <i
                className="chart-style__series-swatch"
                style={{
                  background:
                    override?.color ||
                    `var(${palette.swatches[item.colorIndex % palette.swatches.length]})`,
                }}
                aria-hidden="true"
              />
            </ColorPicker>
            <Select
              variant="panel"
              size="sm"
              className="chart-style__series-axis"
              ariaLabel={`${label} 数值轴`}
              value={override?.axis === 'right' ? 'right' : 'inherit'}
              triggerIcon={
                <span className="chart-style__axis-mark" aria-hidden="true">
                  {override?.axis === 'right' ? '右' : '左'}
                </span>
              }
              options={SERIES_AXIS_OPTIONS}
              onChange={(v) => setSeries({ axis: v === 'right' ? 'right' : null })}
            />
            <Button
              unstyled
              className="chart-style__series-btn chart-style__series-reset"
              aria-label={`恢复 ${label}`}
              disabled={!override}
              onClick={() => write({ series: withoutSeriesStyle(style, item.id) })}
            >
              <DbIcon name="refresh" />
            </Button>
          </div>
        )
      })}
    </div>
  )
}
