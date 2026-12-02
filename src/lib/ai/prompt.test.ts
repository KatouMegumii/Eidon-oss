/**
 * 系统提示词（内容层）的契约。
 *
 * 提示词是内容，但"必须覆盖哪些约束"是契约：这份测试钉住三件事 ——
 * ① 分节顺序（加一节必须显式改这里，不能悄悄插进一段散文）；
 * ② 领域规则真的写进去了（版本不可变 / 不猜 id / 截断与质量 / 锁定组件 / 失败不重试）；
 * ③ 模式与「当前界面」不在基础提示里（它们由每请求注入，写死会切档不生效、还会重复堆积）。
 */
import { describe, it, expect } from 'vitest'
import { AGENT_PROMPT_SECTIONS, AGENT_SYSTEM_PROMPT, renderPromptSection } from './prompt'
import { AGENT_MODES, modeInstruction } from './modes'
import { VIEW_SECTION } from './context'

describe('系统提示词', () => {
  it('分节顺序稳定（新增一节要显式改这条断言）', () => {
    expect(AGENT_PROMPT_SECTIONS.map((section) => section.id)).toEqual([
      'identity',
      'boundary',
      'data',
      'canvas',
      'tools',
      'answer',
    ])
  })

  it('每节都有标题与正文，且整节真的进了最终提示词', () => {
    for (const section of AGENT_PROMPT_SECTIONS) {
      expect(section.title.trim().length, section.id).toBeGreaterThan(0)
      expect(section.body.trim().length, section.id).toBeGreaterThan(20)
      expect(AGENT_SYSTEM_PROMPT).toContain(renderPromptSection(section))
    }
  })

  it('领域规则确实写进去了（不是又一份通用客套话）', () => {
    for (const phrase of [
      'DatasetVersion',
      '不要自己拼 id',
      'truncated',
      'quality',
      '锁定',
      '不要原样重试',
    ]) {
      expect(AGENT_SYSTEM_PROMPT, phrase).toContain(phrase)
    }
  })

  it('有长度上限：内容会随需求长，但不能长成一篇手册', () => {
    expect(AGENT_SYSTEM_PROMPT.length).toBeLessThan(2500)
  })

  it('模式与当前界面由每请求注入，不写死进基础提示', () => {
    expect(AGENT_SYSTEM_PROMPT).not.toContain(VIEW_SECTION)
    for (const mode of AGENT_MODES) {
      expect(AGENT_SYSTEM_PROMPT).not.toContain(modeInstruction(mode))
    }
  })
})
