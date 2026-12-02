/**
 * 一轮结束后的过程组头（照 DSH 的 `TurnProcessNodeView`）。
 *
 * `已完成，用时 3分48秒`：33px 高、文字 14/24、次级色、底边 0.5px；
 * 后面的数字走等宽（DSH 的 `durationNumber`）。点一下收起/展开整轮的步骤。
 * 失败 / 停止不显示用时（DSH 同样只在正常结束时给 duration）。
 */
import { ChevronDown } from 'lucide-react'
import { formatRunDurationParts } from '../../lib/ai/processGroups'

export function TurnProcessHeader({
  durationMs,
  collapsed,
  failed,
  stopped,
  collapsible = true,
  onToggle,
}: {
  durationMs: number
  collapsed: boolean
  failed: boolean
  stopped: boolean
  /**
   * 这一轮有没有可折叠的过程行。
   *
   * 没有（纯正文的轮）时仍然**显示**这条行 —— 它同时是"本轮结束"的分隔线；
   * 只是不可点、没有 chevron、不宣称展开状态（照 DSH 的 `canCollapse`）。
   */
  collapsible?: boolean
  onToggle: () => void
}) {
  const duration = !failed && !stopped && durationMs > 0 ? formatRunDurationParts(durationMs) : null
  const label = failed ? '处理失败' : stopped ? '已停止' : duration ? '已完成，用时 ' : '已完成'

  return (
    <button
      type="button"
      className="turn-process"
      data-open={collapsible && !collapsed ? 'true' : undefined}
      data-static={collapsible ? undefined : 'true'}
      data-failed={failed ? 'true' : undefined}
      aria-expanded={collapsible ? !collapsed : undefined}
      disabled={!collapsible}
      onClick={collapsible ? onToggle : undefined}
    >
      <span className="turn-process__label">
        {label}
        {duration?.map((part, i) => (
          <span key={i} className={part.numeric ? 'turn-process__duration' : undefined}>
            {part.text}
          </span>
        ))}
      </span>
      {collapsible && (
        <ChevronDown
          className="turn-process__chevron"
          size={14}
          strokeWidth={1.8}
          aria-hidden="true"
        />
      )}
    </button>
  )
}
