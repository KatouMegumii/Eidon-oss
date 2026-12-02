import { describe, it, expect } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import {
  describeView,
  formatViewContext,
  withViewContext,
  VIEW_SECTION,
  MAX_VIEW_SELECTED_NODES,
  MAX_VIEW_SCHEMA_FIELDS,
  type CanvasSelection,
  type ViewContext,
} from './context'

const lookup = {
  projectName: (id: string) => (id === 'p1' ? '销售分析' : undefined),
  pageName: (id: string) => (id === 'pg1' ? '月度看板' : undefined),
  datasetName: (id: string) => (id === 'd1' ? '订单数据' : undefined),
  datasetVersionId: (id: string) => (id === 'd1' ? 'v3' : undefined),
}

describe('describeView —— 从路由读"用户在哪一屏"', () => {
  it('页面编辑器：拿到 project / page 的 id 与名字', () => {
    const view = describeView('/projects/p1/canvas/pg1', lookup)
    expect(view.surface).toBe('page-editor')
    expect(view.project).toEqual({ id: 'p1', name: '销售分析' })
    expect(view.page).toEqual({ id: 'pg1', name: '月度看板' })
  })

  it('数据集详情：带上**正在看的那一版**', () => {
    const view = describeView('/datasets/d1', lookup)
    expect(view.surface).toBe('dataset-detail')
    expect(view.dataset).toEqual({ id: 'd1', name: '订单数据', versionId: 'v3' })
  })

  it('名字还没加载出来时给 null，不编一个', () => {
    const view = describeView('/projects/unknown/canvas/pg1', lookup)
    expect(view.project).toEqual({ id: 'unknown', name: null })
  })

  it('认不出的路径宁可说不知道，也不猜', () => {
    for (const path of ['/whatever', '/projects', '/datasets/a/b/c']) {
      const view = describeView(path, lookup)
      expect(view.surface, path).toBe('unknown')
      expect(view.project, path).toBeUndefined()
      expect(view.dataset, path).toBeUndefined()
    }
  })

  it('末尾斜杠不影响判定', () => {
    expect(describeView('/projects/p1/', lookup).surface).toBe('project-overview')
    expect(describeView('/datasets/d1/', lookup).dataset?.id).toBe('d1')
  })

  it('普通对话页：认得出会话 id（项目由 currentView 从会话上补）', () => {
    const view = describeView('/chat/s1', lookup)
    expect(view.surface).toBe('chat')
    expect(view.session).toEqual({ id: 's1' })
    expect(view.project).toBeUndefined()
  })

  it('四栏屏（对话 + 编辑器）也认得出来，并给出同一份 project / page', () => {
    const view = describeView('/chat/s1/canvas/p1/pg1', lookup)
    expect(view.surface).toBe('chat-canvas')
    expect(view.project).toEqual({ id: 'p1', name: '销售分析' })
    expect(view.page).toEqual({ id: 'pg1', name: '月度看板' })
  })
})

describe('formatViewContext —— 只把有用的说给模型', () => {
  it('页面编辑器里给出 project_id 与 page_id（用户不必再手抄）', () => {
    const block = formatViewContext(describeView('/projects/p1/canvas/pg1', lookup))
    expect(block).toContain('页面编辑器')
    expect(block).toContain('销售分析')
    expect(block).toContain('project_id: p1')
    expect(block).toContain('page_id: pg1')
  })

  it('数据集详情里明确"用户说这个数据集时指的是哪一版"', () => {
    const block = formatViewContext(describeView('/datasets/d1', lookup))
    expect(block).toContain('dataset_id: d1')
    expect(block).toContain('v3')
  })

  it('版本未知时如实说未知，别让模型以为有', () => {
    const block = formatViewContext(
      describeView('/datasets/d1', { ...lookup, datasetVersionId: () => null }),
    )
    expect(block).toContain('版本 id 未知')
  })

  it('首页 / 认不出的界面不花 token 说废话', () => {
    expect(formatViewContext(describeView('/', lookup))).toBeNull()
    expect(formatViewContext(describeView('/nope', lookup))).toBeNull()
  })
})

describe('选区与字段摘要 —— 让"把选中的这几个对齐"不用再报 id', () => {
  const selection = (over: Partial<CanvasSelection> = {}): CanvasSelection => ({
    nodes: [
      {
        id: 'n1',
        name: '标题',
        kind: 'text',
        x: 100,
        y: 40,
        w: 320,
        h: 48,
        locked: false,
        hidden: false,
      },
      {
        id: 'n2',
        name: '图表2',
        kind: 'image',
        x: 500,
        y: 40,
        w: 400,
        h: 260,
        locked: true,
        hidden: false,
      },
    ],
    total: 2,
    pageNodeCount: 12,
    page: { width: 1200, height: 800, layout: 'free' },
    alignTarget: 'selection',
    ...over,
  })

  const view = (over: Partial<ViewContext> = {}): ViewContext => ({
    surface: 'page-editor',
    project: { id: 'p1', name: '销售分析' },
    page: { id: 'pg1', name: '月度看板' },
    ...over,
  })

  it('选中的每枚都带 id、名字、矩形与锁定状态', () => {
    const block = formatViewContext(view({ selection: selection() })) ?? ''
    expect(block).toContain('共 2 个')
    expect(block).toContain('id=n1')
    expect(block).toContain('「标题」')
    expect(block).toContain('@100,40 320×48')
    expect(block).toContain('id=n2')
    expect(block).toContain('锁定')
  })

  it('页面尺寸 / 组件数 / 对齐参考一起给，模型不用猜对齐到哪儿', () => {
    const block = formatViewContext(view({ selection: selection() })) ?? ''
    expect(block).toContain('页面 1200×800（自由画布）')
    expect(block).toContain('共 12 个组件')
    expect(block).toContain('对齐参考：选区包围盒（只选中 1 枚时按整个画布）')

    const toCanvas = formatViewContext(view({ selection: selection({ alignTarget: 'canvas' }) }))
    expect(toCanvas).toContain('对齐参考：整个画布')
  })

  it('选区超过上限时截断，但总数如实说', () => {
    const many = Array.from({ length: MAX_VIEW_SELECTED_NODES + 5 }, (_, i) => ({
      id: `n${i}`,
      name: `组件${i}`,
      kind: 'text',
      x: i,
      y: 0,
      w: 10,
      h: 10,
      locked: false,
      hidden: false,
    }))
    const block =
      formatViewContext(view({ selection: selection({ nodes: many, total: many.length }) })) ?? ''
    expect(block).toContain(`id=n${MAX_VIEW_SELECTED_NODES - 1}`)
    expect(block).not.toContain(`id=n${MAX_VIEW_SELECTED_NODES}`)
    expect(block).toContain('另有 5 个未列出')
  })

  it('没选区就不铺一段空话', () => {
    const block = formatViewContext(view()) ?? ''
    expect(block).not.toContain('选中的组件')
    expect(block).not.toContain('对齐参考')
  })

  it('字段摘要带名字与类型；超过上限时截断并如实说', () => {
    const fields = Array.from({ length: MAX_VIEW_SCHEMA_FIELDS + 3 }, (_, i) => ({
      name: `f${i}`,
      dtype: 'text',
    }))
    const block =
      formatViewContext(
        view({
          surface: 'dataset-detail',
          dataset: {
            id: 'd1',
            name: '订单数据',
            versionId: 'v3',
            schema: { fields, total: fields.length },
          },
        }),
      ) ?? ''
    expect(block).toContain(
      `当前版本的可见字段（${fields.length} 个，只列前 ${MAX_VIEW_SCHEMA_FIELDS} 个）`,
    )
    expect(block).toContain('f0 text')
    expect(block).not.toContain(`f${MAX_VIEW_SCHEMA_FIELDS}`)
  })

  it('字段被全部隐藏时如实说 0 个，不编字段', () => {
    const block =
      formatViewContext(
        view({
          surface: 'dataset-detail',
          dataset: {
            id: 'd1',
            name: '订单数据',
            versionId: 'v3',
            schema: { fields: [], total: 0 },
          },
        }),
      ) ?? ''
    expect(block).toContain('可见字段：0 个')
  })

  it('缓存里没有字段摘要时不说这一行（让模型去调 profile）', () => {
    const block =
      formatViewContext(
        view({
          surface: 'dataset-detail',
          dataset: { id: 'd1', name: '订单数据', versionId: 'v3' },
        }),
      ) ?? ''
    expect(block).not.toContain('可见字段')
  })
})

describe('withViewContext —— 注入是幂等的，且不碰真实 transcript', () => {
  const system = (content: string): AgentMessage =>
    ({ role: 'system', content, timestamp: 0 }) as AgentMessage

  it('把上下文并进开头那条 system 消息', () => {
    const messages = [
      system('你是助手。'),
      { role: 'user', content: '问', timestamp: 1 } as AgentMessage,
    ]
    const out = withViewContext(messages, 'project_id: p1')
    expect(out[0].content).toContain('你是助手。')
    expect(out[0].content).toContain(VIEW_SECTION)
    expect(out[0].content).toContain('project_id: p1')
    // 原数组不被改写（transformContext 的返回值是"每次请求"的视图）
    expect(messages[0].content).toBe('你是助手。')
  })

  it('反复注入不会把块叠起来（同一份 transcript 注两次结果一样）', () => {
    const messages = [system('你是助手。')]
    const once = withViewContext(messages, 'block-A')
    const twice = withViewContext(once, 'block-B')
    expect(String(twice[0].content).match(/## 当前界面/g)).toHaveLength(1)
    expect(twice[0].content).toContain('block-B')
    expect(twice[0].content).not.toContain('block-A')
    expect(twice[0].content).toContain('你是助手。')
  })

  it('没有块 / 没有 system 消息时原样返回', () => {
    const messages = [system('你是助手。')]
    expect(withViewContext(messages, null)).toBe(messages)
    const noSystem = [{ role: 'user', content: '问', timestamp: 1 } as AgentMessage]
    expect(withViewContext(noSystem, 'x')).toBe(noSystem)
  })
})
