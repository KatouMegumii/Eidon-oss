/** Clean a raw cell into the numeric "stored" form so `formatCell` can
 * re-apply any display format. Mirrors the backend import cleaning:
 *   "12,812,979" → "12812979" (valid thousands grouping)
 *   "100.0%"     → "1"        (percent stored as a ratio)
 *   "1,234.56%"  → "12.3456"
 * Non-numeric dtypes (or non-numeric / invalidly-grouped literals) pass
 * through unchanged, so string columns keep their commas and percent signs.
 */
export function cleanCell(value: unknown, dtype?: string): string {
  /* 对象（嵌套 JSON / 结构体列）先文本化成 JSON，否则 String() 会得到
     `[object Object]`；标量保持原有 String() 语义不变。 */
  const raw = typeof value === 'object' && value !== null ? cellText(value) : String(value)
  if (dtype !== 'integer' && dtype !== 'decimal' && dtype !== 'float') return raw
  const s = raw.trim()
  if (s === '') return raw

  const percent = s.endsWith('%')
  const body = percent ? s.slice(0, -1).trim() : s
  const neg = body.startsWith('-')
  let digits = neg ? body.slice(1) : body

  if (digits.includes(',')) {
    // Validate thousands grouping; anything invalid keeps the raw literal.
    const dot = digits.indexOf('.')
    const intPart = dot >= 0 ? digits.slice(0, dot) : digits
    const fracPart = dot >= 0 ? digits.slice(dot + 1) : ''
    if (fracPart.includes(',')) return raw
    const groups = intPart.split(',')
    if (groups.length < 2 || groups.some((g) => g === '')) return raw
    for (let i = 0; i < groups.length; i++) {
      const ok = i === 0 ? groups[i].length <= 3 : groups[i].length === 3
      if (!ok || !/^\d+$/.test(groups[i])) return raw
    }
    digits = digits.replace(/,/g, '')
  }

  if (!/^\d+(\.\d+)?$/.test(digits)) return raw
  const sign = neg ? '-' : ''
  if (percent) {
    const n = Number(sign + digits)
    if (Number.isNaN(n)) return raw
    return String(n / 100)
  }
  return sign + digits
}

/** Format a cell value per the field's display format.
 * Percent values are stored as ratios (0.5 = 50%) and re-multiplied here.
 * The thousands toggle applies to the thousands style (comma separators).
 *
 * `dtype` (optional) enables raw source literals to be cleaned first — the
 * import preview passes source text like "12,812,979" / "100.0%", while the
 * persisted-version preview passes already-stored values (cleaning is a no-op).
 */
export function formatCell(
  value: unknown,
  format?: 'plain' | 'thousands' | 'percent' | 'scientific',
  decimals?: number,
  thousands?: boolean,
  dtype?: string,
): string {
  const raw = cleanCell(value, dtype)
  if (format === 'thousands') {
    const n = Number(raw)
    if (Number.isNaN(n)) return raw
    const useGrouping = thousands !== false
    if (decimals != null && decimals >= 0) {
      return n.toLocaleString(useGrouping ? 'en-US' : 'en-US-u-nu-latn', {
        useGrouping,
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })
    }
    return n.toLocaleString(useGrouping ? 'en-US' : 'en-US-u-nu-latn', { useGrouping })
  }
  if (format === 'percent') {
    const n = Number(raw)
    if (Number.isNaN(n)) return raw
    const pct = n * 100
    const fixed = decimals != null && decimals >= 0 ? pct.toFixed(decimals) : trimZeros(pct)
    return fixed + '%'
  }
  if (format === 'scientific') {
    const n = Number(raw)
    if (Number.isNaN(n)) return raw
    return decimals != null && decimals >= 0 ? n.toExponential(decimals) : n.toExponential()
  }
  if (format === 'plain' && decimals != null && decimals >= 0) {
    const n = Number(raw)
    if (!Number.isNaN(n)) return n.toFixed(decimals)
  }
  return raw
}

/** Drop trailing zeros from a float string but keep the decimal point. */
function trimZeros(n: number): string {
  return n.toFixed(10).replace(/\.?0+$/, '')
}

/** Numeric dtypes render right-aligned with tabular numerals in preview tables. */
export function isNumericDtype(dtype?: string): boolean {
  return dtype === 'integer' || dtype === 'decimal' || dtype === 'float'
}

/** Text shown for a NULL cell per the field's null-display value.
 * Legacy stored values are kept compatible: "dash" renders as - and
 * "blank" renders as empty. Any other value (free text) is used verbatim;
 * an empty string means blank and `undefined` falls back to -. */
export function nullDisplayText(nullDisplay?: string): string {
  if (nullDisplay === 'blank') return ''
  if (nullDisplay === 'dash') return '-'
  return nullDisplay ?? '-'
}

export type DisplayAlign = 'auto' | 'left' | 'center' | 'right'

/** Effective text alignment for a field: explicit left/center/right wins,
 * otherwise `auto` keeps numeric right-aligned and everything else left. */
export function resolveAlign(align?: string, dtype?: string): 'left' | 'center' | 'right' {
  if (align === 'left' || align === 'center' || align === 'right') return align
  return isNumericDtype(dtype) ? 'right' : 'left'
}

/** Vertical alignment of a cell's content: top / center / bottom (default top). */
export type DisplayValign = 'top' | 'center' | 'bottom'

/** Effective vertical alignment for a field's cell content (default top). */
export function resolveValign(valign?: string): DisplayValign {
  return valign === 'center' || valign === 'bottom' ? valign : 'top'
}

/** CSS class for a cell/header rendered with the field's effective vertical alignment. */
export function valignCellClass(valign?: string): string {
  return ` data-preview-table__valign-${resolveValign(valign)}`
}

/** CSS class for a cell/header rendered with the field's effective alignment. */
export function alignCellClass(align?: string, dtype?: string): string {
  return `data-preview-table__align-${resolveAlign(align, dtype)}`
}

/** Truncate a display string to `maxLen` chars (0/undefined = no limit). */
export function truncateDisplay(text: string, maxLen?: number): string {
  if (maxLen != null && maxLen > 0 && text.length > maxLen) {
    return text.slice(0, maxLen) + '…'
  }
  return text
}

/** Text-field display decoration: prefix + value + suffix.
 * In single-line mode (`wrap` false) the value is truncated to `maxLen`
 * first, so the affixes always stay visible; multi-line mode shows the
 * full value (CSS handles wrapping). Affixes are capped at 32 chars. */
export function applyTextDisplay(
  text: string,
  opts: { prefix?: string; suffix?: string; maxLen?: number; wrap?: boolean },
): string {
  const prefix = (opts.prefix ?? '').slice(0, 32)
  const suffix = (opts.suffix ?? '').slice(0, 32)
  const body = opts.wrap ? text : truncateDisplay(text, opts.maxLen)
  return prefix + body + suffix
}

/**
 * 单元格取值的文本化：**对象也要能读**。
 *
 * 后端回来的单元格可能是对象（嵌套 JSON 列、结构体列），直接 `String(v)` 会渲染成
 * `[object Object]`——用户反馈过「每个表都是这样」。对象走 JSON、数组逐项拼接，
 * 标量保持原样（不改现有 String() 语义）。
 */
export function cellText(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(cellText).join(', ')
  if (value !== null && typeof value === 'object') {
    try {
      return JSON.stringify(value)
    } catch {
      return '[无法显示的值]'
    }
  }
  return String(value)
}

/** Full display string for a non-null cell: applies the numeric format
 * (+ unit/negative styles), date presets, boolean styles, text affixes and
 * truncation — the single render path shared by all preview tables. */
export function displayCellValue(
  value: unknown,
  field: {
    dtype?: string
    display_format?: string
    display_decimals?: number
    display_thousands?: boolean
    display_max_len?: number
    display_prefix?: string
    display_suffix?: string
    display_wrap?: boolean
    display_unit?: string
    display_negative?: string
    display_date_format?: string
    display_boolean_style?: string
    display_boolean_true?: string
    display_boolean_false?: string
    display_as_text?: boolean
  },
): string {
  // Display-as-text: any field type renders as plain text (original value +
  // affixes/wrapping), independent of its storage dtype.
  if (field.display_as_text) {
    return applyTextDisplay(String(value), {
      prefix: field.display_prefix,
      suffix: field.display_suffix,
      maxLen: field.display_max_len,
      wrap: field.display_wrap,
    })
  }
  if (field.dtype === 'boolean') {
    return formatBoolean(
      value,
      field.display_boolean_style,
      field.display_boolean_true,
      field.display_boolean_false,
    )
  }
  if (isDateDtype(field.dtype)) {
    // Dates render through the text pipeline too: preset formatting first,
    // then affixes + wrapping (any field type can be displayed as text).
    return applyTextDisplay(formatDateCell(value, field.display_date_format), {
      prefix: field.display_prefix,
      suffix: field.display_suffix,
      maxLen: field.display_max_len,
      wrap: field.display_wrap,
    })
  }
  const formatted = formatCell(
    value,
    field.display_format as 'plain' | 'thousands' | 'percent' | 'scientific' | undefined,
    field.display_decimals,
    field.display_thousands,
    field.dtype,
  )
  if (isNumericDtype(field.dtype)) {
    const withExtras = applyNumericDisplay(formatted, {
      unit: field.display_unit,
      negative: field.display_negative,
      decimals: field.display_decimals,
      format: field.display_format,
    })
    return applyTextDisplay(withExtras, {
      prefix: field.display_prefix,
      suffix: field.display_suffix,
      maxLen: field.display_max_len,
      wrap: field.display_wrap,
    })
  }
  return applyTextDisplay(formatted, {
    prefix: field.display_prefix,
    suffix: field.display_suffix,
    maxLen: field.display_max_len,
    wrap: field.display_wrap,
  })
}

/** Extra CSS class for wrapped cells (multi-line). Any field type can be
 *  displayed as text, so wrapping applies to everything except boolean
 *  (which renders as pills). */
export function wrapCellClass(field: { dtype?: string; display_wrap?: boolean }): string {
  return field.dtype !== 'boolean' && field.display_wrap ? ' data-preview-table__wrap' : ''
}

// ── Numeric extras: unit abbreviation + negative style ───────────────────────

export const NUMERIC_UNITS = [
  { id: 'none', label: '无' },
  { id: 'k', label: '千 (K)' },
  { id: 'm', label: '百万 (M)' },
  { id: 'b', label: '十亿 (B)' },
] as const

export const NEGATIVE_STYLES = [
  { id: 'minus', label: '-123' },
  { id: 'parens', label: '(123)' },
] as const

const UNIT_INFO: Record<string, { divisor: number; suffix: string }> = {
  none: { divisor: 1, suffix: '' },
  k: { divisor: 1e3, suffix: 'K' },
  m: { divisor: 1e6, suffix: 'M' },
  b: { divisor: 1e9, suffix: 'B' },
}

/** Apply unit abbreviation (12,812,979 → 12.8M) and/or parens negative style
 * to an already-formatted numeric string. Percent values keep the raw style. */
export function applyNumericDisplay(
  formatted: string,
  opts: { unit?: string; negative?: string; decimals?: number; format?: string },
): string {
  let out = formatted
  const unit = opts.format === 'percent' ? 'none' : (opts.unit ?? 'none')
  if (unit !== 'none') {
    const n = Number(out.replace(/,/g, ''))
    if (!Number.isNaN(n)) {
      const info = UNIT_INFO[unit] ?? UNIT_INFO.none
      const scaled = n / info.divisor
      const dec = opts.decimals != null && opts.decimals >= 0 ? opts.decimals : 1
      out = scaled.toLocaleString('en-US', {
        minimumFractionDigits: 0,
        maximumFractionDigits: dec,
      })
      out += info.suffix
    }
  }
  if (opts.negative === 'parens' && out.startsWith('-')) {
    out = '(' + out.slice(1) + ')'
  }
  return out
}

// ── Date display presets ─────────────────────────────────────────────────────

export const DATE_FORMAT_PRESETS = [
  { id: 'iso', label: '2026-08-19' },
  { id: 'cn', label: '2026年8月19日' },
  { id: 'us', label: '08/19/2026' },
  { id: 'short', label: '8月19日' },
  { id: 'datetime', label: '2026-08-19 15:30' },
  { id: 'time', label: '15:30:24' },
] as const

function isDateDtype(dtype?: string): boolean {
  return dtype === 'date' || dtype === 'time' || dtype === 'timestamp'
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** Parse "YYYY-MM-DD[ HH:mm[:ss]]", "YYYY/MM/DD", or a bare time "HH:mm[:ss]"
 * into a LOCAL Date (avoids the UTC day-shift of `new Date("2026-08-19")`). */
function parseDateValue(value: unknown): Date | null {
  const s = String(value).trim()
  const dt = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/)
  if (dt) {
    return new Date(+dt[1], +dt[2] - 1, +dt[3], +(dt[4] ?? 0), +(dt[5] ?? 0), +(dt[6] ?? 0))
  }
  const t = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/)
  if (t) return new Date(1970, 0, 1, +t[1], +t[2], +(t[3] ?? 0))
  // Epoch 数字：13 位 = 毫秒，10 位 = 秒（如 1787153424000000）。
  // 这类值来自数字时间列，按时间语义解析（此前 `new Date(字符串)` 解析失败，
  // 导致日期显示格式不生效、原样显示数字）。
  if (/^\d{10,16}$/.test(s)) {
    const n = Number(s)
    if (Number.isFinite(n)) {
      const ms = s.length === 10 ? n * 1000 : n
      const d = new Date(ms)
      if (!Number.isNaN(d.getTime()) && d.getFullYear() > 1900 && d.getFullYear() < 2200) {
        return d
      }
    }
  }
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d
}

/** Format a date/time cell per the display preset (iso is the default).
 *  A value with NO date part (pure time like "15:30:24") always renders as a
 *  time — it carries no date information, so a date preset must never show
 *  "1970-01-01". */
export function formatDateCell(value: unknown, preset?: string): string {
  const raw = String(value).trim()
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(raw)) {
    const d = parseDateValue(raw)
    if (d) {
      return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
    }
  }
  const d = parseDateValue(value)
  if (!d) return raw
  switch (preset) {
    case 'cn':
      return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
    case 'us':
      return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}/${d.getFullYear()}`
    case 'short':
      return `${d.getMonth() + 1}月${d.getDate()}日`
    case 'datetime':
      return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
    case 'time':
      return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
    case 'iso':
    default:
      return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
  }
}

// ── Boolean display styles ───────────────────────────────────────────────────

export const BOOLEAN_STYLES = [
  { id: 'yesno', label: '是 / 否' },
  { id: 'check', label: '✓ / ✗' },
  { id: 'truefalse', label: 'True / False' },
  { id: 'binary', label: '1 / 0' },
  { id: 'custom', label: '自定义' },
] as const

function toBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (value === 1 || value === '1') return true
  if (value === 0 || value === '0') return false
  const s = String(value).trim().toLowerCase()
  if (s === 'true' || s === 'yes' || s === 'y' || s === '是' || s === '对') return true
  if (s === 'false' || s === 'no' || s === 'n' || s === '否' || s === '错') return false
  return Boolean(value)
}

/** Format a boolean cell per the display style (custom texts win when set). */
export function formatBoolean(
  value: unknown,
  style?: string,
  trueText?: string,
  falseText?: string,
): string {
  const b = toBool(value)
  switch (style) {
    case 'check':
      return b ? '✓' : '✗'
    case 'truefalse':
      return b ? 'True' : 'False'
    case 'binary':
      return b ? '1' : '0'
    case 'custom':
      return b ? trueText || '是' : falseText || '否'
    case 'yesno':
    default:
      return b ? '是' : '否'
  }
}

/** 统计数值格式化：固定两位小数、不使用千分位（统计数据不套用特殊格式）。 */
export function fmtNum(v: number): string {
  return v.toLocaleString('en-US', {
    useGrouping: false,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

/** 数值范围值：可解析为数字时按统计格式显示（如 12000 → 12000.00）。 */
export function fmtRangeVal(v: string): string {
  const n = Number(v)
  return Number.isFinite(n) ? fmtNum(n) : v
}
