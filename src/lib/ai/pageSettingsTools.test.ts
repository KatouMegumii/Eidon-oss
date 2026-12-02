/**
 * 页面设置工具（2026-11-20）的契约。
 *
 * 钉住三件事：
 * ① 设置走的是编辑器同一条路（`applyNodes(nodes, settings)`），不是另开一个写库口；
 * ② 画布改小时组件被**夹回页面内**（否则后端保存会整页拒掉）；
 * ③ 网格 ⇄ 吸附的联动由 `withGridSnap` 统一走一遍，工具不自己发明一套。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { PageLayout, PageNode, PageSettings } from '../pageLayoutApi'
import { registerPageBridge } from '../bridges'
import { resetPageBridge } from '../bridges.testkit'
import {
  parsePageSettingsPatch,
  updatePageSettingsTool,
  type PageSettingsResult,
} from './pageSettingsTools'

const page = {
  background: 'white',
  width: 1200,
  height: 800,
  layout: 'free',
  gridVisible: true,
  gridStyle: 'dots',
  gridSize: 8,
  snap: true,
  guides: true,
  rulers: false,
  columns: 12,
  margin: 0,
  marginTop: 24,
  marginRight: 24,
  marginBottom: 24,
  marginLeft: 24,
  userGuides: [],
} as unknown as PageSettings

const node = (over: Partial<PageNode> = {}): PageNode => ({
  id: 'n1',
  kind: 'text',
  props: { text: '标题' } as PageNode['props'],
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

function withBridge(over: Partial<Parameters<typeof registerPageBridge>[0]> = {}) {
  const handle = {
    pageId: 'pg1',
    projectId: 'p1',
    getLayout: () => layout([node()]),
    getSelection: () => [] as string[],
    getAlignTarget: (): 'selection' | 'canvas' => 'canvas',
    applyNodes: () => {},
    setPreview: () => {},
    locate: () => {},
    ...over,
  }
  registerPageBridge(handle)
  return handle
}

const execute = <T>(tool: { execute: (...a: never[]) => Promise<unknown> }, args: unknown) =>
  tool.execute('call-1' as never, args as never) as Promise<{
    content: { text: string }[]
    details: T
  }>

beforeEach(() => resetPageBridge())

describe('parsePageSettingsPatch —— 与后端同一套范围', () => {
  it('尺寸 / 网格 / 边距都在范围内', () => {
    expect(() => parsePageSettingsPatch({ width: 100 })).toThrow(/320–8000/)
    expect(() => parsePageSettingsPatch({ grid_size: 1 })).toThrow(/2–200/)
    expect(() => parsePageSettingsPatch({ columns: 40 })).toThrow(/2–24/)
    expect(() => parsePageSettingsPatch({ margin_left: 300 })).toThrow(/0–240/)
    expect(() => parsePageSettingsPatch({ row_height: 4 })).toThrow(/8–200/)
  })

  it('背景认白 / 透明 / 十六进制 / 渐变，别的一律拒', () => {
    expect(parsePageSettingsPatch({ background: 'transparent' }).background).toBe('transparent')
    expect(parsePageSettingsPatch({ background: '#FFF' }).background).toBe('#fff')
    const gradient = 'linear-gradient(180deg, #fff 0%, #000 100%)'
    expect(parsePageSettingsPatch({ background: gradient }).background).toBe(gradient)
    expect(() => parsePageSettingsPatch({ background: 'red' })).toThrow(/background 只能是/)
  })

  it('不认识的键就拒；空的补丁也拒', () => {
    expect(() => parsePageSettingsPatch({ margin: 10 })).toThrow(/不认识的页面设置「margin」/)
    expect(() => parsePageSettingsPatch({})).toThrow(/没有要改的页面设置/)
  })
})

describe('update_page_settings —— 通过桥落地，改小画布要夹组件', () => {
  it('没有打开的页面时如实失败', async () => {
    await expect(
      execute<PageSettingsResult>(updatePageSettingsTool, { width: 900 }),
    ).rejects.toThrow(/没有打开的页面/)
  })

  it('改尺寸时把超界的组件夹回画布内，并把整页设置一起写回', async () => {
    const applyNodes = vi.fn()
    withBridge({
      applyNodes,
      getLayout: () => layout([node({ x: 1100, y: 20, w: 200, h: 60 })]),
    })

    const { details } = await execute<PageSettingsResult>(updatePageSettingsTool, { width: 600 })

    expect(applyNodes).toHaveBeenCalledTimes(1)
    const [nodes, settings] = applyNodes.mock.calls[0] as [PageNode[], Partial<PageSettings>]
    expect(nodes[0]!.x + nodes[0]!.w).toBeLessThanOrEqual(600)
    expect(settings.width).toBe(600)
    expect(details.settings.width).toBe(600)
    expect(details.clamped_nodes).toBe(1)
  })

  it('关掉网格会同时关掉吸附（与工具栏同一条不变式）', async () => {
    const applyNodes = vi.fn()
    withBridge({ applyNodes })

    await execute<PageSettingsResult>(updatePageSettingsTool, { grid_visible: false })

    const [, settings] = applyNodes.mock.calls[0] as [PageNode[], Partial<PageSettings>]
    expect(settings.gridVisible).toBe(false)
    expect(settings.snap).toBe(false)
  })

  it('preview 是干跑：算出会被夹动的组件用来高亮，但一次都不写', () => {
    const applyNodes = vi.fn()
    withBridge({
      applyNodes,
      getLayout: () => layout([node({ x: 1100, y: 20, w: 200, h: 60 })]),
    })

    const preview = updatePageSettingsTool.preview?.({ width: 600 })
    expect(preview?.text).toContain('尺寸')
    expect(preview?.canvas?.changes.map((c) => c.id)).toEqual(['n1'])
    expect(applyNodes).not.toHaveBeenCalled()
  })
})
