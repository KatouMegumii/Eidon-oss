import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FormatEditor, type FieldFormatValue } from './FormatEditor'

/** 自定义 `Select` 的选中方式：点开触发器 → 点选项（原生 `selectOptions` 不适用）。 */
async function pickSelect(name: string, option: string | RegExp) {
  await userEvent.click(screen.getByRole('button', { name }))
  await userEvent.click(screen.getByRole('option', { name: option }))
}

function setup(props: Partial<Parameters<typeof FormatEditor>[0]> = {}) {
  const onSave = vi.fn<(v: FieldFormatValue) => void>()
  const onCancel = vi.fn()
  render(
    <FormatEditor
      fieldName="销售额"
      dtype="string"
      displayFormat="plain"
      decimals={2}
      nullDisplay="-"
      displayAlign="auto"
      displayMaxLen={0}
      onSave={onSave}
      onCancel={onCancel}
      {...props}
    />,
  )
  return { onSave, onCancel }
}

function typeNote(): HTMLElement | null {
  return screen.queryByText(/保存后字段类型将从/)
}

describe('FormatEditor — category follows dtype (mainstream constraint)', () => {
  it('locks categories that do not match the field dtype', async () => {
    const { onSave } = setup({ dtype: 'string' })

    // A string field only offers the 文本 category — 数值/日期/布尔 are disabled.
    expect(screen.getByRole('button', { name: '数值' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: '日期' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: '布尔' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: '文本' })).toHaveProperty('disabled', false)

    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(onSave.mock.calls[0][0].dtype).toBe('string')
    expect(typeNote()).toBeNull()
  })

  it('keeps the original dtype when nothing was explicitly retyped', async () => {
    const { onSave } = setup({ dtype: 'integer' })
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(onSave.mock.calls[0][0].dtype).toBe('integer')
    expect(typeNote()).toBeNull()
  })

  it('shows a prominent notice and submits the new dtype after an explicit edit-strip pick', async () => {
    const { onSave } = setup({ dtype: 'string' })

    await userEvent.click(screen.getByRole('button', { name: '编辑字段名称与类型' }))
    await pickSelect('字段类型', /小数 Decimal/)

    expect(screen.getByText(/保存后字段类型将从「字符串 String」改为「小数 Decimal」/)).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(onSave.mock.calls[0][0].dtype).toBe('decimal')
  })

  it('retyping in the edit strip switches the category to the new type', async () => {
    setup({ dtype: 'string' })

    // 文本 is the only enabled category before the retype.
    expect(screen.getByRole('button', { name: '日期' })).toHaveProperty('disabled', true)
    await userEvent.click(screen.getByRole('button', { name: '编辑字段名称与类型' }))
    await pickSelect('字段类型', /日期 Date/)

    // After the retype the date panel (type + format selects) is rendered;
    // the 文本 category stays selectable (any field can be displayed as text).
    expect(screen.getByRole('button', { name: '日期类型' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '文本' })).toHaveProperty('disabled', false)
  })

  it('date subtype pick is an explicit type change (date → time)', async () => {
    const { onSave } = setup({ dtype: 'date' })

    await pickSelect('日期类型', '时间')
    expect(screen.getByText(/保存后字段类型将从「日期 Date」改为「时间 Time」/)).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(onSave.mock.calls[0][0].dtype).toBe('time')
  })

  it('a date field cannot browse other categories and keeps its dtype', async () => {
    const { onSave } = setup({ dtype: 'date' })

    expect(screen.getByRole('button', { name: '数值' })).toHaveProperty('disabled', true)

    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(onSave.mock.calls[0][0].dtype).toBe('date')
    expect(typeNote()).toBeNull()
  })
})

describe('FormatEditor — text display settings (prefix / suffix / wrap)', () => {
  it('submits affixes and wrap mode without touching the dtype', async () => {
    const { onSave } = setup({ dtype: 'string' })

    fireEvent.change(screen.getByRole('textbox', { name: '前缀' }), { target: { value: '[' } })
    fireEvent.change(screen.getByRole('textbox', { name: '后缀' }), { target: { value: '件' } })
    await userEvent.click(screen.getByRole('button', { name: '自动换行' }))

    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    const v = onSave.mock.calls[0][0]
    expect(v.display_prefix).toBe('[')
    expect(v.display_suffix).toBe('件')
    expect(v.display_wrap).toBe(true)
    expect(v.dtype).toBe('string')
    expect(typeNote()).toBeNull()
  })

  it('renders the static preview with affixes applied', async () => {
    setup({ dtype: 'string' })

    fireEvent.change(screen.getByRole('textbox', { name: '前缀' }), { target: { value: '[' } })
    fireEvent.change(screen.getByRole('textbox', { name: '后缀' }), { target: { value: ']' } })

    expect(screen.getByText('[华东地区]')).toBeTruthy()
  })

  it('keeps the original prefix/suffix/wrap as initial values', async () => {
    const { onSave } = setup({
      dtype: 'string',
      textPrefix: '[已确认]',
      textSuffix: ' 件',
      textWrap: true,
    })
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    const v = onSave.mock.calls[0][0]
    expect(v.display_prefix).toBe('[已确认]')
    expect(v.display_suffix).toBe(' 件')
    expect(v.display_wrap).toBe(true)
  })
})

describe('FormatEditor — numeric unit / negative / date presets / boolean styles', () => {
  it('numeric: submits display unit and negative style', async () => {
    const { onSave } = setup({ dtype: 'integer' })
    await pickSelect('显示单位', '百万 (M)')
    await userEvent.click(screen.getByRole('button', { name: '(123)' }))
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    const v = onSave.mock.calls[0][0]
    expect(v.display_unit).toBe('m')
    expect(v.display_negative).toBe('parens')
    expect(v.dtype).toBe('integer')
  })

  it('date: submits the display format preset', async () => {
    const { onSave } = setup({ dtype: 'date' })
    await pickSelect('显示格式', '2026年8月19日')
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(onSave.mock.calls[0][0].display_date_format).toBe('cn')
  })

  it('boolean: submits a preset style and custom texts', async () => {
    const { onSave } = setup({ dtype: 'boolean' })
    await pickSelect('显示样式', '✓ / ✗')
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(onSave.mock.calls[0][0].display_boolean_style).toBe('check')

    // Switch to custom: the true/false text inputs appear and are submitted.
    await pickSelect('显示样式', '自定义')
    fireEvent.change(screen.getByRole('textbox', { name: '为真显示' }), {
      target: { value: '通过' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: '为假显示' }), {
      target: { value: '未通过' },
    })
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    const v = onSave.mock.calls[1][0]
    expect(v.display_boolean_style).toBe('custom')
    expect(v.display_boolean_true).toBe('通过')
    expect(v.display_boolean_false).toBe('未通过')
  })

  it('null presets fill the null text and the preview shows a null sample row', async () => {
    setup({ dtype: 'string' })
    await userEvent.click(screen.getByRole('button', { name: 'NULL' }))
    expect(screen.getByLabelText('空值展示')).toHaveValue('NULL')
    expect(screen.getByText('空值：')).toBeTruthy()
    expect(screen.getAllByText('NULL').length).toBeGreaterThan(0)
  })

  it('defaults to a truly blank null display (empty string) when unset', async () => {
    const { onSave } = setup({ dtype: 'string', nullDisplay: '' })

    // The 空白 preset (empty-string value) is selected by default and the
    // null text input is empty — the cell renders nothing, not "-".
    const blankChip = screen.getByRole('button', { name: '空白' })
    expect(blankChip.className).toContain('fmt-editor__null-chip--on')
    expect(screen.getByLabelText('空值展示')).toHaveValue('')

    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(onSave.mock.calls[0][0].null_display).toBe('')
  })
})

describe('FormatEditor — real-data preview (sampleValue)', () => {
  it('previews the field’s first non-null value through the display settings', async () => {
    setup({ dtype: 'integer', sampleValue: 12812979 })

    // With the real sample, switching the unit to M shows 12.8M (not the
    // static example) and the true value is what's rendered.
    await pickSelect('显示单位', '百万 (M)')
    // decimals default 2 → 12.81M (real value scaled, not the static example)
    expect(screen.getByText('12.81M')).toBeTruthy()
  })

  it('formats a real date sample under the selected preset', async () => {
    setup({ dtype: 'date', sampleValue: '2026-03-05' })
    await pickSelect('显示格式', '2026年8月19日')
    expect(screen.getByText('2026年3月5日')).toBeTruthy()
  })

  it('falls back to the static example when there is no sample', () => {
    setup({ dtype: 'integer' })
    // Static fallback: plain value without unit.
    expect(screen.getByText('12812979')).toBeTruthy()
  })

  it('defaults integer decimals to 0 when display_decimals is auto (-1)', () => {
    setup({ dtype: 'integer', sampleValue: 12812979, decimals: -1 })
    // Plain format + 0 decimals → the integer renders without trailing ".00".
    const all = screen.getAllByText('12812979')
    expect(all.length).toBeGreaterThan(0)
    expect(screen.queryByText('12812979.00')).toBeNull()
  })
})

/**
 * 小数位数 / 最大显示长度：以前只能点 − / +（一个一个加太慢，用户反馈）。
 * 现在可以直接输入，按钮保留。
 */
describe('FormatEditor — 数字控件可直接输入', () => {
  const saveValue = async () => {
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
  }

  it('applies a typed decimal count', async () => {
    const { onSave } = setup({ dtype: 'decimal', decimals: 2 })
    const input = screen.getByRole('textbox', { name: '小数位数' })
    await userEvent.clear(input)
    await userEvent.type(input, '5')
    await saveValue()
    expect(onSave.mock.calls[0][0].decimals).toBe(5)
  })

  it('still supports the − / + buttons', async () => {
    const { onSave } = setup({ dtype: 'decimal', decimals: 2 })
    await userEvent.click(screen.getByRole('button', { name: '小数位数加一' }))
    await userEvent.click(screen.getByRole('button', { name: '小数位数加一' }))
    await userEvent.click(screen.getByRole('button', { name: '小数位数减一' }))
    await saveValue()
    expect(onSave.mock.calls[0][0].decimals).toBe(3)
  })

  it('clamps an out-of-range typed value on blur', async () => {
    const { onSave } = setup({ dtype: 'decimal', decimals: 2 })
    const input = screen.getByRole('textbox', { name: '小数位数' })
    await userEvent.clear(input)
    await userEvent.type(input, '9')
    fireEvent.blur(input)
    expect((input as HTMLInputElement).value).toBe('8')
    await saveValue()
    expect(onSave.mock.calls[0][0].decimals).toBe(8)
  })

  it('restores the value on Escape (and does not apply an out-of-range typing)', async () => {
    const { onSave } = setup({ dtype: 'decimal', decimals: 2 })
    const input = screen.getByRole('textbox', { name: '小数位数' })
    await userEvent.clear(input)
    // 「99」超出上限（8），输入期间不生效，只是留在框里。
    await userEvent.type(input, '99')
    expect((input as HTMLInputElement).value).toBe('99')
    await userEvent.keyboard('{Escape}')
    expect((input as HTMLInputElement).value).toBe('2')
    await saveValue()
    expect(onSave.mock.calls[0][0].decimals).toBe(2)
  })

  it('keeps the max-length stepper typeable too', async () => {
    const { onSave } = setup({ dtype: 'string', displayMaxLen: 0 })
    const input = screen.getByRole('textbox', { name: '最大显示长度' })
    // 0 时旁边有「不限」提示
    expect(screen.getByText('不限')).toBeTruthy()
    await userEvent.clear(input)
    await userEvent.type(input, '12')
    await saveValue()
    expect(onSave.mock.calls[0][0].display_max_len).toBe(12)
  })
})
