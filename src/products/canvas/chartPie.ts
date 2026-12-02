import type { ChartStyle } from '../../lib/chartProps'
import type { ChartModel } from './chartModel'
import { pieSeriesOf } from './chartModel'
import { paletteOf } from './chartScale'

/** 一块饼：角度是弧度，-PI/2 起画。 */
export interface PieSlice {
  key: string
  label: string
  value: number
  color: string
  start: number
  end: number
}

/**
 * 饼图切片：只看 `pie_series` 选中的真实系列（空 = 第一个）。
 * 负值画不出来（扇区面积为负没有意义），按 0 处理并丢弃。
 */
export function pieSlices(model: ChartModel, style: ChartStyle): PieSlice[] {
  const series = pieSeriesOf(model, style)
  if (!series) return []
  let total = 0
  for (const v of series.values) total += Math.max(0, v ?? 0)
  if (total <= 0) return []
  const pal = paletteOf(style)
  let angle = -Math.PI / 2
  const out: PieSlice[] = []
  model.categories.forEach((label, i) => {
    const value = series.values[i] ?? 0
    const share = Math.max(0, value) / total
    if (share <= 0) return
    const start = angle
    angle += share * Math.PI * 2
    out.push({ key: `${i}-${label}`, label, value, color: pal[i % pal.length], start, end: angle })
  })
  return out
}
