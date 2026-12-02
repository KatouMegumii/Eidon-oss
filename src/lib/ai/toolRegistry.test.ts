import { describe, it, expect, beforeEach } from 'vitest'
import { Type } from 'typebox'
import { findTool, registerTools, registeredTools } from './toolRegistry'
import { resetToolRegistry } from './toolRegistry.testkit'
import { agentTools, registerBuiltinTools } from './builtinTools'
import type { EidonTool } from './tools'

const tool = (name: string, permission: 'auto' | 'ask' = 'auto'): EidonTool => ({
  name,
  label: name,
  description: name,
  parameters: Type.Object({}),
  permission,
  execute: async () => ({ content: [{ type: 'text', text: '' }], details: {} }),
})

beforeEach(() => resetToolRegistry())

describe('工具注册表 —— 每个模块登记自己的那一组', () => {
  it('按组登记、按组取；顺序稳定（Map 保序）', () => {
    registerTools('data', [tool('a'), tool('b')])
    registerTools('canvas', [tool('c')])
    expect(registeredTools().map((e) => e.tool.name)).toEqual(['a', 'b', 'c'])
  })

  it('同名**覆盖**（后登记的赢）—— MCP 可以顶掉内置实现', () => {
    registerTools('data', [tool('same')])
    const replacement = tool('same', 'ask')
    registerTools('workspace', [replacement])
    expect(findTool('same')).toBe(replacement)
    expect(registeredTools()).toHaveLength(1)
    expect(registeredTools()[0].group).toBe('workspace')
  })

  it('没登记过就找不到（不编一个空的出来）', () => {
    expect(findTool('nope')).toBeUndefined()
  })
})

describe('内置工具的登记', () => {
  it('登记是幂等的（重复调用不会登记两遍）', () => {
    registerBuiltinTools()
    const once = agentTools().map((t) => t.name)
    registerBuiltinTools()
    expect(agentTools().map((t) => t.name)).toEqual(once)
  })

  it('内置工具都在，且**每个都回答了 permission**', () => {
    const all = agentTools()
    expect(all.map((t) => t.name)).toEqual([
      'get_dataset_profile',
      'list_datasets',
      'get_dataset',
      'preview_dataset_rows',
      'run_readonly_sql',
      // 数据集写侧（2026-11-20）：建 / 改数据集、改字段。
      'create_dataset',
      'update_dataset',
      'update_dataset_field',
      'get_dataset_fields',
      'get_dataset_usage',
      'get_dataset_model',
      'update_dataset_model',
      'refresh_dataset',
      'delete_dataset',
      'inspect_import_file',
      'import_file_dataset',
      'get_page_layout',
      'read_page',
      'apply_canvas_patch',
      // 图表与整页设置（2026-11-20）：读 / 建 / 改图表，改页面设置。
      'get_chart',
      'create_chart',
      'update_chart',
      'preview_chart_data',
      'update_page_settings',
      'list_pages',
      'create_page',
      'list_projects',
      'open_page',
      'rename_page',
      'delete_page',
      // 规划原语（2026-11-12）：清单与提问都不改用户的数据，所以都不是 `ask`。
      'todo_write',
      // 目标是会话状态（跟清单同一层），不是用户的数据资产。
      'set_goal',
      'clear_goal',
      'ask_user_question',
      'remember',
      'forget_memory',
      'list_memories',
    ])
    for (const t of all) expect(['auto', 'ask']).toContain(t.permission)
  })

  it('会改东西的工具是 ask（新加的数据集 / 图表 / 页面设置也不例外）', () => {
    const writers = agentTools()
      .filter((t) => t.permission === 'ask')
      .map((t) => t.name)
    expect(writers).toEqual([
      'create_dataset',
      'update_dataset',
      'update_dataset_field',
      'update_dataset_model',
      'refresh_dataset',
      'delete_dataset',
      'import_file_dataset',
      'apply_canvas_patch',
      'create_chart',
      'update_chart',
      'update_page_settings',
      'create_page',
      'rename_page',
      'delete_page',
      'remember',
      'forget_memory',
    ])
  })
})
