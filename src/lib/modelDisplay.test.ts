import { describe, it, expect } from 'vitest'
import { parseModelDisplay, shortModelName } from './modelDisplay'

/**
 * 模型名拆解 —— 原来在 `AiChatPanel` 与 `CredentialsPage` 里各有一份**逐字节相同**的实现，
 * 2026-10-14 code review 合并到这里。这份表钉住拆分口径（合并前两份都没测过）。
 */
describe('parseModelDisplay', () => {
  it('拆出档位、输入价、输出价、名字', () => {
    expect(parseModelDisplay('DeepSeek-V4-Flash-yun[1M] ($0.1/$0.2) [M3]')).toEqual({
      name: 'DeepSeek-V4-Flash-yun',
      input: '$0.1',
      output: '$0.2',
      level: 'M3',
    })
  })

  it('只有名字：其余三格是空串（不抛错）', () => {
    expect(parseModelDisplay('gpt-4o')).toEqual({
      name: 'gpt-4o',
      input: '',
      output: '',
      level: '',
    })
  })

  it('括号里不是两段：不当价格，但**括号本身仍从名字里剥掉**（沿用原行为）', () => {
    // ⚠️ 这条钉的是**合并前就有的行为**，不是我认为对的行为：
    // 只要结尾有 `(...)`，无论里面是不是 `a/b`，都会从 name 里切掉。
    // 合并时逐字保留，没有"顺手改对"—— 改口径是另一件事，得单独说。
    const d = parseModelDisplay('某模型 (预览版)')
    expect(d.input).toBe('')
    expect(d.output).toBe('')
    expect(d.name).toBe('某模型')
  })

  it('方括号（非 [M数字]）从名字里剥掉，但不当档位', () => {
    const d = parseModelDisplay('Qwen3[1M]')
    expect(d.name).toBe('Qwen3')
    expect(d.level).toBe('')
  })

  it('前后空白不影响', () => {
    expect(parseModelDisplay('  A ($1/$2) [M1]  ')).toEqual({
      name: 'A',
      input: '$1',
      output: '$2',
      level: 'M1',
    })
  })

  it('空串给全空（不抛错）', () => {
    expect(parseModelDisplay('')).toEqual({ name: '', input: '', output: '', level: '' })
  })
})

describe('shortModelName', () => {
  it('砍掉方括号里的元信息', () => {
    expect(shortModelName('qwen3.7-max[1M] ($1.8/$5.3) [M3]')).toBe('qwen3.7-max')
    expect(shortModelName('DeepSeek-V4.1-Flash[128k]')).toBe('DeepSeek-V4.1-Flash')
  })

  it('砍掉圆括号（含全角）', () => {
    expect(shortModelName('glm-4.6 (2026-09)')).toBe('glm-4.6')
    expect(shortModelName('glm-4.6（预览）')).toBe('glm-4.6')
  })

  it('名字本来就很干净时原样返回', () => {
    expect(shortModelName('deepseek-v4.1-flash')).toBe('deepseek-v4.1-flash')
  })

  it('只有元信息、没有主体时**不许返回空**（宁可用原名）', () => {
    expect(shortModelName('[1M]')).toBe('[1M]')
    expect(shortModelName('')).toBe('')
  })
})
