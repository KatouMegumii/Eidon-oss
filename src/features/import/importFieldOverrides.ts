import type { FieldOverride, SchemaField } from '../../lib/fileIngestApi'

/**
 * 把「第二步那一屏」的字段表编成导入用的 `fields` override（按列序号）。
 *
 * 为什么必须有这一份共用实现：查询与报表两类插件向导各自现拼过 `{ordinal, name, dtype}`，
 * 结果**用户在这一屏改的显示格式一个都没发出去**（`FormatEditor` 明明把 display_* 写进了本地
 * schema，提交时被丢掉）——看起来能配、实际不生效。文件/粘贴那条路本来就发全量，这两条补齐即可，
 * 不该再各写一份。
 *
 * 只发**真的设过**的键：没碰过的列不产生 override，后端那套推断（千分位 / 百分比 / 小数位 /
 * 日期预设 / 布尔样式）照旧生效——不能因为我们"顺手填了个默认值"把推断结果覆盖掉。
 */
export function fieldOverridesFromSchema(schema: SchemaField[]): FieldOverride[] {
  return schema.map((f, ordinal) => {
    const override: FieldOverride = { ordinal, name: f.name, dtype: f.dtype }
    if (f.display_format !== undefined) override.display_format = f.display_format
    if (f.display_decimals !== undefined) override.display_decimals = f.display_decimals
    if (f.display_thousands !== undefined) override.display_thousands = f.display_thousands
    if (f.null_display !== undefined) override.null_display = f.null_display
    if (f.display_align !== undefined) override.display_align = f.display_align
    if (f.display_valign !== undefined) override.display_valign = f.display_valign
    if (f.display_max_len !== undefined) override.display_max_len = f.display_max_len
    if (f.display_prefix !== undefined) override.display_prefix = f.display_prefix
    if (f.display_suffix !== undefined) override.display_suffix = f.display_suffix
    if (f.display_wrap !== undefined) override.display_wrap = f.display_wrap
    if (f.display_unit !== undefined) override.display_unit = f.display_unit
    if (f.display_negative !== undefined) override.display_negative = f.display_negative
    if (f.display_date_format !== undefined) override.display_date_format = f.display_date_format
    if (f.display_boolean_style !== undefined)
      override.display_boolean_style = f.display_boolean_style
    if (f.display_boolean_true !== undefined) override.display_boolean_true = f.display_boolean_true
    if (f.display_boolean_false !== undefined)
      override.display_boolean_false = f.display_boolean_false
    if (f.display_as_text !== undefined) override.display_as_text = f.display_as_text
    // 角色同上：没选过（undefined）就不发，让后端按 dtype 推断 —— 顺手填个 'auto'
    // 虽然等价，但会把"用户没表态"变成"用户选了自动"，将来推断规则变化时行为会不一样。
    if (f.semantic_role !== undefined) override.semantic_role = f.semantic_role
    return override
  })
}
