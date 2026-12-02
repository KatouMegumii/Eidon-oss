import { useRef, useState } from 'react'
import { Popover } from '../../components/controls/Popover'
import { DbIcon } from './dbIcons'

/**
 * 字段 chip（2026-11-20：一根通道可以放多个字段，于是 chip 重新带上拖动把手）。
 *
 * 一个 chip = 把手 + 类型标（`Aa` / `#`）+ 名字 +（指标的）聚合 + ✕：
 * - 拖把手 / 整个 chip 都能排同一组内的顺序（跨"行 ⇄ 列"由分组卡接住）；
 * - 点名字 = 换字段（打开这一组的字段列表，选中后**就地替换**这一枚）；
 * - 聚合只给指标那组，点开是六档菜单。
 *
 * 与上一版（单字段、没有把手）的差别就是这个把手回来了：多字段时"顺序"是真实存在的
 * （行维度的嵌套顺序、指标的图例顺序），不是装饰。
 */
export function ChartFieldChip({
  name,
  role,
  label,
  agg,
  aggs,
  custom,
  dragging,
  onAgg,
  onRemove,
  onSwap,
  onGripDown,
}: {
  name: string
  role: 'dimension' | 'measure'
  /** 行 / 列 / 值（无障碍名与聚合菜单标题用）。 */
  label: string
  agg?: string
  /** 这一列能用的聚合（只有指标那组传）。 */
  aggs?: { value: string; label: string }[]
  /** 计算字段（自定义维度 / 指标）：类型标画 `ƒ`，点名字 = 编辑定义。 */
  custom?: boolean
  dragging: boolean
  onAgg?: (agg: string) => void
  onRemove: () => void
  onSwap: () => void
  /** 拖动把手按下（指针手势在 `useChartChipDrag`：Tauri 里 HTML5 拖放拖不动）。 */
  onGripDown: (e: React.PointerEvent) => void
}) {
  const [aggOpen, setAggOpen] = useState(false)
  const [portal, setPortal] = useState<HTMLElement | null>(null)
  const aggRef = useRef<HTMLButtonElement>(null)
  const aggLabel = aggs?.find((a) => a.value === agg)?.label ?? aggs?.[0]?.label ?? '合计'

  return (
    <div className={`chart-chip${dragging ? ' is-drag' : ''}`} data-added={name}>
      <span className="chart-chip__grip" aria-hidden="true" onPointerDown={onGripDown}>
        <DbIcon name="grip" />
      </span>
      <span className="chart-chip__mark" aria-hidden="true">
        {custom ? 'ƒx' : role === 'measure' ? '#' : 'Aa'}
      </span>
      <button
        type="button"
        className="chart-chip__name"
        title={name}
        aria-label={`${label}：${name}`}
        aria-haspopup="dialog"
        onClick={() => onSwap()}
      >
        {name}
      </button>
      {onAgg && aggs && aggs.length > 0 && (
        <button
          ref={aggRef}
          type="button"
          className="chart-chip__agg"
          aria-label={`${label}聚合方式：${aggLabel}`}
          aria-haspopup="menu"
          aria-expanded={aggOpen}
          onClick={() => {
            setPortal(aggRef.current?.closest<HTMLElement>('.dash') ?? null)
            setAggOpen((v) => !v)
          }}
        >
          {aggLabel}
          <DbIcon name="chevron" className="chart-chip__cv" />
        </button>
      )}
      <button
        type="button"
        className="chart-chip__x"
        aria-label={`移除${label}字段：${name}`}
        onClick={onRemove}
      >
        <DbIcon name="close" />
      </button>

      {onAgg && (
        <Popover
          anchorRef={aggRef}
          open={aggOpen}
          onClose={() => setAggOpen(false)}
          ariaLabel={`${label}聚合方式`}
          className="chart-agg-menu"
          container={portal ?? undefined}
        >
          {aggs?.map((a) => (
            <button
              key={a.value}
              type="button"
              className={`chart-agg-menu__item${aggLabel === a.label ? ' is-on' : ''}`}
              aria-pressed={aggLabel === a.label}
              onClick={() => {
                onAgg(a.value)
                setAggOpen(false)
              }}
            >
              <span>{a.label}</span>
              {aggLabel === a.label && (
                <span className="chart-agg-menu__ck" aria-hidden="true">
                  <DbIcon name="check" />
                </span>
              )}
            </button>
          ))}
        </Popover>
      )}
    </div>
  )
}
