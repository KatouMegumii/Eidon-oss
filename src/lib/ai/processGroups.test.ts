import { describe, it, expect } from 'vitest'
import {
  activityOf,
  headerActivity,
  normalizeDetail,
  processTitle,
  reasoningDetail,
  runningLabel,
  summarizeMembers,
  toolDetail,
  type GroupMember,
} from './processGroups'
import type { ToolCardView } from './transcript'

const tool = (over: Partial<ToolCardView> = {}): ToolCardView => ({
  id: 't1',
  name: 'get_dataset_profile',
  args: {},
  status: 'ok',
  resultText: '',
  ...over,
})

const toolMember = (
  name: string,
  over: Partial<ToolCardView> = {},
  preparing = false,
): GroupMember => ({
  itemId: 'a1',
  blockIndex: 0,
  kind: 'tool',
  text: '',
  tool: tool({ name, ...over }),
  preparing,
})

const reasoningMember = (text: string, preparing = false): GroupMember => ({
  itemId: 'a1',
  blockIndex: 0,
  kind: 'reasoning',
  text,
  preparing,
})

describe('activityOf', () => {
  it('Eidon 的内置工具按语义归到 DSH 的类目上', () => {
    expect(activityOf('get_dataset_profile')).toBe('read')
    expect(activityOf('list_datasets')).toBe('read')
    expect(activityOf('get_dataset')).toBe('read')
    expect(activityOf('preview_dataset_rows')).toBe('read')
    expect(activityOf('run_readonly_sql')).toBe('query')
    expect(activityOf('get_page_layout')).toBe('read')
    expect(activityOf('read_page')).toBe('read')
    expect(activityOf('list_projects')).toBe('read')
    expect(activityOf('open_page')).toBe('search')
    expect(activityOf('apply_canvas_patch')).toBe('edit')
    expect(activityOf('create_page')).toBe('write')
    expect(activityOf('list_pages')).toBe('search')
    // 2026-11-20：图表读 / 建 / 改、整页设置、数据集写侧
    expect(activityOf('get_chart')).toBe('read')
    expect(activityOf('create_chart')).toBe('edit')
    expect(activityOf('update_chart')).toBe('edit')
    expect(activityOf('update_page_settings')).toBe('edit')
    expect(activityOf('create_dataset')).toBe('write')
    expect(activityOf('update_dataset')).toBe('edit')
    expect(activityOf('update_dataset_field')).toBe('edit')
    expect(activityOf('get_dataset_fields')).toBe('read')
    expect(activityOf('get_dataset_usage')).toBe('read')
    expect(activityOf('get_dataset_model')).toBe('read')
    expect(activityOf('inspect_import_file')).toBe('read')
    expect(activityOf('preview_chart_data')).toBe('query')
    expect(activityOf('refresh_dataset')).toBe('write')
    expect(activityOf('import_file_dataset')).toBe('write')
    expect(activityOf('update_dataset_model')).toBe('edit')
    expect(activityOf('delete_dataset')).toBe('edit')
    expect(activityOf('rename_page')).toBe('edit')
    expect(activityOf('delete_page')).toBe('edit')
  })

  it('同名工具与将来接进来的 MCP 工具都认得', () => {
    expect(activityOf('bash')).toBe('commands')
    expect(activityOf('terminal_send')).toBe('commands')
    expect(activityOf('grep')).toBe('search')
    expect(activityOf('read_image')).toBe('readImage')
    expect(activityOf('web_fetch')).toBe('webFetch')
    expect(activityOf('subagent_fork')).toBe('subagents')
    expect(activityOf('todo_write')).toBe('plan')
    expect(activityOf('ask_user_question')).toBe('questions')
  })

  it('认不出来的落到 tools', () => {
    expect(activityOf('some_mcp_tool')).toBe('tools')
  })
})

describe('processTitle', () => {
  it('没有工具（纯思考）读作「已完成分析」', () => {
    expect(processTitle({ counts: [], runningDetail: '', preparing: false })).toBe('已完成分析')
  })

  it('一类读作那一句', () => {
    expect(
      processTitle({
        counts: [{ kind: 'commands', count: 3 }],
        runningDetail: '',
        preparing: false,
      }),
    ).toBe('执行了命令')
  })

  it('两类用「并」，重复的「已」只说一次', () => {
    expect(
      processTitle({
        counts: [
          { kind: 'read', count: 2 },
          { kind: 'edit', count: 1 },
        ],
        runningDetail: '',
        preparing: false,
      }),
    ).toBe('已读取数据并修改了页面')

    // 第二个不是「已」开头时原样接
    expect(
      processTitle({
        counts: [
          { kind: 'read', count: 2 },
          { kind: 'commands', count: 1 },
        ],
        runningDetail: '',
        preparing: false,
      }),
    ).toBe('已读取数据并执行了命令')
  })

  it('三类用逗号；超过三类加「等」', () => {
    expect(
      processTitle({
        counts: [
          { kind: 'read', count: 3 },
          { kind: 'search', count: 2 },
          { kind: 'edit', count: 1 },
        ],
        runningDetail: '',
        preparing: false,
      }),
    ).toBe('已读取数据，已查找页面，修改了页面')

    expect(
      processTitle({
        counts: [
          { kind: 'read', count: 3 },
          { kind: 'search', count: 2 },
          { kind: 'edit', count: 1 },
          { kind: 'commands', count: 1 },
        ],
        runningDetail: '',
        preparing: false,
      }),
    ).toBe('已读取数据，已查找页面，修改了页面等')
  })
})

describe('summarizeMembers', () => {
  it('只数工具，按次数降序、同次数按首次出现', () => {
    const summary = summarizeMembers([
      toolMember('list_pages'),
      toolMember('get_dataset_profile'),
      toolMember('apply_canvas_patch'),
      toolMember('get_dataset_profile'),
    ])
    expect(summary.counts).toEqual([
      { kind: 'read', count: 2 },
      { kind: 'search', count: 1 },
      { kind: 'edit', count: 1 },
    ])
  })

  it('思考不进 counts —— 带工具的组不会读成「已完成分析」', () => {
    const summary = summarizeMembers([reasoningMember('想一下'), toolMember('apply_canvas_patch')])
    expect(summary.counts).toEqual([{ kind: 'edit', count: 1 }])
    expect(processTitle(summary)).toBe('修改了页面')
  })

  it('运行中的工具决定运行类目与明细；入参没到齐时是「准备」', () => {
    const summary = summarizeMembers([
      toolMember('create_page', { status: 'running', args: { name: '订单看板' } }),
    ])
    expect(summary.running).toBe('write')
    expect(summary.runningDetail).toBe('订单看板')
    expect(summary.preparing).toBe(false)
    expect(runningLabel(summary)).toBe('正在新建页面')

    const preparing = summarizeMembers([
      toolMember('apply_canvas_patch', { status: 'running', args: {} }, true),
    ])
    expect(preparing.preparing).toBe(true)
    expect(runningLabel(preparing)).toBe('准备修改页面')
  })

  it('没有工具在跑时读作分析中，明细取最后一段思考的首行', () => {
    const summary = summarizeMembers([
      reasoningMember('第一段\n\n最后一段 **加粗** 的内容\n第二行', true),
    ])
    expect(summary.running).toBeUndefined()
    expect(runningLabel(summary)).toBe('正在分析请求')
    expect(summary.runningDetail).toBe('最后一段 加粗 的内容')
  })
})

describe('headerActivity', () => {
  it('完成态取头号类目，运行态取正在跑的', () => {
    const summary = summarizeMembers([toolMember('list_pages'), toolMember('apply_canvas_patch')])
    expect(headerActivity(summary, true)).toBe('search')
    const running = summarizeMembers([
      toolMember('list_pages'),
      toolMember('apply_canvas_patch', { status: 'running' }),
    ])
    expect(headerActivity(running, false)).toBe('edit')
  })

  it('空摘要退回 thinking', () => {
    expect(headerActivity({ counts: [], runningDetail: '', preparing: false }, true)).toBe(
      'thinking',
    )
  })
})

describe('明细', () => {
  it('按优先级取第一个有文本的入参', () => {
    expect(toolDetail({ name: 'x', args: { file_path: '/a/b', description: '看这个' } })).toBe(
      '看这个',
    )
    expect(toolDetail({ name: 'x', args: { path: '/a/b' } })).toBe('/a/b')
    expect(toolDetail({ name: 'x', args: { queries: ['a', 'b'] } })).toBe('a, b')
    expect(toolDetail({ name: 'x', args: {} })).toBe('')
    expect(toolDetail({ name: 'x', args: null })).toBe('')
    // 本仓口径：改动条数比一串 id 有用
    expect(toolDetail({ name: 'apply_canvas_patch', args: { ops: [{}, {}] } })).toBe('2 处改动')
  })

  it('压成一行、超长按码点截断', () => {
    expect(normalizeDetail('a\n\n  b ')).toBe('a b')
    const long = normalizeDetail('x'.repeat(200))
    expect(Array.from(long)).toHaveLength(160)
    expect(long.endsWith('…')).toBe(true)
  })

  it('截断按字形簇：不把 ZWJ 组合的 emoji 劈成两半', () => {
    // 一家四口 = 4 个 emoji + 3 个 ZWJ，共 7 个码点、1 个字形簇
    const family = '👨‍👩‍👧‍👦'
    const truncated = normalizeDetail(family.repeat(300))
    expect(truncated.endsWith('…')).toBe(true)
    const body = truncated.slice(0, -1)
    // 每个字形簇都是完整的一家四口 ⇒ 码点数一定是 7 的整数倍
    expect(Array.from(body).length % Array.from(family).length).toBe(0)
  })

  it('思考明细取最后一段的第一行', () => {
    expect(reasoningDetail('第一行\n\n没用')).toBe('没用')
    expect(reasoningDetail('')).toBe('')
  })
})
