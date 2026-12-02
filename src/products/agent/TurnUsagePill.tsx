/**
 * 轮末的「用量」药丸 + 明细弹窗（照 DSH 的 TurnUsagePanel，用户 2026-10-20）。
 *
 * 触发器长得像一枚小读数：数据库图标 + `用量 9.8M tok`；点开是一张 Level-2 卡片：
 * 标题 `本轮用量` + 精确总量，下面是模型 / 缓存命中 / 未缓存输入 / 缓存读取 /
 * 缓存写入 / 输出 —— 与 DSH 的明细同一套字段与顺序。
 *
 * 数字全部来自 pi 报的 `turnUsage`（见 `lib/ai/transcript.ts` 的 aggregateTurn）：
 *   · 总量 = 各次调用 usage.totalTokens 之和；
 *   · 缓存命中 = 缓存读取 ÷ 计费输入（保留一位小数，与 DSH 的明细一致）；
 *   · 没拿到的那一格整行省略，不编 0。
 */
import { useRef, useState } from 'react'
import { Database } from 'lucide-react'
import { Popover } from '../../components/controls/Popover'
import type { TurnUsage } from '../../lib/ai/transcript'
import {
  formatCacheHitPercent,
  formatCompactTokens,
  formatExactTokens,
} from '../../lib/ai/sessionStats'

export function TurnUsagePill({
  usage,
  onOpenChange,
}: {
  usage: TurnUsage
  /**
   * 弹窗开关的对外回执。
   *
   * 弹窗 portal 到 body：指针一进弹窗，`useRevealedMessage` 就认为它离开了这一条消息 ——
   * 历史轮的动作行会收起，锚点跟着消失。所以开关状态要报到 `MessageRow` 那一层，
   * 由它把这一排留住（见 `useRowReveal`）。
   */
  onOpenChange?: (open: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const setOpenState = (next: boolean) => {
    setOpen(next)
    onOpenChange?.(next)
  }
  const promptTokens = usage.input + usage.cacheRead + usage.cacheWrite
  const cacheHit = formatCacheHitPercent(usage.cacheRead, promptTokens, 1)
  const total = formatCompactTokens(usage.totalTokens)

  return (
    <span className="ai-usage">
      <button
        ref={triggerRef}
        type="button"
        className="ai-msg__usage-pill"
        /* 窄对话里标签被 CSS 收掉（`@container`），整句读数靠这个 aria-label 留下来。 */
        aria-label={`用量 ${total} tok`}
        data-tooltip={`用量 ${total} tok`}
        data-tooltip-side="top"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpenState(!open)}
      >
        <Database size={15} strokeWidth={1.8} aria-hidden="true" />
        <span className="ai-msg__usage-label">用量 {total} tok</span>
      </button>

      <Popover
        anchorRef={triggerRef}
        open={open}
        onClose={() => setOpenState(false)}
        side="above"
        minWidth={300}
        maxWidth={440}
        className="ai-usage-pop"
        ariaLabel="本轮用量"
      >
        <div className="ai-usage__title">
          <span className="ai-usage__title-label">
            <Database size={14} strokeWidth={1.8} aria-hidden="true" />
            本轮用量
          </span>
          <span className="ai-usage__title-value">{formatExactTokens(usage.totalTokens)} tok</span>
        </div>
        <div className="ai-usage__rule" aria-hidden="true" />
        <dl className="ai-usage__details">
          {usage.models.length > 0 && (
            <>
              <dt>模型</dt>
              <dd className="ai-usage__route">{usage.models.join(' / ')}</dd>
            </>
          )}
          {cacheHit !== null && (
            <>
              <dt>缓存命中</dt>
              <dd>{cacheHit}%</dd>
            </>
          )}
          <dt>未缓存输入</dt>
          <dd>{formatExactTokens(usage.input)} tok</dd>
          <dt>缓存读取</dt>
          <dd>{formatExactTokens(usage.cacheRead)} tok</dd>
          {usage.cacheWrite !== 0 && (
            <>
              <dt>缓存写入</dt>
              <dd>{formatExactTokens(usage.cacheWrite)} tok</dd>
            </>
          )}
          <dt>输出</dt>
          <dd>{formatExactTokens(usage.output)} tok</dd>
        </dl>
      </Popover>
    </span>
  )
}
