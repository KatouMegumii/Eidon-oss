import type { AnalysisProps, ChartStyle } from '../../lib/chartProps'
import type { ChartModel } from './chartModel'
import { pieSlices } from './chartPie'
import { valueColor } from './chartScale'

export interface LegendItem {
  key: string
  name: string
  color: string
}

/** 图例项：颜色必须与图里那一条同源，否则读图会读反。 */
export function legendItems(
  spec: AnalysisProps,
  model: ChartModel,
  style: ChartStyle,
): LegendItem[] {
  if (spec.mark === 'pie') {
    return pieSlices(model, style).map((s) => ({ key: s.key, name: s.label, color: s.color }))
  }
  return model.series.map((s) => ({ key: s.id, name: s.name, color: valueColor(s, style) }))
}
