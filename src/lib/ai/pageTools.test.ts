import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { PageLayout, PageNode, PageSettings } from '../pageLayoutApi'
import { getPageBridge, registerPageBridge } from '../bridges'
import { resetPageBridge } from '../bridges.testkit'
import {
  applyCanvasPatchTool,
  getPageLayoutTool,
  readPageTool,
  summarizeLayout,
  MAX_LAYOUT_NODES,
  type LayoutSummary,
} from './tools'
import type { PatchResult } from './canvasPatch'

vi.mock('../pageLayoutApi', () => ({ pageLayoutApi: { get: vi.fn() } }))

import { pageLayoutApi } from '../pageLayoutApi'

const page = {
  background: 'white',
  width: 1200,
  height: 800,
  layout: 'free',
  gridVisible: true,
  gridStyle: 'dot',
  gridSize: 8,
  snap: true,
  guides: true,
  rulers: false,
  columns: 12,
  margin: 0,
  marginTop: 0,
  marginRight: 0,
  marginBottom: 0,
  marginLeft: 0,
  userGuides: [],
} as unknown as PageSettings

const node = (over: Partial<PageNode> = {}): PageNode => ({
  id: 'n1',
  kind: 'text',
  props: { text: '销售看板' } as PageNode['props'],
  name: '文本1',
  x: 10,
  y: 20,
  w: 200,
  h: 60,
  hidden: false,
  locked: false,
  group_id: null,
  fill: null,
  ...over,
})

const layout = (nodes: PageNode[]): PageLayout =>
  ({
    page: {
      ...page,
      id: 'pg1',
      project_id: 'p1',
      name: '月度看板',
      created_at: '',
      updated_at: '',
    },
    nodes,
  }) as PageLayout

const execute = <T>(tool: { execute: (...a: never[]) => Promise<unknown> }, args: unknown) =>
  tool.execute('call-1' as never, args as never) as Promise<{
    content: { text: string }[]
    details: T
  }>

/** 注册一个假桥；默认什么都记下来，测试按需覆盖。 */
function withBridge(over: Partial<Parameters<typeof registerPageBridge>[0]> = {}) {
  const handle = {
    pageId: 'pg1',
    projectId: 'p1',
    getLayout: () => layout([node()]),
    getSelection: () => [],
    getAlignTarget: (): 'selection' | 'canvas' => 'canvas',
    applyNodes: () => {},
    setPreview: () => {},
    locate: () => {},
    ...over,
  }
  registerPageBridge(handle)
  return handle
}

beforeEach(() => resetPageBridge())

describe('pageBridge —— AI 的写入口只能在页面开着的时候存在', () => {
  it('注册 / 取用 / 注销', () => {
    expect(getPageBridge()).toBeNull()
    const off = registerPageBridge({
      pageId: 'pg1',
      projectId: 'p1',
      getLayout: () => layout([]),
      getSelection: () => [],
      getAlignTarget: () => 'canvas',
      applyNodes: () => {},
      setPreview: () => {},
      locate: () => {},
    })
    expect(getPageBridge()?.pageId).toBe('pg1')
    off()
    expect(getPageBridge()).toBeNull()
  })

  it('注销两次是安全的（StrictMode 会挂两次）', () => {
    const off = registerPageBridge({
      pageId: 'pg1',
      projectId: 'p1',
      getLayout: () => layout([]),
      getSelection: () => [],
      getAlignTarget: () => 'canvas',
      applyNodes: () => {},
      setPreview: () => {},
      locate: () => {},
    })
    off()
    off()
    expect(getPageBridge()).toBeNull()
  })

  it('旧的注销不会误清新注册的那个', () => {
    const off1 = registerPageBridge({
      pageId: 'a',
      projectId: 'p1',
      getLayout: () => layout([]),
      getSelection: () => [],
      getAlignTarget: () => 'canvas',
      applyNodes: () => {},
      setPreview: () => {},
      locate: () => {},
    })
    registerPageBridge({
      pageId: 'b',
      projectId: 'p1',
      getLayout: () => layout([]),
      getSelection: () => [],
      getAlignTarget: () => 'canvas',
      applyNodes: () => {},
      setPreview: () => {},
      locate: () => {},
    })
    off1()
    expect(getPageBridge()?.pageId).toBe('b')
  })
})

describe('get_page_layout', () => {
  it('没打开页面时**如实失败**，不绕路去读库', async () => {
    await expect(execute<LayoutSummary>(getPageLayoutTool, {})).rejects.toThrow(/没有打开的页面/)
  })

  it('把当前页面的组件清单交给模型（含 id 与矩形）', async () => {
    withBridge()
    const { details } = await execute<LayoutSummary>(getPageLayoutTool, {})
    expect(details.page).toMatchObject({ id: 'pg1', name: '月度看板', width: 1200 })
    expect(details.nodes[0]).toMatchObject({
      id: 'n1',
      kind: 'text',
      x: 10,
      y: 20,
      text: '销售看板',
    })
  })
})

describe('summarizeLayout', () => {
  it('超上限截断并置 truncated，但 node_count 报真实值', () => {
    const many = Array.from({ length: MAX_LAYOUT_NODES + 5 }, (_, i) => node({ id: `n${i}` }))
    const s = summarizeLayout(layout(many))
    expect(s.nodes).toHaveLength(MAX_LAYOUT_NODES)
    expect(s.truncated).toBe(true)
    expect(s.node_count).toBe(many.length)
  })

  it('图片/分割线不带 text 字段（只有文本才有内容预览）', () => {
    const s = summarizeLayout(layout([node({ kind: 'image', props: {} as PageNode['props'] })]))
    expect(s.nodes[0]).not.toHaveProperty('text')
  })

  it('图表节点带只读配置摘要（模型看得懂这枚图画什么，但不能改）', () => {
    const chart: PageNode = node({
      id: 'c1',
      kind: 'analysis',
      name: '图表1',
      props: {
        dataset_id: 'd1',
        version_id: null,
        mark: 'bar',
        rows: ['大区'],
        cols: ['渠道'],
        values: [
          { field: '金额', agg: 'sum' },
          { field: '毛利', agg: 'avg' },
        ],
        topn: true,
        topn_n: 5,
        topn_by: { field: '金额', agg: 'sum' },
        topn_group: '大区',
        topn_dir: 'asc',
        calc: [{ name: '区域总额', field: '金额', agg: 'sum', partition_by: ['大区'] }],
        filters: [{ field: '渠道', op: 'eq', value: '线上' }],
      } as unknown as PageNode['props'],
    })
    const s = summarizeLayout(layout([chart]))
    expect(s.nodes[0]!.chart).toMatchObject({
      mark: 'bar',
      dataset_id: 'd1',
      rows: ['大区'],
      cols: ['渠道'],
      values: [
        { field: '金额', agg: 'sum' },
        { field: '毛利', agg: 'avg' },
      ],
      topn: {
        on: true,
        n: 5,
        by: { field: '金额', agg: 'sum' },
        group: '大区',
        dir: 'asc',
      },
      calc: ['区域总额'],
      filters: 1,
    })
  })
})

describe('apply_canvas_patch', () => {
  it('没打开页面时拒绝（不能绕过撤销栈直接写库）', async () => {
    await expect(
      execute<PatchResult>(applyCanvasPatchTool, { ops: [{ op: 'add', kind: 'text' }] }),
    ).rejects.toThrow(/没有打开的页面/)
  })

  it('改动通过桥落地（在真实应用里就是 commitEdit，于是可撤销）', async () => {
    const applyNodes = vi.fn()
    withBridge({ applyNodes })

    const { details } = await execute<PatchResult>(applyCanvasPatchTool, {
      ops: [{ op: 'rename', id: 'n1', name: '标题' }],
    })

    expect(applyNodes).toHaveBeenCalledTimes(1)
    const written = applyNodes.mock.calls[0][0] as PageNode[]
    expect(written[0].name).toBe('标题')
    expect(details.lines).toHaveLength(1)
  })

  it('坏 patch 整份拒绝：桥一次都不被调用', async () => {
    const applyNodes = vi.fn()
    withBridge({ applyNodes })

    await expect(
      execute<PatchResult>(applyCanvasPatchTool, {
        ops: [{ op: 'move', id: 'ghost', x: 1, y: 1 }],
      }),
    ).rejects.toThrow(/ghost/)
    expect(applyNodes).not.toHaveBeenCalled()
  })

  it('preview 同时给出**画布高亮**要用的组件（不然用户只看到一句话，不知道要动哪儿）', () => {
    withBridge()
    const preview = applyCanvasPatchTool.preview?.({
      ops: [
        { op: 'remove', id: 'n1' },
        { op: 'add', kind: 'text', text: '标题' },
      ],
    })
    expect(preview?.canvas?.pageId).toBe('pg1')
    expect(preview?.canvas?.changes.map((c) => c.kind)).toEqual(['remove', 'add'])
    // 每一条都带矩形 —— 高亮框就是照它画的
    for (const change of preview?.canvas?.changes ?? []) {
      expect(change.rect.w).toBeGreaterThan(0)
      expect(change.rect.h).toBeGreaterThan(0)
    }
  })

  it('preview 是**干跑**：给摘要但不落任何改动', () => {
    const applyNodes = vi.fn()
    withBridge({ applyNodes })

    const preview = applyCanvasPatchTool.preview?.({ ops: [{ op: 'remove', id: 'n1' }] })
    expect(preview?.text).toContain('删除 1')
    expect(applyNodes).not.toHaveBeenCalled()
  })
})

describe('read_page —— 不用打开也能读', () => {
  it('读任意页面，给的是同一份有界摘要', async () => {
    vi.mocked(pageLayoutApi.get).mockResolvedValue({
      page: { ...page, id: 'pg2', name: '月报', project_id: 'p1' },
      nodes: [node()],
    } as unknown as PageLayout)

    const result = (await (
      readPageTool.execute as unknown as (
        id: string,
        p: unknown,
      ) => Promise<{ details: LayoutSummary }>
    )('call_1', { page_id: 'pg2' })) as { details: LayoutSummary }

    expect(pageLayoutApi.get).toHaveBeenCalledWith('pg2')
    expect(result.details.page).toMatchObject({ id: 'pg2', name: '月报' })
    expect(result.details.node_count).toBe(1)
    expect(result.details.truncated).toBe(false)
  })
})
