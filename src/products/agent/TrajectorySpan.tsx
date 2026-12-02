/**
 * 时间线上的一条。
 *
 * 定位**只写 CSS 变量**（`--lane` / `--left` / `--width` / `--ttft`），实际坐标换算在
 * `TrajectoryTimeline` 里 —— 条的 left/width 是**完整时间域**上的比例，视口靠
 * `--tl-domain-left` / `--tl-domain-width` 这组 domain transform 平移缩放，
 * 所以缩放时不用重排（设计稿就是这么做的）。
 *
 * 助手条分两段：左段首 token 等待、右段解码（`--ttft` 是分界点）。
 */
import type { CSSProperties } from 'react'
import type { TimelineSpan } from '../../lib/ai/trajectoryTimeline'

export function Span({
  span,
  index,
  left,
  right,
  ttftPct,
  current,
  hovered,
  dim,
  inRange,
}: {
  span: TimelineSpan
  /** 在 `model.spans` 里的序号（`data-timeline-record-index`，点它要反查记录）。 */
  index: number
  /** 条在完整时间域上的起止（0–1）—— 序列投影与时长投影都由调用方算好。 */
  left: number
  right: number
  /** 首 token 在条内的百分比。 */
  ttftPct?: number
  /** 当前选中的记录：画一圈强调色。 */
  current: boolean
  hovered: boolean
  /** 搜索没命中：压到 .14。 */
  dim: boolean
  /** 落在拖选区间里：`false` 时压到 .2（DSH 的 `data-selected=false`）。 */
  inRange?: boolean
}) {
  return (
    <span
      className="agent-traj__tl-span"
      data-timeline-span={span.kind}
      data-timeline-record-index={index}
      data-error={span.error || undefined}
      data-current={current || undefined}
      data-hovered={hovered || undefined}
      data-search-match={dim ? 'false' : undefined}
      data-selected={inRange === undefined ? undefined : inRange ? 'true' : 'false'}
      style={
        {
          '--lane': span.lane,
          '--left': `${left * 100}%`,
          '--width': `${Math.max(0, right - left) * 100}%`,
          ...(ttftPct === undefined ? {} : { '--ttft': `${ttftPct}%` }),
        } as CSSProperties
      }
    />
  )
}
