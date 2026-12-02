/**
 * 时间线条的悬浮气泡文案（纯函数）。
 *
 * `开始 → 结束` + `总计 … · 首 token … · 解码 …`；
 * 没有区间的（用户消息只有时刻）写"开始于 …"，不编一个假的时长。
 */
import { formatClockTime, type TimelineSpan } from '../../lib/ai/trajectoryTimeline'
import { formatDuration } from '../../lib/ai/transcript'
import { KIND_LABEL } from './trajectoryKinds'

export function spanTipText(span: TimelineSpan): string {
  const lines = [KIND_LABEL[span.kind]]
  // 推算出来的位置要写清楚，别让读者以为是量到的派发时刻。
  const mark = span.derived ? '（推算）' : ''
  lines.push(
    span.point
      ? `开始于 ${formatClockTime(span.start)}${mark}`
      : `${formatClockTime(span.start)} → ${formatClockTime(span.end)}${mark}`,
  )
  const extra: string[] = []
  if (!span.point) extra.push(`总计 ${formatDuration(span.end - span.start)}`)
  if (span.ttftEnd !== undefined && span.end > span.ttftEnd) {
    extra.push(
      `首 token ${formatDuration(span.ttftEnd - span.start)} · 解码 ${formatDuration(span.end - span.ttftEnd)}`,
    )
  }
  if (extra.length > 0) lines.push(extra.join(' · '))
  return lines.join('\n')
}
