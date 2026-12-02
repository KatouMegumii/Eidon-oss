/**
 * 数据集**字段**编辑的纯逻辑（2026-11-20 续 agent 工具面）。
 *
 * 从 `datasetEdit` 拆出来：数据集本身（改名 / 归档 / 挂项目）与字段（名字 / 类型 /
 * 显隐 / 角色 / 显示格式）是两件事，混在一个文件里两边都不好读。
 *
 * 显示格式那一块尤其要小心：`set_dataset_field_display_config` 是**整份**写回，
 * 后端 serde 默认值会把没给的键打成默认 —— 所以这里先把当前字段摊成整份、再盖补丁。
 */
import type { DatasetField, FieldDisplayConfig, SemanticRole } from '../datasetApi'
import type { DisplayAlign, DisplayValign } from '../displayFormat'

export const FIELD_DTYPES = [
  'string',
  'integer',
  'decimal',
  'float',
  'boolean',
  'json',
  'date',
  'time',
  'timestamp',
  'unknown',
] as const

export const FIELD_ROLES: SemanticRole[] = ['auto', 'dimension', 'measure']

export const DISPLAY_FORMATS = ['plain', 'thousands', 'percent', 'scientific'] as const
export const DISPLAY_ALIGNS: DisplayAlign[] = ['auto', 'left', 'center', 'right']
export const DISPLAY_VALIGNS: DisplayValign[] = ['top', 'center', 'bottom']
export const DISPLAY_UNITS = ['none', 'k', 'm', 'b'] as const
export const DISPLAY_NEGATIVES = ['minus', 'parens'] as const
export const DISPLAY_DATES = ['iso', 'cn', 'us', 'short', 'datetime', 'time'] as const
export const DISPLAY_BOOLEANS = ['yesno', 'check', 'truefalse', 'binary', 'custom'] as const

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function fail(message: string): never {
  throw new Error(message)
}

const asString = (v: unknown): string => (typeof v === 'string' ? v : '')

/* ── 编辑字段 ─────────────────────────────────────────────────────────── */

/** 字段显示格式的**扁平补丁**（只写要改的键）。 */
export interface DisplayPatch {
  format?: (typeof DISPLAY_FORMATS)[number]
  decimals?: number
  thousands?: boolean
  null_display?: string
  align?: DisplayAlign
  valign?: DisplayValign
  max_len?: number
  prefix?: string
  suffix?: string
  wrap?: boolean
  unit?: (typeof DISPLAY_UNITS)[number]
  negative?: (typeof DISPLAY_NEGATIVES)[number]
  date_format?: (typeof DISPLAY_DATES)[number]
  boolean_style?: (typeof DISPLAY_BOOLEANS)[number]
  boolean_true?: string
  boolean_false?: string
  as_text?: boolean
}

export interface FieldUpdateInput {
  versionId: string
  field: string
  name: string | null
  dtype: string | null
  visible: boolean | null
  role: SemanticRole | null
  display: DisplayPatch | null
}

/** 显示格式补丁认识的键（未知键拒绝：后端会整份写回，多一个键就是"配了但没生效"）。 */
const DISPLAY_PATCH_KEYS = new Set([
  'format',
  'decimals',
  'thousands',
  'null_display',
  'align',
  'valign',
  'max_len',
  'prefix',
  'suffix',
  'wrap',
  'unit',
  'negative',
  'date_format',
  'boolean_style',
  'boolean_true',
  'boolean_false',
  'as_text',
])

function parseDisplayPatch(raw: unknown): DisplayPatch {
  if (!isRecord(raw)) fail('display 必须是一个对象')
  for (const key of Object.keys(raw)) {
    if (!DISPLAY_PATCH_KEYS.has(key)) fail(`display.${key} 不认识`)
  }
  const out: DisplayPatch = {}
  const enumKey = <K extends keyof DisplayPatch>(
    key: string,
    allowed: readonly string[],
    target: K,
  ): void => {
    const value = raw[key]
    if (value === undefined) return
    if (typeof value !== 'string' || !allowed.includes(value)) {
      fail(`display.${key} 只能是 ${allowed.join(' / ')}`)
    }
    out[target] = value as DisplayPatch[K]
  }
  enumKey('format', DISPLAY_FORMATS, 'format')
  enumKey('align', DISPLAY_ALIGNS, 'align')
  enumKey('valign', DISPLAY_VALIGNS, 'valign')
  enumKey('unit', DISPLAY_UNITS, 'unit')
  enumKey('negative', DISPLAY_NEGATIVES, 'negative')
  enumKey('date_format', DISPLAY_DATES, 'date_format')
  enumKey('boolean_style', DISPLAY_BOOLEANS, 'boolean_style')

  const text = (key: keyof DisplayPatch, max: number): void => {
    const value = raw[key]
    if (value === undefined) return
    if (typeof value !== 'string') fail(`display.${String(key)} 必须是字符串`)
    if ([...value].length > max) fail(`display.${String(key)} 最多 ${max} 个字`)
    out[key] = value as never
  }
  text('null_display', 32)
  text('prefix', 32)
  text('suffix', 32)
  text('boolean_true', 16)
  text('boolean_false', 16)

  const bool = (key: keyof DisplayPatch): void => {
    const value = raw[key]
    if (value === undefined) return
    if (typeof value !== 'boolean') fail(`display.${String(key)} 必须是布尔`)
    out[key] = value as never
  }
  bool('thousands')
  bool('wrap')
  bool('as_text')

  const decimals = raw['decimals']
  if (decimals !== undefined) {
    if (
      typeof decimals !== 'number' ||
      !Number.isInteger(decimals) ||
      decimals < -1 ||
      decimals > 6
    ) {
      fail('display.decimals 必须是 -1（自动）或 0–6 的整数')
    }
    out.decimals = decimals
  }
  const maxLen = raw['max_len']
  if (maxLen !== undefined) {
    if (typeof maxLen !== 'number' || !Number.isInteger(maxLen) || maxLen < 0 || maxLen > 200) {
      fail('display.max_len 必须是 0–200 的整数（0 = 不限制）')
    }
    out.max_len = maxLen
  }
  return out
}

export function parseFieldUpdate(raw: unknown): FieldUpdateInput {
  if (!isRecord(raw)) fail('编辑字段的参数必须是一个对象')
  const versionId = asString(raw['version_id']).trim()
  if (!versionId) fail('缺少 version_id（字段属于某一个 DatasetVersion）')
  const field = asString(raw['field']).trim()
  if (!field) fail('缺少 field（要改的字段名）')

  const nameRaw = raw['name']
  if (nameRaw !== undefined && nameRaw !== null && typeof nameRaw !== 'string') {
    fail('name 必须是字符串')
  }
  const name = typeof nameRaw === 'string' ? nameRaw.trim() : null
  if (name !== null) {
    if (!name) fail('字段新名字不能为空')
    if ([...name].length > 64) fail('字段名最多 64 个字')
  }

  const dtypeRaw = raw['dtype']
  if (dtypeRaw !== undefined && dtypeRaw !== null) {
    if (typeof dtypeRaw !== 'string' || !(FIELD_DTYPES as readonly string[]).includes(dtypeRaw)) {
      fail(`dtype 只能是 ${FIELD_DTYPES.join(' / ')}`)
    }
  }
  const dtype = typeof dtypeRaw === 'string' ? dtypeRaw : null

  const visibleRaw = raw['visible']
  if (visibleRaw !== undefined && typeof visibleRaw !== 'boolean') fail('visible 必须是布尔')
  const visible = typeof visibleRaw === 'boolean' ? visibleRaw : null

  const roleRaw = raw['role']
  if (roleRaw !== undefined && roleRaw !== null) {
    if (typeof roleRaw !== 'string' || !(FIELD_ROLES as readonly string[]).includes(roleRaw)) {
      fail(`role 只能是 ${FIELD_ROLES.join(' / ')}`)
    }
  }
  const role = typeof roleRaw === 'string' ? (roleRaw as SemanticRole) : null

  const display = raw['display'] === undefined ? null : parseDisplayPatch(raw['display'])
  if (name === null && dtype === null && visible === null && role === null && display === null) {
    fail('没有要改的项（可改：name / dtype / visible / role / display）')
  }
  return { versionId, field, name, dtype, visible, role, display }
}

/** 字段当前的显示配置（后端字段行里一定有这 18 个值；老数据缺了就按默认补）。 */
export function displayConfigOfField(field: DatasetField): FieldDisplayConfig {
  return {
    display_format: field.display_format ?? 'plain',
    display_decimals: field.display_decimals ?? -1,
    display_thousands: field.display_thousands ?? true,
    null_display: field.null_display ?? '',
    display_align: field.display_align ?? 'auto',
    display_valign: field.display_valign ?? 'top',
    display_max_len: field.display_max_len ?? 0,
    display_prefix: field.display_prefix ?? '',
    display_suffix: field.display_suffix ?? '',
    display_wrap: field.display_wrap ?? false,
    display_unit: field.display_unit ?? 'none',
    display_negative: field.display_negative ?? 'minus',
    display_date_format: field.display_date_format ?? 'iso',
    display_boolean_style: field.display_boolean_style ?? 'yesno',
    display_boolean_true: field.display_boolean_true ?? '',
    display_boolean_false: field.display_boolean_false ?? '',
    display_as_text: field.display_as_text ?? false,
  }
}

/**
 * 把补丁盖到**当前整份**显示配置上。
 *
 * 必须整份写回：`set_dataset_field_display_config` 的 serde 默认值会把没给的键打成
 * 默认 —— 只发两个键等于把用户以前配的格式全抹掉。
 */
export function mergeDisplayConfig(
  current: FieldDisplayConfig,
  patch: DisplayPatch,
): FieldDisplayConfig {
  const next = { ...current }
  if (patch.format !== undefined) next.display_format = patch.format
  if (patch.decimals !== undefined) next.display_decimals = patch.decimals
  if (patch.thousands !== undefined) next.display_thousands = patch.thousands
  if (patch.null_display !== undefined) next.null_display = patch.null_display
  if (patch.align !== undefined) next.display_align = patch.align
  if (patch.valign !== undefined) next.display_valign = patch.valign
  if (patch.max_len !== undefined) next.display_max_len = patch.max_len
  if (patch.prefix !== undefined) next.display_prefix = patch.prefix
  if (patch.suffix !== undefined) next.display_suffix = patch.suffix
  if (patch.wrap !== undefined) next.display_wrap = patch.wrap
  if (patch.unit !== undefined) next.display_unit = patch.unit
  if (patch.negative !== undefined) next.display_negative = patch.negative
  if (patch.date_format !== undefined) next.display_date_format = patch.date_format
  if (patch.boolean_style !== undefined) next.display_boolean_style = patch.boolean_style
  if (patch.boolean_true !== undefined) next.display_boolean_true = patch.boolean_true
  if (patch.boolean_false !== undefined) next.display_boolean_false = patch.boolean_false
  if (patch.as_text !== undefined) next.display_as_text = patch.as_text
  return next
}

export function describeFieldUpdate(input: FieldUpdateInput): string {
  const parts: string[] = []
  if (input.name) parts.push(`改名为「${input.name}」`)
  if (input.dtype) parts.push(`类型改成 ${input.dtype}`)
  if (input.visible !== null) parts.push(input.visible ? '显示' : '隐藏')
  if (input.role) parts.push(`角色 ${input.role}`)
  if (input.display) parts.push(`显示格式 ${Object.keys(input.display).length} 项`)
  return `改字段「${input.field}」：${parts.join('；')}`
}
