import { describe, it, expect } from 'vitest'
import {
  applyNumericDisplay,
  applyTextDisplay,
  cleanCell,
  displayCellValue,
  formatBoolean,
  formatCell,
  formatDateCell,
  nullDisplayText,
  resolveAlign,
  resolveValign,
  truncateDisplay,
  valignCellClass,
  wrapCellClass,
  cellText,
} from './displayFormat'

describe('formatCell', () => {
  it('renders plain values as-is', () => {
    expect(formatCell(12812979)).toBe('12812979')
    expect(formatCell('1.5', 'plain')).toBe('1.5')
  })

  it('renders thousands with locale separators', () => {
    expect(formatCell('12812979', 'thousands')).toBe('12,812,979')
    expect(formatCell(1234, 'thousands')).toBe('1,234')
  })

  it('renders percent from stored ratios', () => {
    expect(formatCell('1.0', 'percent')).toBe('100%')
    expect(formatCell('0.397', 'percent')).toBe('39.7%')
    expect(formatCell('0.5', 'percent')).toBe('50%')
  })

  it('keeps raw string when the value is not numeric', () => {
    expect(formatCell('abc', 'thousands')).toBe('abc')
    expect(formatCell('abc', 'percent')).toBe('abc')
  })
})

describe('cleanCell', () => {
  it('strips valid thousands separators for numeric dtypes', () => {
    expect(cleanCell('12,812,979', 'integer')).toBe('12812979')
    expect(cleanCell('1,234', 'integer')).toBe('1234')
    expect(cleanCell('1,234.56', 'decimal')).toBe('1234.56')
  })

  it('converts percent literals to ratios', () => {
    expect(cleanCell('100.0%', 'decimal')).toBe('1')
    expect(cleanCell('39.7%', 'decimal')).toBe('0.397')
    expect(cleanCell('1,234.56%', 'decimal')).toBe('12.3456')
  })

  it('keeps invalid grouping as-is', () => {
    expect(cleanCell('1,23', 'integer')).toBe('1,23')
  })

  it('leaves non-numeric dtypes untouched', () => {
    expect(cleanCell('1,234', 'string')).toBe('1,234')
    expect(cleanCell('100%', 'string')).toBe('100%')
  })
})

describe('formatCell with raw source literals (dtype passed)', () => {
  it('re-renders raw thousands source under any style', () => {
    expect(formatCell('12,812,979', 'thousands', undefined, true, 'integer')).toBe('12,812,979')
    expect(formatCell('12,812,979', 'plain', undefined, true, 'integer')).toBe('12812979')
  })

  it('re-renders raw percent source under any style', () => {
    expect(formatCell('100.0%', 'percent', undefined, true, 'decimal')).toBe('100%')
    expect(formatCell('100.0%', 'plain', undefined, true, 'decimal')).toBe('1')
  })
})

describe('nullDisplayText', () => {
  it('maps legacy dash/blank and defaults to a single dash', () => {
    expect(nullDisplayText('dash')).toBe('-')
    expect(nullDisplayText('blank')).toBe('')
    expect(nullDisplayText(undefined)).toBe('-')
    expect(nullDisplayText('')).toBe('')
    expect(nullDisplayText('NULL')).toBe('NULL')
  })
})

describe('resolveAlign', () => {
  it('prefers explicit alignment and falls back to auto by dtype', () => {
    expect(resolveAlign('center', 'string')).toBe('center')
    expect(resolveAlign('left', 'integer')).toBe('left')
    expect(resolveAlign('auto', 'integer')).toBe('right')
    expect(resolveAlign('auto', 'string')).toBe('left')
    expect(resolveAlign(undefined, 'float')).toBe('right')
  })
})

describe('truncateDisplay', () => {
  it('truncates with ellipsis and leaves short/disabled alone', () => {
    expect(truncateDisplay('华东地区', 2)).toBe('华东…')
    expect(truncateDisplay('华东地区', 10)).toBe('华东地区')
    expect(truncateDisplay('华东地区', 0)).toBe('华东地区')
    expect(truncateDisplay('华东地区', undefined)).toBe('华东地区')
  })
})

describe('applyTextDisplay', () => {
  it('wraps the value with prefix and suffix', () => {
    expect(applyTextDisplay('华东地区', { prefix: '[', suffix: ']' })).toBe('[华东地区]')
    expect(applyTextDisplay('12', { prefix: '', suffix: ' 件' })).toBe('12 件')
  })

  it('truncates the BODY before adding affixes in single-line mode', () => {
    expect(applyTextDisplay('华东地区', { prefix: '[', suffix: ']', maxLen: 2 })).toBe('[华东…]')
  })

  it('keeps the full value in wrap mode (no truncation)', () => {
    expect(
      applyTextDisplay('华东地区很长', { prefix: '[', suffix: ']', maxLen: 2, wrap: true }),
    ).toBe('[华东地区很长]')
  })

  it('caps affixes at 32 chars', () => {
    const long = 'x'.repeat(50)
    expect(applyTextDisplay('值', { prefix: long, suffix: long })).toBe(
      'x'.repeat(32) + '值' + 'x'.repeat(32),
    )
  })
})

describe('displayCellValue / wrapCellClass', () => {
  it('applies text affixes + truncation to string fields', () => {
    const shown = displayCellValue('华东地区', {
      dtype: 'string',
      display_prefix: '[',
      display_suffix: ']',
      display_max_len: 2,
    })
    expect(shown).toBe('[华东…]')
  })

  it('keeps numeric formatting and plain truncation for non-text fields', () => {
    const shown = displayCellValue(12812979, {
      dtype: 'integer',
      display_format: 'thousands',
      display_max_len: 6,
    })
    expect(shown).toBe('12,812…')
  })

  it('marks wrapped cells (any non-boolean type) with the wrap class', () => {
    expect(wrapCellClass({ dtype: 'string', display_wrap: true })).toContain(
      'data-preview-table__wrap',
    )
    expect(wrapCellClass({ dtype: 'integer', display_wrap: true })).toContain(
      'data-preview-table__wrap',
    )
    expect(wrapCellClass({ dtype: 'date', display_wrap: true })).toContain(
      'data-preview-table__wrap',
    )
    expect(wrapCellClass({ dtype: 'string', display_wrap: false })).toBe('')
    expect(wrapCellClass({ dtype: 'boolean', display_wrap: true })).toBe('')
  })

  it('resolves vertical alignment (default top, explicit center/bottom) and builds the valign class', () => {
    expect(resolveValign()).toBe('top')
    expect(resolveValign('center')).toBe('center')
    expect(resolveValign('bottom')).toBe('bottom')
    expect(resolveValign('garbage')).toBe('top')
    expect(valignCellClass(undefined)).toContain('data-preview-table__valign-top')
    expect(valignCellClass('center')).toContain('data-preview-table__valign-center')
    expect(valignCellClass('bottom')).toContain('data-preview-table__valign-bottom')
  })
})

describe('applyNumericDisplay', () => {
  it('abbreviates units (none/k/m/b)', () => {
    expect(applyNumericDisplay('12,812,979', { unit: 'm' })).toBe('12.8M')
    expect(applyNumericDisplay('12,812,979', { unit: 'k' })).toBe('12,813K')
    expect(applyNumericDisplay('12,812,979', { unit: 'b' })).toBe('0B')
    expect(applyNumericDisplay('12,812,979', { unit: 'none' })).toBe('12,812,979')
  })

  it('respects decimals for the scaled value', () => {
    expect(applyNumericDisplay('12812979', { unit: 'm', decimals: 0 })).toBe('13M')
    expect(applyNumericDisplay('12812979', { unit: 'm', decimals: 2 })).toBe('12.81M')
  })

  it('keeps percent values un-scaled', () => {
    expect(applyNumericDisplay('12.8%', { unit: 'm', format: 'percent' })).toBe('12.8%')
  })

  it('applies parens negative style', () => {
    expect(applyNumericDisplay('-1,234', { negative: 'parens' })).toBe('(1,234)')
    expect(applyNumericDisplay('-1,234', { negative: 'minus' })).toBe('-1,234')
  })
})

describe('formatDateCell', () => {
  it('formats ISO dates under each preset', () => {
    expect(formatDateCell('2026-08-19', 'iso')).toBe('2026-08-19')
    expect(formatDateCell('2026-08-19', 'cn')).toBe('2026年8月19日')
    expect(formatDateCell('2026-08-19', 'us')).toBe('08/19/2026')
    expect(formatDateCell('2026-08-19', 'short')).toBe('8月19日')
  })

  it('keeps the time part for datetime/time presets', () => {
    expect(formatDateCell('2026-08-19 15:30:24', 'datetime')).toBe('2026-08-19 15:30')
    expect(formatDateCell('2026-08-19 15:30:24', 'time')).toBe('15:30:24')
    expect(formatDateCell('15:30:24', 'time')).toBe('15:30:24')
  })

  it('passes through unparseable values', () => {
    expect(formatDateCell('not-a-date', 'cn')).toBe('not-a-date')
  })

  it('formats epoch millisecond / second numbers as dates', () => {
    // 1787153424000 ms = 2026-08-19 …（本地时区由测试环境决定，只断言非原样数字）
    expect(formatDateCell('1787153424000', 'datetime')).not.toBe('1787153424000')
    expect(formatDateCell('1787153424000', 'iso')).not.toBe('1787153424000')
    // 10 位秒 → ×1000 毫秒
    expect(formatDateCell('1787153424', 'datetime')).not.toBe('1787153424')
    // 解析出的年月应落在合理范围
    const d = formatDateCell('1787153424000', 'datetime')
    expect(d).toMatch(/^2026-/)
  })
})

describe('formatBoolean', () => {
  it('renders each preset style', () => {
    expect(formatBoolean(true, 'yesno')).toBe('是')
    expect(formatBoolean(false, 'yesno')).toBe('否')
    expect(formatBoolean(true, 'check')).toBe('✓')
    expect(formatBoolean(false, 'check')).toBe('✗')
    expect(formatBoolean(true, 'truefalse')).toBe('True')
    expect(formatBoolean(false, 'binary')).toBe('0')
  })

  it('uses custom texts for the custom style', () => {
    expect(formatBoolean(true, 'custom', '通过', '未通过')).toBe('通过')
    expect(formatBoolean(false, 'custom', '通过', '未通过')).toBe('未通过')
    expect(formatBoolean(true, 'custom', '', '')).toBe('是')
  })

  it('normalizes truthy/falsy literals', () => {
    expect(formatBoolean('1', 'yesno')).toBe('是')
    expect(formatBoolean('0', 'yesno')).toBe('否')
    expect(formatBoolean('true', 'truefalse')).toBe('True')
    expect(formatBoolean('是', 'yesno')).toBe('是')
  })
})

describe('displayCellValue extended branches', () => {
  it('applies unit + negative + affixes to numeric fields', () => {
    const shown = displayCellValue(12812979, {
      dtype: 'integer',
      display_format: 'thousands',
      display_unit: 'm',
      display_negative: 'parens',
      display_prefix: '¥',
    })
    expect(shown).toBe('¥12.8M')
  })

  it('formats date fields with the preset', () => {
    expect(displayCellValue('2026-08-19', { dtype: 'date', display_date_format: 'cn' })).toBe(
      '2026年8月19日',
    )
  })

  it('formats boolean fields with the style', () => {
    expect(
      displayCellValue(true, {
        dtype: 'boolean',
        display_boolean_style: 'custom',
        display_boolean_true: '通过',
        display_boolean_false: '未通过',
      }),
    ).toBe('通过')
  })
})

describe('displayCellValue — display-as-text mode', () => {
  it('renders any dtype as plain text (no numeric/date/boolean formatting)', () => {
    expect(
      displayCellValue(12812979, {
        dtype: 'integer',
        display_format: 'thousands',
        display_unit: 'm',
        display_as_text: true,
        display_prefix: '¥',
      }),
    ).toBe('¥12812979')
    expect(
      displayCellValue('2026-08-19', {
        dtype: 'date',
        display_date_format: 'cn',
        display_as_text: true,
      }),
    ).toBe('2026-08-19')
    expect(
      displayCellValue(true, {
        dtype: 'boolean',
        display_boolean_style: 'yesno',
        display_as_text: true,
      }),
    ).toBe('true')
  })

  it('still applies affixes and wrapping in text mode', () => {
    expect(
      displayCellValue('华东地区很长', {
        dtype: 'string',
        display_as_text: true,
        display_prefix: '[',
        display_suffix: ']',
        display_max_len: 2,
      }),
    ).toBe('[华东…]')
  })
})

describe('formatDateCell — pure-time guard', () => {
  it('never renders a time-only value as a date (no 1970-01-01)', () => {
    expect(formatDateCell('15:30:24', 'iso')).toBe('15:30:24')
    expect(formatDateCell('15:30:24', 'cn')).toBe('15:30:24')
    expect(formatDateCell('08:05', 'datetime')).toBe('08:05:00')
  })
})

/**
 * 单元格可能是对象（嵌套 JSON/结构体列），`String(v)` 会渲染成 `[object Object]`
 * ——用户反馈过「每个表都是这样」。cellText 是唯一的文本化入口。
 */
describe('cellText', () => {
  it('renders strings and scalars as-is', () => {
    expect(cellText('APP')).toBe('APP')
    expect(cellText(12)).toBe('12')
    expect(cellText(true)).toBe('true')
    // null/undefined 保持 String() 语义（"'null'"/"'undefined'"）：cleanCell 依赖它，
    // 调用方（预览表 / 查询导入的 cell()）自己先判空。
    expect(cellText(null)).toBe('null')
    expect(cellText(undefined)).toBe('undefined')
  })

  it('never produces [object Object]', () => {
    expect(cellText({ site: 'en-MY', cnt: 3 })).toBe('{"site":"en-MY","cnt":3}')
    expect(cellText([{ a: 1 }, 'x'])).toBe('{"a":1}, x')
    expect(cellText({})).toBe('{}')
  })
})
