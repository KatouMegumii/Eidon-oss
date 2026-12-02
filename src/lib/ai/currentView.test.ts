/**
 * `currentView` 的接线部分 —— 纯逻辑在 `context.test.ts`，这里只验"真的从
 * 桥和缓存读到了东西"：四栏屏能认出来、选区跟着画布走、字段摘要只读缓存。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatasetField, DatasetSummary } from '../datasetApi'
import type { CanvasPage, PageLayout, PageNode } from '../pageLayoutApi'
import {
  registerPageBridge,
  registerPathnameSource,
  registerSessionProjectSource,
} from '../bridges'
import { resetSessionProjectSource } from '../bridges.testkit'
import { queryClient } from '../queryClient'
import { queryKeys } from '../queryKeys'
import { useAiContextStore } from '../../store/aiContextStore'
import { currentProjectId, currentView } from './currentView'

const offs: Array<() => void> = []

function atPath(pathname: string) {
  offs.push(registerPathnameSource(() => pathname))
}

function pageNode(over: Partial<PageNode> = {}): PageNode {
  return {
    id: 'n1',
    kind: 'text',
    props: { text: '标题', size: 24, weight: 600, color: '#1d2532', align: 'left' } as never,
    name: '标题',
    x: 100,
    y: 40,
    w: 320,
    h: 48,
    hidden: false,
    locked: false,
    ...over,
  }
}

function layout(nodes: PageNode[]): PageLayout {
  return {
    page: {
      id: 'pg1',
      project_id: 'p1',
      name: '月度看板',
      created_at: '',
      updated_at: '',
      width: 1200,
      height: 800,
      layout: 'free',
    } as unknown as CanvasPage,
    nodes,
  }
}

function withBridge(over: Partial<Parameters<typeof registerPageBridge>[0]> = {}) {
  offs.push(
    registerPageBridge({
      pageId: 'pg1',
      projectId: 'p1',
      getLayout: () => layout([pageNode(), pageNode({ id: 'n2', kind: 'image', name: '图表2' })]),
      getSelection: () => ['n1'],
      getAlignTarget: () => 'canvas',
      applyNodes: () => {},
      setPreview: () => {},
      locate: () => {},
      ...over,
    }),
  )
}

function datasetSummary(over: Partial<DatasetSummary> = {}): DatasetSummary {
  return {
    id: 'd1',
    name: '订单数据',
    source_kind: 'file',
    latest_version_id: 'v3',
    latest_version_num: 3,
    latest_status: 'ready',
    import_status: 'completed',
    latest_row_count: 100,
    field_count: 2,
    updated_at: '',
    reference_count: 0,
    referenced_by_project_names: [],
    ...over,
  } as DatasetSummary
}

function field(over: Partial<DatasetField> = {}): DatasetField {
  return {
    id: 'f1',
    version_id: 'v3',
    name: 'order_id',
    dtype: 'text',
    nullable: false,
    ordinal: 0,
    visible: true,
    ...over,
  } as DatasetField
}

beforeEach(() => {
  queryClient.clear()
  useAiContextStore.setState({ focused: null })
  queryClient.setQueryData(queryKeys.projects(), [{ id: 'p1', name: '销售分析' }])
  queryClient.setQueryData(queryKeys.projectPages('p1'), [
    { id: 'pg1', project_id: 'p1', name: '月度看板', created_at: '', updated_at: '' },
  ])
})

afterEach(() => {
  while (offs.length > 0) offs.pop()?.()
  resetSessionProjectSource()
  vi.restoreAllMocks()
})

describe('currentView —— 选区跟着当前画布走', () => {
  it('整屏编辑器：带上选中的 id、名字、矩形与对齐参考', () => {
    atPath('/projects/p1/canvas/pg1')
    withBridge({ getSelection: () => ['n2', 'n1'] })

    const view = currentView()
    expect(view.surface).toBe('page-editor')
    expect(view.selection?.total).toBe(2)
    expect(view.selection?.nodes.map((n) => n.id)).toEqual(['n2', 'n1'])
    expect(view.selection?.nodes[1]).toMatchObject({ name: '标题', x: 100, y: 40, w: 320, h: 48 })
    expect(view.selection?.page).toEqual({ width: 1200, height: 800, layout: 'free' })
    expect(view.selection?.pageNodeCount).toBe(2)
    expect(view.selection?.alignTarget).toBe('canvas')
  })

  it('四栏屏（对话 + 编辑器）同样拿得到 page 与选区', () => {
    atPath('/chat/s1/canvas/p1/pg1')
    withBridge()

    const view = currentView()
    expect(view.surface).toBe('chat-canvas')
    expect(view.page).toEqual({ id: 'pg1', name: '月度看板' })
    expect(view.selection?.nodes[0].id).toBe('n1')
  })

  it('桥还指着上一页时不把它的选中说成这一页的', () => {
    atPath('/projects/p1/canvas/pg2')
    withBridge({ pageId: 'pg1' })
    expect(currentView().selection).toBeUndefined()
  })

  it('页面还没加载完（getLayout 抛错）只是没有选区，不影响整轮请求', () => {
    atPath('/projects/p1/canvas/pg1')
    withBridge({
      getLayout: () => {
        throw new Error('页面还没加载完')
      },
    })
    expect(() => currentView()).not.toThrow()
    expect(currentView().selection).toBeUndefined()
  })

  it('没有选中任何组件时不编一段空的选区', () => {
    atPath('/projects/p1/canvas/pg1')
    withBridge({ getSelection: () => [] })
    expect(currentView().selection).toBeUndefined()
  })
})

describe('currentView —— 普通对话页从会话上补项目', () => {
  it('会话属于 p1：view.project 与 currentProjectId 都拿得到（工具要的就是它）', () => {
    atPath('/chat/s1')
    offs.push(registerSessionProjectSource((id) => (id === 's1' ? 'p1' : null)))

    expect(currentProjectId()).toBe('p1')
    expect(currentView().project).toEqual({ id: 'p1', name: '销售分析' })
  })

  it('查不到项目就留空，不猜一个', () => {
    atPath('/chat/s1')
    offs.push(registerSessionProjectSource(() => null))

    expect(currentProjectId()).toBeNull()
    expect(currentView().project).toBeUndefined()
  })

  it('源还没登记（挂在对话页之外）也只是没有项目', () => {
    atPath('/chat/s1')
    expect(currentView().project).toBeUndefined()
  })
})

describe('currentView —— 字段摘要只读缓存', () => {
  it('缓存里有字段：只带可见字段，按序号排', () => {
    atPath('/datasets/d1')
    queryClient.setQueryData(queryKeys.workspaceDatasets(), [datasetSummary()])
    queryClient.setQueryData(queryKeys.versionFields('v3'), [
      field({ id: 'f2', name: 'amount', dtype: 'double', ordinal: 1 }),
      field({ id: 'f1', name: 'order_id', dtype: 'text', ordinal: 0 }),
      field({ id: 'f3', name: 'debug', dtype: 'text', ordinal: 2, visible: false }),
    ])

    const view = currentView()
    expect(view.dataset?.versionId).toBe('v3')
    expect(view.dataset?.schema).toEqual({
      fields: [
        { name: 'order_id', dtype: 'text' },
        { name: 'amount', dtype: 'double' },
      ],
      total: 2,
    })
  })

  it('用户切换到旧版本时摘要跟着那一个版本（不是永远最新版）', () => {
    atPath('/datasets/d1')
    queryClient.setQueryData(queryKeys.workspaceDatasets(), [datasetSummary()])
    queryClient.setQueryData(queryKeys.versionFields('v3'), [field({ name: 'new_col' })])
    queryClient.setQueryData(queryKeys.versionFields('v2'), [
      field({ version_id: 'v2', name: 'old_col' }),
    ])
    useAiContextStore.setState({ focused: { datasetId: 'd1', versionId: 'v2' } })

    expect(currentView().dataset?.schema?.fields).toEqual([{ name: 'old_col', dtype: 'text' }])
  })

  it('缓存里没有字段就不附摘要（不为了它多跑一次查询）', () => {
    atPath('/datasets/d1')
    queryClient.setQueryData(queryKeys.workspaceDatasets(), [datasetSummary()])
    expect(currentView().dataset?.schema).toBeUndefined()
  })
})
