/**
 * 会话在界面上怎么显示（P7 · 首页「最近任务」）。
 *
 * 纯函数：状态文案与时间格式都是"改一行就静默跑偏"的东西（时区、跨天、空值），
 * 所以它们不写在组件里。
 */
import { formatRunTime, pad, sameLocalDay } from '../time'

export { formatRunTime }

/**
 * 消息末尾的时间（照 DSH 的 `formatMessageClock`）：
 * 今天只给 `HH:mm`；同年不同日给 `M月D日 HH:mm`；跨年给 `YYYY年M月D日 HH:mm`。
 *
 * `now` 可注入，测试才能钉住"今天/同年/跨年"三个分支。
 */
export function formatMessageClock(ts?: number, now = Date.now()): string {
  if (!ts) return ''
  const at = new Date(ts)
  if (Number.isNaN(at.getTime())) return ''
  const today = new Date(now)
  const clock = `${pad(at.getHours())}:${pad(at.getMinutes())}`
  if (sameLocalDay(at, today)) return clock
  const monthDay = `${at.getMonth() + 1}月${at.getDate()}日`
  return `${at.getFullYear() === today.getFullYear() ? monthDay : `${at.getFullYear()}年${monthDay}`} ${clock}`
}
