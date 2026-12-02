import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * `pageLayoutApi.save` 的**载荷映射**（2026-10-13）。
 *
 * 为什么单独一个文件：这条映射是**手写的白名单**（逐个字段抄进 `args.nodes`），
 * 而 `PageEditorPage.test.tsx` 把整个 `pageLayoutApi` mock 掉了 —— 在那里断言
 * "保存带了 name / group_id"**永远是绿的**（`save` 的实参是原始节点，不是映射后的载荷），
 * 我第一次就是这么被骗过去的：组合真的丢了，测试却全绿。
 *
 * 用户报的正是这件事："组合好像成功，但是不持久" —— 映射里漏了 `name` 与 `group_id`，
 * 于是它们只活在内存里，下一次保存就被过滤掉。
 */
vi.mock('./invoke', () => ({ invoke: vi.fn() }))

import { invoke } from './invoke'
import { pageLayoutApi, type PageSettings } from './pageLayoutApi'
import type { PageNode } from './pageLayoutApi'

const settings: PageSettings = {
  background: 'white',
  width: 1200,
  height: 840,
  layout: 'free',
  gridVisible: true,
  gridStyle: 'dots',
  gridSize: 8,
  snap: true,
  guides: true,
  rulers: true,
  columns: 12,
  margin: 24,
  marginTop: 24,
  marginRight: 24,
  marginBottom: 24,
  marginLeft: 24,
  gutter: 16,
  rowHeight: 24,
  userGuides: [],
}

const nodes: PageNode[] = [
  {
    id: 'a',
    kind: 'text',
    props: { text: 'x', size: 16, weight: 400, color: '#000000', align: 'left' },
    name: '文本1',
    group_id: 'g1',
    x: 0,
    y: 0,
    w: 100,
    h: 50,
    hidden: false,
    locked: false,
  },
  {
    id: 'g1',
    kind: 'group',
    props: {} as never,
    name: '组合1',
    group_id: null,
    x: 0,
    y: 0,
    w: 100,
    h: 50,
    hidden: false,
    locked: false,
  },
]

beforeEach(() => {
  vi.mocked(invoke).mockReset()
  vi.mocked(invoke).mockResolvedValue({ page: {}, nodes: [] })
})

const wirePage = {
  id: 'pg-rev',
  project_id: 'pr1',
  name: '页',
  created_at: '2026-11-17 00:00:00',
  updated_at: '2026-11-17 00:00:00',
  background: 'white',
  width: 1200,
  height: 840,
  layout: 'free',
  grid_visible: true,
  grid_style: 'dots',
  grid_size: 8,
  snap: true,
  guides: true,
  rulers: true,
  columns: 12,
  margin: 24,
  margin_top: 24,
  margin_right: 24,
  margin_bottom: 24,
  margin_left: 24,
  gutter: 16,
  row_height: 24,
  user_guides: [],
}

describe('pageLayoutApi.save · 修订号（P2 乐观并发）', () => {
  it('get 之后带读到的 revision；save 之后换成返回的 revision', async () => {
    vi.mocked(invoke).mockResolvedValueOnce({ page: wirePage, nodes: [], revision: 'r1' })
    await pageLayoutApi.get('pg-rev')

    vi.mocked(invoke).mockResolvedValueOnce({ page: wirePage, nodes: [], revision: 'r2' })
    await pageLayoutApi.save('pg-rev', settings, [])
    const first = vi.mocked(invoke).mock.calls[
      vi.mocked(invoke).mock.calls.length - 1
    ] as unknown as [string, { args: { base_revision: string | null } }]
    expect(first[1].args.base_revision).toBe('r1')

    // 下一次保存用 r2 —— 不会撞上自己刚写出去的旧修订号
    vi.mocked(invoke).mockResolvedValueOnce({ page: wirePage, nodes: [], revision: 'r3' })
    await pageLayoutApi.save('pg-rev', settings, [])
    const second = vi.mocked(invoke).mock.calls[
      vi.mocked(invoke).mock.calls.length - 1
    ] as unknown as [string, { args: { base_revision: string | null } }]
    expect(second[1].args.base_revision).toBe('r2')
  })

  it('从没 get 过（例如脚本）就送 null，= 强制写', async () => {
    vi.mocked(invoke).mockResolvedValueOnce({ page: wirePage, nodes: [], revision: 'x' })
    await pageLayoutApi.save('pg-fresh', settings, [])
    const call = vi.mocked(invoke).mock.calls[
      vi.mocked(invoke).mock.calls.length - 1
    ] as unknown as [string, { args: { base_revision: string | null } }]
    expect(call[1].args.base_revision).toBeNull()
  })
})

describe('pageLayoutApi.save · 载荷映射', () => {
  it('把 name 与 group_id 一起写回（迁移 039；漏了它们组合就不持久）', async () => {
    await pageLayoutApi.save('pg1', settings, nodes)
    expect(invoke).toHaveBeenCalledTimes(1)
    const [cmd, payload] = vi.mocked(invoke).mock.calls[0] as unknown as [
      string,
      { args: { page_id: string; nodes: Record<string, unknown>[] } },
    ]
    expect(cmd).toBe('save_page_layout')
    expect(payload.args.page_id).toBe('pg1')
    const sent = payload.args.nodes
    expect(sent).toHaveLength(2)
    expect(sent[0]).toMatchObject({ id: 'a', name: '文本1', group_id: 'g1' })
    expect(sent[1]).toMatchObject({ id: 'g1', kind: 'group', name: '组合1', group_id: null })
    // 老数据没有这两格 → 写回 null（不是 undefined，Rust 那边 `Option` 两种都收）
    const bare: PageNode[] = [{ ...nodes[0]!, name: undefined, group_id: undefined }]
    await pageLayoutApi.save('pg1', settings, bare)
    const again = (
      vi.mocked(invoke).mock.calls[1] as unknown as [
        string,
        { args: { nodes: Record<string, unknown>[] } },
      ]
    )[1]
    expect(again.args.nodes[0]).toMatchObject({ name: null, group_id: null })
  })
})
