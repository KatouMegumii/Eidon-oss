import { describe, it, expect } from 'vitest'
import { displayConfigOf, fieldPatchOf, schemaFieldOf } from './fieldFormat'
import type { FieldFormatValue } from './fieldFormat'

/** 一份"什么都改过"的格式值：用来钉住**一个键都不许漏**。 */
const V: FieldFormatValue = {
  name: '金额_改',
  dtype: 'integer',
  display_format: 'thousands',
  decimals: 2,
  null_display: '（空）',
  display_align: 'right',
  display_valign: 'bottom',
  display_max_len: 12,
  display_prefix: '¥',
  display_suffix: ' 元',
  display_wrap: true,
  display_unit: 'k',
  display_negative: 'parens',
  display_date_format: 'cn',
  display_boolean_style: 'check',
  display_boolean_true: '是',
  display_boolean_false: '否',
  display_as_text: true,
  semantic_role: 'dimension',
}

describe('fieldFormat：格式编辑器 → 落库键的唯一映射', () => {
  it('17 个显示格式键一个都不漏（原来 6 处各手抄一遍，漏一个就"能配不能存"）', () => {
    const c = displayConfigOf(V)
    expect(c).toEqual({
      display_format: 'thousands',
      display_decimals: 2,
      display_thousands: true,
      null_display: '（空）',
      display_align: 'right',
      display_valign: 'bottom',
      display_max_len: 12,
      display_prefix: '¥',
      display_suffix: ' 元',
      display_wrap: true,
      display_unit: 'k',
      display_negative: 'parens',
      display_date_format: 'cn',
      display_boolean_style: 'check',
      display_boolean_true: '是',
      display_boolean_false: '否',
      display_as_text: true,
    })
    // 键数固定：加字段时这条会红，提醒"别只改一处"
    expect(Object.keys(c)).toHaveLength(17)
  })

  it('千分位与 display_format 是同一件事（不许漂移）', () => {
    expect(displayConfigOf({ ...V, display_format: 'plain' }).display_thousands).toBe(false)
    expect(displayConfigOf({ ...V, display_format: 'percent' }).display_thousands).toBe(false)
    expect(displayConfigOf({ ...V, display_format: 'thousands' }).display_thousands).toBe(true)
  })

  it('fieldPatchOf 连改名与类型一起（扁平一层）', () => {
    const p = fieldPatchOf(V)
    expect(p.name).toBe('金额_改')
    expect(p.dtype).toBe('integer')
    expect(p.display_max_len).toBe(12) // 显示格式那些键是平铺的，不再套一层
  })

  it('schemaFieldOf 把补丁盖到一行上，其它键保留', () => {
    const f = { name: '金额', dtype: 'string', ordinal: 3, nullable: true }
    expect(schemaFieldOf(f, V)).toEqual({
      name: '金额_改',
      dtype: 'integer',
      ordinal: 3,
      nullable: true,
      // 角色**跟着字段补丁走**（导入向导要靠它把用户选的维度/度量发出去），
      // 但它不属于「显示配置」——`displayConfigOf` 里没有它。
      semantic_role: 'dimension',
      ...displayConfigOf(V),
    })
  })

  it('角色不进 displayConfigOf：它不是显示格式，有自己的命令', () => {
    expect(displayConfigOf(V)).not.toHaveProperty('semantic_role')
    expect(fieldPatchOf(V)).toHaveProperty('semantic_role', 'dimension')
  })
})
