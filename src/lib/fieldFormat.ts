import type { DatasetField, DisplayFormat, FieldDisplayConfig, SemanticRole } from './datasetApi'
import type { FieldDtype } from './fileIngestApi'
import type { DisplayAlign, DisplayValign } from './displayFormat'

/**
 * 格式编辑器吐出来的值（18 个字段）。
 *
 * 定义放在这里、而不是组件里：它是**落库契约**（[`displayConfigOf`] 的入参），
 * 组件只是它的一个生产者。留在组件里会让 `lib → components` 反向依赖
 * （`src/structure.test.ts` 会拦），也会把"改组件"变成"改数据契约"。
 */
export interface FieldFormatValue {
  name: string
  dtype: string
  display_format: DisplayFormat
  decimals: number
  /** Custom NULL placeholder (free text, e.g. "-", "空白", "NULL"). */
  null_display: string
  /** Display alignment (auto/left/center/right). */
  display_align: DisplayAlign
  /** Display vertical alignment (top/center/bottom). */
  display_valign: DisplayValign
  /** Max display length (0 = no limit). */
  display_max_len: number
  /** Text prefix (display layer only). */
  display_prefix: string
  /** Text suffix (display layer only). */
  display_suffix: string
  /** Text wrap: true = multi-line, false = single line with … truncation. */
  display_wrap: boolean
  /** Numeric unit abbreviation: none/k/m/b. */
  display_unit: string
  /** Negative style: minus/parens. */
  display_negative: string
  /** Date display preset: iso/cn/us/short/datetime/time. */
  display_date_format: string
  /** Boolean display style: yesno/check/truefalse/binary/custom. */
  display_boolean_style: string
  display_boolean_true: string
  display_boolean_false: string
  /** Render the value as plain text regardless of dtype. */
  display_as_text: boolean
  /**
   * 角色：维度 / 度量 / 自动。
   *
   * **不在 `displayConfigOf` 里**：它不是显示格式，有自己的一列和命令
   * （`set_dataset_field_semantic_role`）。但导入向导那条路要它跟着字段覆盖一起发，
   * 所以挂在 `fieldPatchOf` 上。
   */
  semantic_role: SemanticRole
}

/**
 * 「显示格式」那一组键的**唯一映射处**。
 *
 * 为什么要有这个文件：`FieldFormatValue`（格式编辑器吐出来的 18 个字段）到落库那 18 个键
 * （`display_format` / `display_decimals` / … / `display_as_text`）的映射，原来在
 * **6 个地方各手抄了一遍**（导入的四个来源 + 复合向导 + 数据集详情页）。手抄的代价不是"多写几行"，
 * 而是**漏一个键就是"能配不能存"**：界面上配好、保存后重开没了格式，还不报错。
 * 加一个新格式（例如"百分比小数位"）原来要改 6 处，现在只改这里。
 *
 * 三个入口按"要落成什么"分开：
 * - [`displayConfigOf`]：只取显示格式那一组（落进字段配置 / 显示配置接口）；
 * - [`fieldPatchOf`]：连**改名与类型**一起（导入向导里的"字段覆盖"）；
 * - [`schemaFieldOf`]：把补丁盖到一行 schema 字段上（`{ ...f, ...patch }` 的那几处）。
 */
/** 补丁就是字段显示配置本身（`FieldDisplayConfig` 的别名）：类型不再手抄第二遍。 */
export type FieldDisplayConfigPatch = FieldDisplayConfig

/** 格式编辑器的输出 → 落库用的显示配置（**唯一一份**）。 */
export function displayConfigOf(v: FieldFormatValue): FieldDisplayConfigPatch {
  return {
    display_format: v.display_format,
    display_decimals: v.decimals,
    display_thousands: v.display_format === 'thousands',
    null_display: v.null_display,
    display_align: v.display_align,
    display_valign: v.display_valign,
    display_max_len: v.display_max_len,
    display_prefix: v.display_prefix,
    display_suffix: v.display_suffix,
    display_wrap: v.display_wrap,
    display_unit: v.display_unit,
    display_negative: v.display_negative,
    display_date_format: v.display_date_format,
    display_boolean_style: v.display_boolean_style,
    display_boolean_true: v.display_boolean_true,
    display_boolean_false: v.display_boolean_false,
    display_as_text: v.display_as_text,
  }
}

/** 字段级补丁：改名 + 类型 + 显示格式，**扁平成一层**（导入向导里的"字段覆盖"就是扁的）。 */
export function fieldPatchOf(
  v: FieldFormatValue,
): Partial<DatasetField> & { name: string; dtype: FieldDtype } {
  return {
    name: v.name,
    dtype: v.dtype as FieldDtype,
    semantic_role: v.semantic_role,
    ...displayConfigOf(v),
  }
}

/** 把补丁盖到一行 schema/字段上（`{ ...f, ...fieldPatchOf(v) }` 那几处在做的事）。 */
export function schemaFieldOf<T extends { name: string; dtype: string }>(
  f: T,
  v: FieldFormatValue,
): T {
  return { ...f, ...fieldPatchOf(v) } as unknown as T
}
