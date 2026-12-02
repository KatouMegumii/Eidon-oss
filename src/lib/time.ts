/** Format a UTC ISO timestamp as a relative Chinese string, e.g. "3 天前". */
export function relativeTime(isoUtc: string | null | undefined): string {
  if (!isoUtc) return ''
  // SQLite datetime() returns "YYYY-MM-DD HH:MM:SS" without Z — treat as UTC.
  const normalized = isoUtc.includes('T') ? isoUtc : isoUtc.replace(' ', 'T') + 'Z'
  const ms = Date.now() - new Date(normalized).getTime()
  const s = Math.floor(ms / 1000)
  if (s < 60) return '刚刚'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} 分钟前`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} 小时前`
  const d = Math.floor(h / 24)
  if (d < 30) return `${d} 天前`
  const mo = Math.floor(d / 30)
  if (mo < 12) return `${mo} 个月前`
  return `${Math.floor(mo / 12)} 年前`
}

/**
 * unix 秒 → 相对时间（`刚刚` / `N 分钟前` / `N 小时前` / `N 天前` / `N 个月前`）。
 *
 * 和 `relativeTime` 同一套阈值，只是入口是秒 —— 会话行的 `updated_at`/`last_run_at`
 * 都是 unix 秒。用户 2026-11-05：侧栏那一列要"距离现在多久"，不要日历日期。
 */
export function relativeTimeFromSeconds(secs: number | null | undefined): string {
  if (secs === null || secs === undefined || !isFinite(secs) || secs <= 0) return ''
  return relativeTime(new Date(secs * 1000).toISOString())
}

/** Local "YYYY/MM/DD HH:mm" (zh-CN) — shared by the dataset usage/detail panels. */
function toZhDateTime(d: Date): string {
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Format epoch seconds (number or numeric string) → local date-time; `fallback` for invalid. */
export function formatEpochSeconds(
  secs: number | string | null | undefined,
  fallback = '—',
): string {
  if (secs === null || secs === undefined || secs === '') return fallback
  const n = typeof secs === 'number' ? secs : Number(secs)
  if (!isFinite(n) || n <= 0) return fallback
  return toZhDateTime(new Date(n * 1000))
}

/** Format a SQLite UTC `YYYY-MM-DD HH:MM:SS` string → local date-time; `fallback` for invalid. */
export function formatSqlUtc(s: string | null | undefined, fallback = '—'): string {
  if (!s) return fallback
  const d = new Date(s.replace(' ', 'T') + 'Z')
  if (isNaN(d.getTime())) return fallback
  return toZhDateTime(d)
}

const pad = (n: number) => String(n).padStart(2, '0')

/** 两个时间戳是不是同一个**本地**自然日（跨天不能用"相差 24 小时"算）。 */
export function sameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

/**
 * unix 秒 → 「今天 09:42」/「昨天 16:08」/「3 天前」/「2026/10/01」。
 *
 * `null`（迁移前的老会话没有这一格）返回空串 —— 界面自己决定退回 `updated_at`，
 * 这里不替它猜。
 */
export function formatRunTime(seconds: number | null | undefined, now = Date.now()): string {
  if (seconds === null || seconds === undefined) return ''
  const at = new Date(seconds * 1000)
  const today = new Date(now)

  if (sameLocalDay(at, today)) return `今天 ${pad(at.getHours())}:${pad(at.getMinutes())}`

  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (sameLocalDay(at, yesterday)) return `昨天 ${pad(at.getHours())}:${pad(at.getMinutes())}`

  const days = Math.floor((now - at.getTime()) / (24 * 60 * 60 * 1000))
  if (days >= 0 && days < 7) return `${days} 天前`

  return `${at.getFullYear()}/${pad(at.getMonth() + 1)}/${pad(at.getDate())}`
}

export { pad }
