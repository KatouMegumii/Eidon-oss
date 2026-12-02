/**
 * 自主档位（只读 / 需批准 / 自动）。
 *
 * 钉住三件事：
 * ① **只读是能力约束**，不是提示词请求 —— 工具集里根本没有会改东西的；
 * ② 需批准 / 自动都拿全工具，区别在**确认通道跳不跳**；
 * ③ 三档的提示词互不相同（否则档位只是换了个标签）。
 */
import { describe, it, expect } from 'vitest'
import { Type } from 'typebox'
import { AGENT_MODES, MODE_LABEL, modeInstruction, toolsForMode } from './modes'
import type { EidonTool } from './tools'

const tool = (name: string, permission: 'auto' | 'ask'): EidonTool => ({
  name,
  label: name,
  description: name,
  parameters: Type.Object({}),
  permission,
  execute: async () => ({ content: [{ type: 'text', text: '' }], details: {} }),
})

const ALL = [
  tool('get_dataset_profile', 'auto'),
  tool('get_page_layout', 'auto'),
  tool('apply_canvas_patch', 'ask'),
]

describe('toolsForMode', () => {
  it('只读档：手里根本没有会改东西的工具', () => {
    const names = toolsForMode('readonly', ALL).map((t) => t.name)
    expect(names).toEqual(['get_dataset_profile', 'get_page_layout'])
    expect(names).not.toContain('apply_canvas_patch')
  })

  it('计划档：也只读 —— 计划档的产物是方案，不是改动', () => {
    const names = toolsForMode('plan', ALL).map((t) => t.name)
    expect(names).toEqual(['get_dataset_profile', 'get_page_layout'])
    expect(names).not.toContain('apply_canvas_patch')
  })

  it('需批准 / 自动：写工具都在手里（区别在确认，不在能力）', () => {
    for (const mode of ['approve', 'auto'] as const) {
      expect(
        toolsForMode(mode, ALL).map((t) => t.name),
        mode,
      ).toEqual(['get_dataset_profile', 'get_page_layout', 'apply_canvas_patch'])
    }
  })

  it('不改动传进来的那份（工具表是共享的）', () => {
    const before = ALL.length
    toolsForMode('readonly', ALL)
    expect(ALL).toHaveLength(before)
  })
})

describe('modeInstruction', () => {
  it('三档各有一段，且互不相同', () => {
    const texts = AGENT_MODES.map((m) => modeInstruction(m))
    for (const t of texts) expect(t.length).toBeGreaterThan(10)
    expect(new Set(texts).size).toBe(AGENT_MODES.length)
  })

  it('计划档：说清"只读 + 先给方案 + 点头后再执行"', () => {
    const text = modeInstruction('plan')
    expect(text).toContain('只读')
    expect(text).toContain('方案')
    expect(text).toContain('需批准')
  })

  it('只读档明确说了"没有会改东西的工具"（免得模型嘴上答应、手上乱试）', () => {
    expect(modeInstruction('readonly')).toContain('没有')
  })

  it('完全权限档提醒"没有别的机会拦住它" —— 因为确认步骤确实没有了', () => {
    expect(modeInstruction('auto')).toContain('没有别的机会')
  })

  it('每档都有标签和一句说明；auto 的标签是「完全权限」', () => {
    expect(MODE_LABEL.auto).toBe('完全权限')
    for (const m of AGENT_MODES) {
      expect(MODE_LABEL[m]).toBeTruthy()
    }
  })
})
