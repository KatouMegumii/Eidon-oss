import { useEffect, useMemo, useState } from 'react'
import type { DisplayFormat } from '../../lib/datasetApi'
import type { FieldFormatValue } from '../../lib/fieldFormat'
import {
  applyNumericDisplay,
  applyTextDisplay,
  BOOLEAN_STYLES,
  DATE_FORMAT_PRESETS,
  displayCellValue,
  formatBoolean,
  formatCell,
  formatDateCell,
  NEGATIVE_STYLES,
  nullDisplayText,
  NUMERIC_UNITS,
  resolveAlign,
  truncateDisplay,
  type DisplayAlign,
  type DisplayValign,
} from '../../lib/displayFormat'
import type { SemanticRole } from '../../lib/datasetApi'
import { isNumericDtype } from '../../lib/displayFormat'
import { DTYPE_LABEL_FULL } from '../../lib/dtypeLabels'
import { DtypeIcon } from '../../components/DtypeIcon'
import { Select } from '../../components/controls/Select'
import { Button } from '../../components/controls/Button'

type Category = 'text' | 'numeric' | 'date' | 'boolean'
type DateSubtype = 'date' | 'time' | 'timestamp'
type NumericFormat = Extract<DisplayFormat, 'plain' | 'thousands' | 'percent'>

const CATEGORIES: { id: Category; label: string }[] = [
  { id: 'text', label: '文本' },
  { id: 'numeric', label: '数值' },
  { id: 'date', label: '日期' },
  { id: 'boolean', label: '布尔' },
]

const NUMERIC_FORMATS: { id: NumericFormat; label: string }[] = [
  { id: 'plain', label: '普通' },
  { id: 'thousands', label: '千分位' },
  { id: 'percent', label: '百分比' },
]

const DATE_SUBTYPES: { id: DateSubtype; label: string }[] = [
  { id: 'date', label: '日期' },
  { id: 'time', label: '时间' },
  { id: 'timestamp', label: '日期 + 时间' },
]

const TYPE_OPTIONS = [
  'string',
  'integer',
  'decimal',
  'float',
  'boolean',
  'date',
  'time',
  'timestamp',
]

/** Common NULL placeholders offered as one-click presets in the generic
 *  settings column (written back into the free-text `null_display`).
 *  "空白" writes an EMPTY string — a truly blank (nothing shown) NULL. */
const NULL_PRESETS: { label: string; value: string }[] = [
  { label: '—', value: '—' },
  { label: '空', value: '空' },
  { label: 'NULL', value: 'NULL' },
  { label: '0', value: '0' },
  { label: '空白', value: '' },
]

/**
 * 格式值的契约住在 `lib/fieldFormat.ts`（它是落库映射的入参，不是组件私产）。
 * 这里 re-export 一次，既有的 `from './FormatEditor'` 不用改。
 */
export type { FieldFormatValue } from '../../lib/fieldFormat'

function categoryOf(dtype: string): Category {
  if (dtype === 'integer' || dtype === 'decimal' || dtype === 'float') return 'numeric'
  if (dtype === 'date' || dtype === 'time' || dtype === 'timestamp') return 'date'
  if (dtype === 'boolean') return 'boolean'
  return 'text'
}

function numericFormatOf(format?: DisplayFormat): NumericFormat {
  if (format === 'thousands') return 'thousands'
  if (format === 'percent') return 'percent'
  return 'plain'
}

function numericPreview(
  format: NumericFormat,
  dec: number,
  unit: string,
  negative: string,
): { value: string; note: string } {
  if (format === 'percent') {
    return { value: (0.12812979 * 100).toFixed(dec) + '%', note: '按百分比显示' }
  }
  const formatted = formatCell('12812979', format, undefined, true, 'integer')
  const value = applyNumericDisplay(formatted, { unit, negative, decimals: dec })
  const note =
    negative === 'parens'
      ? '负数显示为 (1,234)'
      : unit !== 'none'
        ? '数值按单位缩写'
        : format === 'thousands'
          ? '千分位分隔'
          : '普通数值格式'
  return { value, note }
}

/**
 * 数字加减控件：保留 − / + 按钮，**同时可以直接输入**。
 *
 * 之前只能点按钮（用户反馈：小数位数一个一个加太慢）。小数位数与最大显示长度
 * 是同款控件，一起改。输入期间允许清空再输入；合法值（min..max）即时生效，失焦或
 * 回车归一化并夹取范围，Esc 还原；↑/↓ 等同加减一。
 */
function NumberStep({
  value,
  min,
  max,
  label,
  onChange,
}: {
  value: number
  min: number
  max: number
  label: string
  onChange: (next: number) => void
}) {
  const [text, setText] = useState(String(value))
  // 切换字段 / 外部改动时同步（否则会停留在上一个字段的数字上）。
  useEffect(() => {
    setText(String(value))
  }, [value])

  const commit = () => {
    const parsed = Number.parseInt(text, 10)
    const next = Number.isNaN(parsed) ? value : Math.min(max, Math.max(min, parsed))
    setText(String(next))
    if (next !== value) onChange(next)
  }

  return (
    <div className="fmt-editor__step">
      <button
        type="button"
        aria-label={`${label}减一`}
        onClick={() => onChange(Math.max(min, value - 1))}
      >
        −
      </button>
      <input
        className="fmt-editor__step-input"
        value={text}
        inputMode="numeric"
        aria-label={label}
        spellCheck={false}
        onChange={(e) => {
          const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3)
          setText(digits)
          if (digits === '') return
          const n = Number(digits)
          if (n >= min && n <= max) onChange(n)
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
          } else if (e.key === 'Escape') {
            setText(String(value))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            onChange(Math.min(max, value + 1))
          } else if (e.key === 'ArrowDown') {
            e.preventDefault()
            onChange(Math.max(min, value - 1))
          }
        }}
      />
      <button
        type="button"
        aria-label={`${label}加一`}
        onClick={() => onChange(Math.min(max, value + 1))}
      >
        +
      </button>
    </div>
  )
}

/** Infer a sensible default decimal count when a field's `display_decimals`
 *  is "auto" (-1) / unset, so the format editor opens matching the field
 *  instead of a hard-coded 2. Integers → 0; decimal/float → from the sample. */
function inferDecimals(dtype: string, sample: unknown): number {
  if (dtype === 'integer') return 0
  if (sample == null) return 2
  const s = String(sample).trim()
  const dot = s.indexOf('.')
  if (dot < 0) return 2 // decimal/float but an integer-looking sample → keep 2
  const frac = s.slice(dot + 1).replace(/[^0-9]/g, '')
  return Math.min(frac.length || 2, 8)
}

/**
 * 「用途」那一档的本地状态。
 *
 * 为什么单独一个 hook：界面只有两档（维度 / 度量），而库里是三态（`auto` = 没表过态）。
 * `resolve()` 把"用户没动过"翻译回原始值 —— 否则打开看一眼再保存，
 * 就会把推断结果固化成显式值，将来推断规则改好了这批数据也吃不到。
 */
function useRoleChoice(initial: SemanticRole, dtype: string) {
  const [role, setRole] = useState<'dimension' | 'measure'>(
    initial === 'dimension' || initial === 'measure'
      ? initial
      : isNumericDtype(dtype)
        ? 'measure'
        : 'dimension',
  )
  const [touched, setTouched] = useState(false)
  return {
    role,
    pick: (r: 'dimension' | 'measure') => {
      setTouched(true)
      setRole(r)
    },
    resolve: (): SemanticRole => (touched ? role : initial),
  }
}

/**
 * 角色只有**两档**（2026-11-19 用户："用途不要自动这个枚举项，就自动到是度量还是维度，
 * 就直接显示那个就好了"）。
 *
 * 库里仍然存三态：`auto` = 用户没表过态，按 dtype 推断。界面上从不显示「自动」——
 * 直接显示推断出来的那一档；**用户不动它就不写**，于是老数据继续吃得着将来的推断改进。
 */
const ROLE_OPTIONS: { value: 'dimension' | 'measure'; label: string }[] = [
  { value: 'dimension', label: '维度' },
  { value: 'measure', label: '度量' },
]

/**
 * 「字段角色」那一节（维度 / 度量）。
 *
 * 单独一个组件是为了控住 `FormatEditor` 的体积（`functionSize.test` 有 600 行上限，
 * 主函数本来就在边缘）。它自己也确实是一块独立的东西：进不进显示格式的保存链路
 * 都与别处无关。
 */
/** 前缀 / 后缀两格：同一个输入框配方、同一套限制，合成一件省得主函数里抄两遍。 */
function AffixFields({
  prefix,
  suffix,
  onPrefix,
  onSuffix,
}: {
  prefix: string
  suffix: string
  onPrefix: (v: string) => void
  onSuffix: (v: string) => void
}) {
  return (
    <>
      <div className="fmt-editor__field">
        <span className="fmt-editor__field-label">前缀</span>
        <div className="fmt-editor__field-ctl">
          <input
            className="fmt-editor__null-input"
            value={prefix}
            onChange={(e) => onPrefix(e.target.value)}
            placeholder="如 ¥ / ["
            aria-label="前缀"
            spellCheck={false}
            maxLength={32}
          />
        </div>
      </div>
      <div className="fmt-editor__field">
        <span className="fmt-editor__field-label">后缀</span>
        <div className="fmt-editor__field-ctl">
          <input
            className="fmt-editor__null-input"
            value={suffix}
            onChange={(e) => onSuffix(e.target.value)}
            placeholder="如 元 / 件"
            aria-label="后缀"
            spellCheck={false}
            maxLength={32}
          />
        </div>
      </div>
    </>
  )
}

function RoleSection({
  role,
  onChange,
}: {
  role: 'dimension' | 'measure'
  onChange: (r: 'dimension' | 'measure') => void
}) {
  return (
    <section className="fmt-editor__sec">
      <div className="fmt-editor__col-title">字段角色</div>
      {/* 不是显示格式：它决定选择器里排哪一组、默认聚合怎么给。
          界面只给两档，缺省那一档是**推断出来的**（数值 → 度量，其余 → 维度）。 */}
      <div className="fmt-editor__field">
        <span className="fmt-editor__field-label">用途</span>
        <div className="fmt-editor__field-ctl">
          <div className="fmt-editor__role" role="group" aria-label="字段角色">
            {ROLE_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                className={role === o.value ? 'fmt-editor__role-btn is-on' : 'fmt-editor__role-btn'}
                aria-pressed={role === o.value}
                onClick={() => onChange(o.value)}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}

export function FormatEditor({
  fieldName,
  dtype,
  lockDtype = false,
  displayFormat,
  decimals,
  nullDisplay,
  displayAlign,
  displayValign,
  displayMaxLen,
  textPrefix,
  textSuffix,
  textWrap,
  displayUnit,
  displayNegative,
  displayDateFormat,
  displayBooleanStyle,
  displayBooleanTrue,
  displayBooleanFalse,
  displayAsText,
  semanticRole = 'auto',
  sampleValue,
  error,
  busy,
  onSave,
  onCancel,
}: {
  fieldName: string
  dtype: string
  /**
   * 类型不可改（这一列的类型不由用户决定，例如复合数据集的产物类型由那段 SQL 决定）。
   *
   * 传 true 时标题那一栏不给「✎ 编辑字段名称与类型」的入口——否则用户能改，改完却不生效，
   * 那就是"看起来能配、其实配不了"。
   */
  lockDtype?: boolean
  displayFormat?: DisplayFormat
  decimals?: number
  nullDisplay?: string
  displayAlign?: DisplayAlign
  displayValign?: DisplayValign
  displayMaxLen?: number
  textPrefix?: string
  textSuffix?: string
  textWrap?: boolean
  displayUnit?: string
  displayNegative?: string
  displayDateFormat?: string
  displayBooleanStyle?: string
  displayBooleanTrue?: string
  displayBooleanFalse?: string
  displayAsText?: boolean
  /** 角色：auto / dimension / measure。 */
  semanticRole?: SemanticRole
  /** First non-null value of this field — previews with real data. */
  sampleValue?: unknown
  error?: string | null
  busy?: boolean
  onSave: (v: FieldFormatValue) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(fieldName)
  const [editing, setEditing] = useState(false)
  // Display category is a STATE: "text" is ALWAYS selectable (any field can
  // be displayed as plain text), the other categories require the matching
  // dtype. The dtype itself only changes via the edit strip / date subtype.
  const [category, setCategory] = useState<Category>(displayAsText ? 'text' : categoryOf(dtype))
  // Explicitly requested target dtype (null = keep the field's original type).
  const [pendingDtype, setPendingDtype] = useState<string | null>(null)
  const [numericFormat, setNumericFormat] = useState<NumericFormat>(numericFormatOf(displayFormat))
  const [dec, setDec] = useState<number>(
    decimals != null && decimals >= 0 ? Math.min(decimals, 8) : inferDecimals(dtype, sampleValue),
  )
  const [nullText, setNullText] = useState<string>(nullDisplayText(nullDisplay))
  const [align, setAlign] = useState<DisplayAlign>(displayAlign ?? 'auto')
  const [valign, setValign] = useState<DisplayValign>(displayValign ?? 'top')
  const [maxLen, setMaxLen] = useState<number>(
    displayMaxLen != null && displayMaxLen > 0 ? displayMaxLen : 0,
  )
  const [prefix, setPrefix] = useState<string>(textPrefix ?? '')
  const [suffix, setSuffix] = useState<string>(textSuffix ?? '')
  const [wrap, setWrap] = useState<boolean>(textWrap ?? false)
  const [unit, setUnit] = useState<string>(displayUnit ?? 'none')
  const [negative, setNegative] = useState<string>(displayNegative ?? 'minus')
  const [datePreset, setDatePreset] = useState<string>(
    displayDateFormat ?? (dtype === 'time' ? 'time' : dtype === 'timestamp' ? 'datetime' : 'iso'),
  )
  const roleChoice = useRoleChoice(semanticRole, dtype)
  const [boolStyle, setBoolStyle] = useState<string>(displayBooleanStyle ?? 'yesno')
  const [boolTrue, setBoolTrue] = useState<string>(displayBooleanTrue ?? '')
  const [boolFalse, setBoolFalse] = useState<string>(displayBooleanFalse ?? '')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  // The dtype actually submitted on save: the field's original dtype unless
  // the user explicitly requested a different one (edit strip / date subtype).
  const submitDtype = pendingDtype ?? dtype
  const effectiveAlign = resolveAlign(align, submitDtype)

  const applyType = (dt: string) => {
    setPendingDtype(dt)
    // Follow the new dtype's category UNLESS the user explicitly switched to
    // the "text" display mode (category no longer matches the original dtype
    // category — e.g. an integer field shown as text keeps text on retype).
    if (category === categoryOf(dtype)) setCategory(categoryOf(dt))
    // Date subtype linkage: keep a display preset that matches the type —
    // a time value has no date info, a timestamp wants a time-bearing preset.
    if (categoryOf(dt) === 'date') {
      setDatePreset((cur) => {
        if (dt === 'time') return 'time'
        if (dt === 'timestamp') return cur === 'time' || cur === 'datetime' ? cur : 'datetime'
        return cur === 'time' || cur === 'datetime' ? 'iso' : cur
      })
    }
  }

  const typeChanged = submitDtype !== dtype

  // Real-data preview: the FIRST non-null value of this field (when the
  // caller has preview rows); falls back to a static example otherwise.
  const hasSample =
    sampleValue !== undefined && sampleValue !== null && String(sampleValue).trim() !== ''
  const preview = useMemo(() => {
    if (hasSample) {
      return {
        value: displayCellValue(sampleValue, {
          dtype: submitDtype,
          display_format: numericFormat,
          display_decimals: dec,
          display_thousands: numericFormat === 'thousands',
          display_max_len: maxLen,
          display_prefix: prefix,
          display_suffix: suffix,
          display_wrap: wrap,
          display_unit: unit,
          display_negative: negative,
          display_date_format: datePreset,
          display_boolean_style: boolStyle,
          display_boolean_true: boolTrue,
          display_boolean_false: boolFalse,
          display_as_text: category === 'text',
        }),
        note: '',
      }
    }
    if (category === 'numeric') return numericPreview(numericFormat, dec, unit, negative)
    if (category === 'date') {
      return { value: formatDateCell('2026-08-19 15:30:24', datePreset), note: '' }
    }
    if (category === 'boolean') {
      return {
        value: formatBoolean(true, boolStyle, boolTrue, boolFalse),
        note: '',
      }
    }
    return {
      value: applyTextDisplay('华东地区', { prefix, suffix, maxLen, wrap }),
      note: wrap ? '自动换行，完整显示' : maxLen > 0 ? `超过 ${maxLen} 字符截断` : '',
    }
  }, [
    hasSample,
    sampleValue,
    category,
    submitDtype,
    numericFormat,
    dec,
    prefix,
    suffix,
    maxLen,
    wrap,
    unit,
    negative,
    datePreset,
    boolStyle,
    boolTrue,
    boolFalse,
  ])

  const save = () => {
    onSave({
      name: name.trim() || fieldName,
      dtype: submitDtype,
      display_format: category === 'numeric' ? numericFormat : 'plain',
      decimals: category === 'numeric' ? dec : -1,
      null_display: nullText,
      display_align: align,
      display_valign: valign,
      display_max_len: maxLen,
      display_prefix: prefix,
      display_suffix: suffix,
      display_wrap: wrap,
      display_unit: unit,
      display_negative: negative,
      display_date_format: datePreset,
      display_boolean_style: boolStyle,
      display_boolean_true: boolTrue,
      display_boolean_false: boolFalse,
      display_as_text: category === 'text',
      semantic_role: roleChoice.resolve(),
    })
  }

  return (
    <div className="fmt-editor">
      {/* Header */}
      <div className="fmt-editor__hd">
        <span className="fmt-editor__ico">
          <DtypeIcon dtype={submitDtype} />
        </span>
        <div className="fmt-editor__title">
          {editing ? (
            <div className="fmt-editor__edit-strip">
              <input
                className="fmt-editor__name-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-label="字段名称"
                autoFocus
                spellCheck={false}
              />
              <Select
                className="fmt-editor__type-select"
                value={submitDtype}
                options={TYPE_OPTIONS.map((t) => ({
                  value: t,
                  label: DTYPE_LABEL_FULL[t as keyof typeof DTYPE_LABEL_FULL] ?? t,
                }))}
                onChange={(v) => applyType(v)}
                ariaLabel="字段类型"
              />
            </div>
          ) : (
            <div className="fmt-editor__title-row">
              <span className="fmt-editor__field-name">{name}</span>
              <span className="fmt-editor__field-type">
                {DTYPE_LABEL_FULL[submitDtype as keyof typeof DTYPE_LABEL_FULL] ?? submitDtype}
              </span>
              {!lockDtype && (
                <button
                  type="button"
                  className="fmt-editor__edit"
                  title="编辑字段名称与类型"
                  aria-label="编辑字段名称与类型"
                  onClick={() => setEditing(true)}
                >
                  ✎
                </button>
              )}
            </div>
          )}
        </div>
        <button type="button" className="fmt-editor__close" onClick={onCancel} aria-label="关闭">
          ×
        </button>
      </div>

      {/* macOS settings style: category sidebar (left) + form rows (right) */}
      <div className="fmt-editor__body">
        {/* Left: category list — "text" is always available (any field can be
         *  displayed as plain text); other categories require the dtype. */}
        <div className="fmt-editor__side">
          {CATEGORIES.map((c) => {
            const isCurrent = c.id === category
            const locked = c.id !== 'text' && c.id !== categoryOf(submitDtype)
            return (
              <button
                key={c.id}
                type="button"
                className={
                  isCurrent
                    ? 'fmt-editor__cat fmt-editor__cat--on'
                    : locked
                      ? 'fmt-editor__cat fmt-editor__cat--locked'
                      : 'fmt-editor__cat'
                }
                disabled={locked}
                title={
                  locked
                    ? `当前字段类型为「${DTYPE_LABEL_FULL[submitDtype as keyof typeof DTYPE_LABEL_FULL] ?? submitDtype}」，如需使用${c.label}格式请先在 ✎ 中修改字段类型`
                    : undefined
                }
                onClick={() => setCategory(c.id)}
              >
                {c.label}
              </button>
            )
          })}
        </div>

        {/* Right: generic settings → per-category settings → preview */}
        <div className="fmt-editor__content">
          <RoleSection role={roleChoice.role} onChange={roleChoice.pick} />

          <section className="fmt-editor__sec">
            <div className="fmt-editor__col-title">通用设置</div>
            <div className="fmt-editor__field">
              <span className="fmt-editor__field-label">空值展示</span>
              <div className="fmt-editor__field-ctl">
                <input
                  className="fmt-editor__null-input"
                  value={nullText}
                  onChange={(e) => setNullText(e.target.value)}
                  placeholder="-"
                  aria-label="空值展示"
                  spellCheck={false}
                  maxLength={32}
                />
                <div className="fmt-editor__null-presets" aria-label="空值预设">
                  {NULL_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      className={
                        nullText === p.value
                          ? 'fmt-editor__null-chip fmt-editor__null-chip--on'
                          : 'fmt-editor__null-chip'
                      }
                      onClick={() => setNullText(p.value)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <AffixFields
              prefix={prefix}
              suffix={suffix}
              onPrefix={setPrefix}
              onSuffix={setSuffix}
            />
            <div className="fmt-editor__field">
              <span className="fmt-editor__field-label">水平对齐</span>
              <div className="fmt-editor__field-ctl">
                <Select
                  className="fmt-editor__select"
                  value={align}
                  options={[
                    { value: 'auto', label: '自动' },
                    { value: 'left', label: '左对齐' },
                    { value: 'center', label: '居中' },
                    { value: 'right', label: '右对齐' },
                  ]}
                  onChange={(v) => setAlign(v as DisplayAlign)}
                  ariaLabel="水平对齐"
                />
              </div>
            </div>
            <div className="fmt-editor__field">
              <span className="fmt-editor__field-label">垂直对齐</span>
              <div className="fmt-editor__field-ctl">
                <Select
                  className="fmt-editor__select"
                  value={valign}
                  options={[
                    { value: 'top', label: '顶部' },
                    { value: 'center', label: '居中' },
                    { value: 'bottom', label: '底部' },
                  ]}
                  onChange={(v) => setValign(v as DisplayValign)}
                  ariaLabel="垂直对齐"
                  title="换行后单元格内容在行内的上下位置"
                />
              </div>
            </div>
            <div className="fmt-editor__field">
              <span className="fmt-editor__field-label">换行方式</span>
              <div className="fmt-editor__field-ctl">
                <div className="fmt-editor__seg">
                  <button
                    type="button"
                    className={
                      !wrap ? 'fmt-editor__seg-btn fmt-editor__seg-btn--on' : 'fmt-editor__seg-btn'
                    }
                    onClick={() => setWrap(false)}
                  >
                    单行截断
                  </button>
                  <button
                    type="button"
                    className={
                      wrap ? 'fmt-editor__seg-btn fmt-editor__seg-btn--on' : 'fmt-editor__seg-btn'
                    }
                    onClick={() => setWrap(true)}
                  >
                    自动换行
                  </button>
                </div>
              </div>
            </div>
            <div className="fmt-editor__field">
              <span className="fmt-editor__field-label">最大显示长度</span>
              <div className="fmt-editor__field-ctl">
                <NumberStep
                  value={maxLen}
                  min={0}
                  max={200}
                  label="最大显示长度"
                  onChange={setMaxLen}
                />
                {maxLen === 0 && <span className="fmt-editor__step-hint">不限</span>}
              </div>
            </div>
          </section>

          <section className="fmt-editor__sec">
            <div className="fmt-editor__col-title">
              {category === 'numeric'
                ? '数值格式'
                : category === 'date'
                  ? '日期显示'
                  : category === 'boolean'
                    ? '布尔值显示方式'
                    : '文本显示'}
            </div>
            {category === 'numeric' && (
              <>
                <div className="fmt-editor__field">
                  <span className="fmt-editor__field-label">格式类型</span>
                  <div className="fmt-editor__field-ctl">
                    <Select
                      className="fmt-editor__select"
                      value={numericFormat}
                      options={NUMERIC_FORMATS.map((o) => ({ value: o.id, label: o.label }))}
                      onChange={(v) => setNumericFormat(v as NumericFormat)}
                      ariaLabel="格式类型"
                    />
                  </div>
                </div>
                <div className="fmt-editor__field">
                  <span className="fmt-editor__field-label">小数位数</span>
                  <div className="fmt-editor__field-ctl">
                    <NumberStep value={dec} min={0} max={8} label="小数位数" onChange={setDec} />
                  </div>
                </div>
                <div className="fmt-editor__field">
                  <span className="fmt-editor__field-label">显示单位</span>
                  <div className="fmt-editor__field-ctl">
                    <Select
                      className="fmt-editor__select"
                      value={unit}
                      options={NUMERIC_UNITS.map((o) => ({ value: o.id, label: o.label }))}
                      onChange={(v) => setUnit(v)}
                      ariaLabel="显示单位"
                    />
                  </div>
                </div>
                <div className="fmt-editor__field">
                  <span className="fmt-editor__field-label">负数格式</span>
                  <div className="fmt-editor__field-ctl">
                    <div className="fmt-editor__seg">
                      {NEGATIVE_STYLES.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          className={
                            negative === n.id
                              ? 'fmt-editor__seg-btn fmt-editor__seg-btn--on'
                              : 'fmt-editor__seg-btn'
                          }
                          onClick={() => setNegative(n.id)}
                        >
                          {n.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}
            {category === 'date' && (
              <>
                <div className="fmt-editor__field">
                  <span className="fmt-editor__field-label">类型</span>
                  <div className="fmt-editor__field-ctl">
                    <Select
                      className="fmt-editor__select"
                      value={submitDtype}
                      options={DATE_SUBTYPES.map((o) => ({ value: o.id, label: o.label }))}
                      onChange={(v) => applyType(v)}
                      ariaLabel="日期类型"
                    />
                  </div>
                </div>
                <div className="fmt-editor__field">
                  <span className="fmt-editor__field-label">显示格式</span>
                  <div className="fmt-editor__field-ctl">
                    <Select
                      className="fmt-editor__select"
                      value={datePreset}
                      options={DATE_FORMAT_PRESETS.map((o) => ({ value: o.id, label: o.label }))}
                      onChange={(v) => setDatePreset(v)}
                      ariaLabel="显示格式"
                    />
                  </div>
                </div>
              </>
            )}
            {category === 'text' && (
              <p className="fmt-editor__hint">
                以文本方式显示：值按原始内容渲染（不套用数字/日期/布尔格式）。换行方式、前缀/后缀等通用设置在左侧。
              </p>
            )}
            {category === 'boolean' && (
              <>
                <div className="fmt-editor__field">
                  <span className="fmt-editor__field-label">显示样式</span>
                  <div className="fmt-editor__field-ctl">
                    <Select
                      className="fmt-editor__select"
                      value={boolStyle}
                      options={BOOLEAN_STYLES.map((o) => ({ value: o.id, label: o.label }))}
                      onChange={(v) => setBoolStyle(v)}
                      ariaLabel="显示样式"
                    />
                  </div>
                </div>
                {boolStyle === 'custom' && (
                  <>
                    <div className="fmt-editor__field">
                      <span className="fmt-editor__field-label">为真显示</span>
                      <div className="fmt-editor__field-ctl">
                        <input
                          className="fmt-editor__text-input"
                          value={boolTrue}
                          onChange={(e) => setBoolTrue(e.target.value)}
                          placeholder="如 通过 / 是"
                          aria-label="为真显示"
                          spellCheck={false}
                          maxLength={16}
                        />
                      </div>
                    </div>
                    <div className="fmt-editor__field">
                      <span className="fmt-editor__field-label">为假显示</span>
                      <div className="fmt-editor__field-ctl">
                        <input
                          className="fmt-editor__text-input"
                          value={boolFalse}
                          onChange={(e) => setBoolFalse(e.target.value)}
                          placeholder="如 未通过 / 否"
                          aria-label="为假显示"
                          spellCheck={false}
                          maxLength={16}
                        />
                      </div>
                    </div>
                  </>
                )}
              </>
            )}
          </section>

          <section className="fmt-editor__sec">
            <div className="fmt-editor__col-title">预览</div>
            <div
              className={`fmt-editor__preview fmt-editor__preview--align-${effectiveAlign} fmt-editor__preview--valign-${valign}`}
            >
              {category === 'boolean' && !hasSample ? (
                <div className="fmt-editor__bool">
                  <span className="fmt-editor__pill fmt-editor__pill--yes">
                    {formatBoolean(true, boolStyle, boolTrue, boolFalse)}
                  </span>
                  <span className="fmt-editor__pill fmt-editor__pill--no">
                    {formatBoolean(false, boolStyle, boolTrue, boolFalse)}
                  </span>
                </div>
              ) : (
                <div className="fmt-editor__preview-value">
                  {truncateDisplay(preview.value, maxLen)}
                </div>
              )}
              {preview.note && <div className="fmt-editor__note">{preview.note}</div>}
              <div className="fmt-editor__preview-null">
                <span className="fmt-editor__preview-null-label">空值：</span>
                <span className="fmt-editor__preview-null-value">{nullDisplayText(nullText)}</span>
              </div>
            </div>
          </section>
        </div>
      </div>
      {/* Footer */}
      {typeChanged && (
        <p className="fmt-editor__type-note" role="status">
          保存后字段类型将从「
          {DTYPE_LABEL_FULL[dtype as keyof typeof DTYPE_LABEL_FULL] ?? dtype}」改为「
          {DTYPE_LABEL_FULL[submitDtype as keyof typeof DTYPE_LABEL_FULL] ?? submitDtype}」
        </p>
      )}
      {error && <p className="modal-form__error fmt-editor__error">{error}</p>}
      <div className="fmt-editor__footer">
        <span className="fmt-editor__sp" />
        <Button type="button" variant="secondary" onClick={onCancel}>
          取消
        </Button>
        <Button type="button" variant="primary" disabled={busy} onClick={save}>
          {busy ? '保存中…' : '保存'}
        </Button>
      </div>
    </div>
  )
}

/**
 * 一行"可格式化的字段"：`FileSchemaField` / `DatasetField` / 分析字段都带这 18 个键（名字一致）。
 * 用它当入参，5 个调用点就不必各写 18 行 props（每处手抄一遍 = 漏一个键就是"能配不能存"）。
 */
export interface FormattableField {
  name: string
  dtype: string
  display_format?: DisplayFormat
  display_decimals?: number
  null_display?: string
  display_align?: DisplayAlign
  display_valign?: DisplayValign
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
  semantic_role?: SemanticRole
}

/**
 * 调用点用的入口：**传一行字段**即可。
 *
 * 为什么保留 `FormatEditor` 原本那 18 个 props、又加这一层适配器：编辑器内部把这 18 个值都当
 * **初始 state** 用（`useState(displayFormat ?? 'plain')` 等，见上面 800 行），把 props 改名会动到
 * 每一处内部引用；而"18 个 props 的负担"实际痛在**5 个调用点各抄一遍**——这一层把负担收到一处，
 * 编辑器的行为与内部实现零改动（它自己的测试也不用动）。
 *
 * 注意这里**顺手做了唯一的字段名/参数名映射**：字段上是 `display_decimals`，编辑器收的是
 * `decimals`；其它 17 个同名。这种"两套名字"正是以前手抄时最容易漏的地方。
 */
export function FormatEditorForField({
  field,
  lockDtype = false,
  sampleValue,
  error = null,
  busy = false,
  onSave,
  onCancel,
}: {
  field: FormattableField
  lockDtype?: boolean
  sampleValue?: unknown
  error?: string | null
  busy?: boolean
  onSave: (v: FieldFormatValue) => void
  onCancel: () => void
}) {
  return (
    <FormatEditor
      fieldName={field.name}
      dtype={field.dtype}
      lockDtype={lockDtype}
      displayFormat={field.display_format}
      decimals={field.display_decimals}
      nullDisplay={field.null_display}
      displayAlign={field.display_align}
      displayValign={field.display_valign}
      displayMaxLen={field.display_max_len}
      textPrefix={field.display_prefix}
      textSuffix={field.display_suffix}
      textWrap={field.display_wrap}
      displayUnit={field.display_unit}
      displayNegative={field.display_negative}
      displayDateFormat={field.display_date_format}
      displayBooleanStyle={field.display_boolean_style}
      displayBooleanTrue={field.display_boolean_true}
      displayBooleanFalse={field.display_boolean_false}
      displayAsText={field.display_as_text}
      semanticRole={field.semantic_role ?? 'auto'}
      sampleValue={sampleValue}
      error={error}
      busy={busy}
      onSave={onSave}
      onCancel={onCancel}
    />
  )
}
