import { describe, expect, it } from 'vitest'
import { fieldOverridesFromSchema } from './importFieldOverrides'
import type { SchemaField } from '../../lib/fileIngestApi'

/**
 * 插件的查询与报表导入提交给后端的字段 override。
 *
 * 这条链路曾经只发 `{ordinal, name, dtype}`：用户在第二步用 `FormatEditor` 改的显示格式
 * （千分位 / 百分比 / 对齐 / 单位 / 日期格式 / 布尔样式…）**整包被丢掉**，看起来能配、实际不生效。
 * 这里钉住两件事：改过的都发出去；**没碰过的列一个键都不发**（否则会覆盖掉后端的推断）。
 */
describe('fieldOverridesFromSchema', () => {
  it('只带 ordinal / name / dtype 的列：显示格式一个键都不发（后端推断照旧生效）', () => {
    const schema: SchemaField[] = [
      { name: '站点', dtype: 'string', nullable: true },
      { name: 'gmv', dtype: 'decimal', nullable: false },
    ]
    expect(fieldOverridesFromSchema(schema)).toEqual([
      { ordinal: 0, name: '站点', dtype: 'string' },
      { ordinal: 1, name: 'gmv', dtype: 'decimal' },
    ])
  })

  it('改过的列：display_* 原样发出去（改格式才真的能存下来）', () => {
    const schema: SchemaField[] = [
      {
        name: 'gmv',
        dtype: 'decimal',
        nullable: true,
        display_format: 'thousands',
        display_decimals: 2,
        display_thousands: true,
        display_align: 'right',
        display_unit: 'k',
        display_negative: 'parens',
        display_max_len: 12,
        display_as_text: false,
      },
      {
        name: 'paid_at',
        dtype: 'date',
        nullable: true,
        display_date_format: 'cn',
        display_valign: 'center',
      },
      {
        name: '是否有效',
        dtype: 'boolean',
        nullable: true,
        display_boolean_style: 'custom',
        display_boolean_true: '有效',
        display_boolean_false: '无效',
        display_prefix: '【',
        display_suffix: '】',
        display_wrap: true,
        null_display: '空',
      },
    ]
    expect(fieldOverridesFromSchema(schema)).toEqual([
      {
        ordinal: 0,
        name: 'gmv',
        dtype: 'decimal',
        display_format: 'thousands',
        display_decimals: 2,
        display_thousands: true,
        display_align: 'right',
        display_unit: 'k',
        display_negative: 'parens',
        display_max_len: 12,
        display_as_text: false,
      },
      {
        ordinal: 1,
        name: 'paid_at',
        dtype: 'date',
        display_date_format: 'cn',
        display_valign: 'center',
      },
      {
        ordinal: 2,
        name: '是否有效',
        dtype: 'boolean',
        display_boolean_style: 'custom',
        display_boolean_true: '有效',
        display_boolean_false: '无效',
        display_prefix: '【',
        display_suffix: '】',
        display_wrap: true,
        null_display: '空',
      },
    ])
  })

  it('空表就是空数组（不凭空造 override）', () => {
    expect(fieldOverridesFromSchema([])).toEqual([])
  })
})
