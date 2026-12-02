/**
 * 运行中的那一行（照 DSH 的 `RunningStatus`）。
 *
 * DSH 的形态是：一条 0.5px 分割线 + 一行**流光**文字 ——
 *   `深度求索中，用时 12秒 ···`
 * Eidon 这里没有鲸鱼图标，用户 2026-10-20 点名"纯文字 Eidosing"：
 *   `Eidosing，用时 12秒 ···`
 *
 * 计时器只在这一行里跑（1s 一跳），不带着整段 transcript 重渲染。
 * 读屏只播报一次 "Eidosing"，不每秒念数字。
 */
import { useEffect, useState } from 'react'
import { TextShimmer } from './transcriptPrimitives'
import { formatRunDuration } from '../../lib/ai/processGroups'

export function RunningStatus({
  startedAt,
  showDivider,
}: {
  /** 这一轮开始的墙上时间（毫秒）；缺省时只显示 "Eidosing"。 */
  startedAt: number | null
  /** 前面已经有内容时才画那条分割线（刚发出用户消息时没有）。 */
  showDivider: boolean
}) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (startedAt === null) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [startedAt])

  const duration = startedAt === null ? null : formatRunDuration(Math.max(1000, now - startedAt))
  const label = duration === null ? 'Eidosing' : `Eidosing，用时 ${duration} ···`

  return (
    <div className="ai-run" data-chat-running="">
      {/* 读屏只要知道"它还在跑"，不需要每秒被念一次数字。 */}
      <span className="ai-run__sr" role="status" aria-live="polite" aria-atomic="true">
        Eidosing
      </span>
      {showDivider && <span className="ai-run__divider" aria-hidden="true" />}
      <span className="ai-run__content">
        <TextShimmer active>{label}</TextShimmer>
      </span>
    </div>
  )
}
