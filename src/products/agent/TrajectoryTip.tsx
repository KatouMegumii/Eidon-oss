/**
 * 时间线条的悬浮气泡（DSH 的 `hoverTip` 那块牌子）。
 *
 * 钉在指针右下 12/14px；挂 body（`PointTip`，2026-11-04 起），贴窗口边时挪进来。
 * 外观在 `.agent-traj__tl-tip` 上（只用全局 token，挂出 `.agent-traj` 也不失样式）。
 */
import { PointTip } from '../../components/controls/TipLayer'
import type { SpanTip } from './useSpanTip'

export function TimelineTip({ tip }: { tip: SpanTip | null }) {
  return (
    <PointTip point={tip && { x: tip.x + 12, y: tip.y + 14 }} className="agent-traj__tl-tip">
      {tip?.text}
    </PointTip>
  )
}
