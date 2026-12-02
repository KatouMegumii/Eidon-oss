/**
 * `todo_write` 的契约（2026-11-12）。
 *
 * 清单是"给用户看的进度"，所以这里钉的是**边界与如实**：
 * 空行不画、认不出的状态按未开始、超上限截断、同一时刻的状态能读懂。
 * 落库不测 —— 它跟着 transcript 走（迁移 042），不是本模块的事。
 */
import { describe, it, expect } from 'vitest'
import {
  MAX_TODOS,
  MAX_TODO_CHARS,
  normalizeTodos,
  planForLatestTurn,
  summarizeTodos,
  todoWriteTool,
} from './todo'
import type { ChatItem, ToolCardView } from './transcript'

describe('todo_write · 清单收窄', () => {
  it('丢掉空行，认不出的状态按 pending 算', () => {
    const todos = normalizeTodos([
      { content: '  读取数据集  ', status: 'completed' },
      { content: '   ' },
      { content: '搭一页看板', status: 'whatever' },
      { content: '导出', status: 'in_progress' },
    ])

    expect(todos).toEqual([
      { content: '读取数据集', status: 'completed' },
      { content: '搭一页看板', status: 'pending' },
      { content: '导出', status: 'in_progress' },
    ])
  })

  it('超过上限截断，长条目也截断', () => {
    const many = normalizeTodos(
      Array.from({ length: MAX_TODOS + 5 }, (_, index) => ({
        content: `第 ${index} 步`,
        status: 'pending',
      })),
    )
    const long = normalizeTodos([{ content: 'x'.repeat(500), status: 'pending' }])

    expect(many).toHaveLength(MAX_TODOS)
    expect(long[0].content.length).toBeLessThanOrEqual(MAX_TODO_CHARS)
  })

  it('非数组输入不炸', () => {
    expect(normalizeTodos(undefined)).toEqual([])
    expect(normalizeTodos({ todos: [] })).toEqual([])
  })
})

describe('todo_write · 工具本身', () => {
  it('回给模型的是整份清单 + 各状态计数', async () => {
    const result = await todoWriteTool.execute!('call-1', {
      todos: [
        { content: '读数据', status: 'completed' },
        { content: '建模', status: 'in_progress' },
        { content: '出图', status: 'pending' },
      ],
    })

    expect(result.details).toEqual({
      todos: [
        { content: '读数据', status: 'completed' },
        { content: '建模', status: 'in_progress' },
        { content: '出图', status: 'pending' },
      ],
      counts: { pending: 1, in_progress: 1, completed: 1 },
    })
  })

  it('空清单直接报错（不记一张空计划）', async () => {
    await expect(todoWriteTool.execute!('call-2', { todos: [] })).rejects.toThrow('清单是空的')
  })
})

describe('todo_write · 一行摘要', () => {
  it('说清完成了几项、正在做哪一项', () => {
    expect(
      summarizeTodos([
        { content: '读数据', status: 'completed' },
        { content: '建模', status: 'in_progress' },
        { content: '出图', status: 'pending' },
      ]),
    ).toBe('完成 1/3 · 正在做 建模')
  })

  it('全做完时是"全部完成"', () => {
    expect(
      summarizeTodos([
        { content: '读数据', status: 'completed' },
        { content: '建模', status: 'completed' },
      ]),
    ).toBe('完成 2/2 · 全部完成')
  })

  it('没有进行中的项就只说完成数', () => {
    expect(
      summarizeTodos([
        { content: '读数据', status: 'completed' },
        { content: '建模', status: 'pending' },
      ]),
    ).toBe('完成 1/2')
  })
})

describe('planForLatestTurn · 输入卡上方那张浮窗读哪一份', () => {
  const tool = (over: Partial<ToolCardView> = {}): ToolCardView => ({
    id: 't1',
    name: 'todo_write',
    args: {},
    status: 'ok',
    resultText: '{}',
    ...over,
  })
  const item = (over: Partial<ChatItem> = {}): ChatItem => ({
    id: 'i1',
    index: 0,
    role: 'assistant',
    text: '',
    thinking: '',
    streaming: false,
    error: null,
    stopped: false,
    tools: [],
    ...over,
  })

  it('取最后一轮里最后一次写的清单', () => {
    const plan = planForLatestTurn([
      item({ role: 'user', text: '做三件事' }),
      item({
        tools: [tool({ id: 't1', details: { todos: [{ content: '第一版', status: 'pending' }] } })],
      }),
      item({
        tools: [
          tool({ id: 't2', details: { todos: [{ content: '第二版', status: 'in_progress' }] } }),
        ],
      }),
    ])
    expect(plan).toEqual([{ content: '第二版', status: 'in_progress' }])
  })

  it('更早那轮的清单不认（浮窗不该挂着三天前的计划）', () => {
    expect(
      planForLatestTurn([
        item({ role: 'user', text: '第一件' }),
        item({ tools: [tool({ details: { todos: [{ content: '旧计划', status: 'pending' }] } })] }),
        item({ role: 'user', text: '第二件' }),
        item({ text: '好的' }),
      ]),
    ).toBeNull()
  })

  it('还没有结果的调用不认（没有清单可画）', () => {
    expect(
      planForLatestTurn([
        item({ role: 'user', text: '做三件事' }),
        item({ tools: [tool({ status: 'running', details: undefined })] }),
      ]),
    ).toBeNull()
  })

  it('空清单等同于没有', () => {
    expect(
      planForLatestTurn([
        item({ role: 'user', text: '做三件事' }),
        item({ tools: [tool({ details: { todos: [] } })] }),
      ]),
    ).toBeNull()
  })
})
