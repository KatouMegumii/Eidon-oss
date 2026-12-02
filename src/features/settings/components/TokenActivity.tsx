import { useMemo } from 'react'
import { formatCnTokens } from '../../../lib/ai/sessionStats'
import {
  barLevel,
  buildTokenHeatmap,
  tokenLevel,
  tokenThresholds,
  type TokenActivityMode,
} from '../../../lib/tokenActivity'
import type { TokenPoint } from '../../../lib/agentSessionApi'

/**
 * 设置 → 用量 · Token 热力图（2026-11-17）。
 *
 * 用户给了三张截图（每日 / 每周 / 累计）：一周一行 7 格、12 个月一排、蓝色四档。
 * 这里只负责画：粒度切换在块标题右侧（`UsageSection`），算法与分位阈值在 `lib/tokenActivity`。
 */

/** `2026-11-17` → `11月17日`（用户点名 tooltip 用 x月x日）。 */
function monthDay(date: string): string {
  const [, month, day] = date.split('-')
  return `${Number(month)}月${Number(day)}日`
}

export function TokenActivity({
  points,
  mode,
  now,
}: {
  points: readonly TokenPoint[]
  mode: TokenActivityMode
  now?: Date
}) {
  const heatmap = useMemo(() => buildTokenHeatmap(points, now), [points, now])
  const thresholds = useMemo(() => tokenThresholds(heatmap), [heatmap])
  return (
    <div className="token">
      <div className="token__body">
        <div className="token__grid">
          {heatmap.weeks.flatMap((week, weekIndex) => {
            const barValue = mode === 'weekly' ? week.total : week.cumulative
            const barMax = mode === 'weekly' ? heatmap.max.weekly : heatmap.max.cumulative
            const bar = mode === 'daily' ? 0 : barLevel(barValue, barMax)
            return week.days.map((day, dayIndex) => {
              let level = 0
              let label: string | undefined
              if (mode === 'daily') {
                level = day.date ? tokenLevel(day.daily, thresholds) : 0
                label = day.date
                  ? `${monthDay(day.date)}用了 ${formatCnTokens(day.daily)} tokens`
                  : undefined
              } else if (week.inWindow) {
                // 条形模式：整列共用同一个值，格子只是"条形的高度"。悬停列内任意一格
                // 都给出这一周 / 截至这一周的用量，别让空格子有 hover 环却没说明。
                level = dayIndex >= 7 - bar ? 4 : 0
                label =
                  mode === 'weekly'
                    ? `${monthDay(week.start)}-${monthDay(week.end)}用了 ${formatCnTokens(week.total)} tokens`
                    : `截止到 ${monthDay(week.end)} 用了 ${formatCnTokens(week.cumulative)} tokens`
              }
              return (
                <span
                  key={`${week.start}-${weekIndex}-${dayIndex}`}
                  className={`token__cell token__cell--${level}${label ? ' token__cell--live' : ''}`}
                  data-tooltip={label}
                  aria-hidden="true"
                />
              )
            })
          })}
        </div>
        <div
          className="token__months"
          style={{ gridTemplateColumns: `repeat(${heatmap.weeks.length}, minmax(0, 1fr))` }}
          aria-hidden="true"
        >
          {heatmap.months.map((month) => (
            <span
              key={`${month.label}-${month.column}`}
              className="token__month"
              style={{ gridColumnStart: month.column + 1 }}
            >
              {month.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}
