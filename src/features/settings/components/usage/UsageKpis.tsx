import { useMemo } from 'react'
import type { TokenPoint } from '../../../../lib/agentSessionApi'
import { formatCnTokens } from '../../../../lib/ai/sessionStats'
import { buildUsageReport, formatDuration } from '../../../../lib/usageStats'

/** 五格读数：累计 / 峰值 / 最长聊天 / 当前连续 / 最长连续。 */
export function UsageKpis({ points }: { points: TokenPoint[] }) {
  const totals = useMemo(() => buildUsageReport(points).totals, [points])
  const items: [string, string][] = [
    ['累计 Token', formatCnTokens(totals.total)],
    ['峰值 Token', formatCnTokens(totals.peak)],
    ['最长聊天', formatDuration(totals.longestSessionMs)],
    ['当前连续', `${totals.currentStreak} 天`],
    ['最长连续', `${totals.longestStreak} 天`],
  ]
  return (
    <dl className="usage-kpis">
      {items.map(([label, value]) => (
        <div className="usage-kpis__item" key={label}>
          <dt className="usage-kpis__label">{label}</dt>
          <dd className="usage-kpis__num">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
