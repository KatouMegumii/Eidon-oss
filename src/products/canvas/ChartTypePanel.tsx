import type { AnalysisProps } from '../../lib/pageLayoutApi'
import { DbIcon, type DbIconName } from './dbIcons'

/**
 * 图表的「图表类型」（原「画法」，2026-11-19 用户："画法放到样式里，改名叫图表类型"）。
 *
 * 五种画法共用同一个组件类型（`analysis`），`mark` 只是它的一项属性 ——
 * 换类型不动通道（X / Y / 拆分都留着）。
 *
 * 形制照原型：一排五枚**图标 + 文字**的方块（不是一排纯文字分段控件）。
 * 图标先说明"画成什么"，文字兜底；选中态仍是全站那条浅底 + 强调色。
 */
const MARKS: { id: AnalysisProps['mark']; label: string; icon: DbIconName }[] = [
  { id: 'bar', label: '柱形', icon: 'chart-column' },
  { id: 'line', label: '折线', icon: 'chart-line' },
  { id: 'area', label: '面积', icon: 'chart-area' },
  { id: 'pie', label: '饼图', icon: 'chart-pie' },
  { id: 'table', label: '表格', icon: 'sheet' },
]

export function ChartTypePanel({
  spec,
  onPatch,
}: {
  spec: AnalysisProps
  onPatch: (patch: Partial<AnalysisProps>, commit?: boolean) => void
}) {
  return (
    <>
      <div className="property-title">图表类型</div>
      <div className="chart-type-bar" role="group" aria-label="图表类型">
        {MARKS.map((mark) => (
          <button
            key={mark.id}
            type="button"
            className={`chart-type${spec.mark === mark.id ? ' is-on' : ''}`}
            aria-pressed={spec.mark === mark.id}
            onClick={() => onPatch({ mark: mark.id }, true)}
          >
            <DbIcon name={mark.icon} />
            <span>{mark.label}</span>
          </button>
        ))}
      </div>
    </>
  )
}
