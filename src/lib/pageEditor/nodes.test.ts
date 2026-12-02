import { describe, it, expect } from 'vitest'
import {
  DEFAULT_SIZE,
  defaultProps,
  defaultSize,
  duplicateNode,
  makeNode,
  nodeIcon,
  nodeLabel,
  nodeTypeLabel,
} from './nodes'
import type { NodeKind, PageNode, PageSettings } from '../pageLayoutApi'

const page = (over: Partial<PageSettings> = {}): PageSettings => ({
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
  ...over,
})

const node = (
  id: string,
  x: number,
  y: number,
  w = 100,
  h = 48,
  over: Partial<PageNode> = {},
): PageNode =>
  ({ id, kind: 'divider', props: {}, x, y, w, h, hidden: false, locked: false, ...over }) as never

describe('pageEditor/nodes', () => {
  it('每种组件都有默认属性与尺寸', () => {
    for (const kind of ['text', 'image', 'divider'] as NodeKind[]) {
      expect(Object.keys(defaultProps(kind)).length).toBeGreaterThan(0)
      expect(DEFAULT_SIZE[kind].w).toBeGreaterThan(0)
      expect(DEFAULT_SIZE[kind].h).toBeGreaterThan(0)
    }
  })

  it('新建：落在第一个空位（不与已有组件重叠）', () => {
    // 已有组件占满整幅 → 新的只能落到它下面
    const { node: created } = makeNode('text', page(), [node('a', 0, 0, 1200, 64)])
    expect(created.y).toBeGreaterThan(64)
    expect(created.id).toBeTruthy()
  })

  it('新建：画布太小也不越界', () => {
    const { node: created } = makeNode('divider', page({ width: 200, height: 120 }), [])
    expect(created.x + created.w).toBeLessThanOrEqual(200)
    expect(created.y + created.h).toBeLessThanOrEqual(120)
  })

  it('复制：偏移 24/24，越界夹回画布内，并解锁', () => {
    const src = node('a', 1100, 800, 100, 48, { locked: true })
    const { node: copy } = duplicateNode(src, page(), [src])
    expect(copy.id).not.toBe(src.id)
    expect(copy.locked).toBe(false)
    expect(copy.x + copy.w).toBeLessThanOrEqual(1200)
    expect(copy.y + copy.h).toBeLessThanOrEqual(840)
  })

  it('组件名字：文本取第一行；分割线按方向叫纵向 / 横向', () => {
    expect(
      nodeLabel({
        id: 't',
        kind: 'text',
        props: {
          text: '九月经营概览\n第二行',
          size: 16,
          weight: 500,
          color: '#000000',
          align: 'left',
        },
        x: 0,
        y: 0,
        w: 100,
        h: 48,
        hidden: false,
        locked: false,
      }),
    ).toBe('九月经营概览')
    // 2026-10-13 用户把分割线拆成纵向 / 横向两条：名字与图标都要分得开
    expect(nodeLabel(node('d', 0, 0))).toBe('横向分隔线')
    expect(nodeLabel(node('dv', 0, 0, 100, 48, { props: { dir: 'v' } as never }))).toBe(
      '纵向分隔线',
    )
    // 画布角标用的是**类型**名（文本组件不出它的内容）
    expect(nodeTypeLabel(node('t', 0, 0, 100, 48, { kind: 'text' } as never))).toBe('文本')
    expect(nodeTypeLabel(node('i', 0, 0, 100, 48, { kind: 'image' } as never))).toBe('图片')
  })

  it('组件图标：用户点名的 lucide 语义名（type / image / separator-*）', () => {
    expect(nodeIcon(node('t', 0, 0, 100, 48, { kind: 'text' } as never))).toBe('type')
    expect(nodeIcon(node('i', 0, 0, 100, 48, { kind: 'image' } as never))).toBe('image')
    // 老数据没写 dir → 当横向（与 `defaultProps` 的默认一致）
    expect(nodeIcon(node('d', 0, 0))).toBe('separator-horizontal')
    expect(nodeIcon(node('dv', 0, 0, 100, 48, { props: { dir: 'v' } as never }))).toBe(
      'separator-vertical',
    )
  })

  it('分割线默认尺寸跟着方向走（纵向那条别横着落地）', () => {
    expect(defaultSize('divider', 'v')).toEqual({ w: 24, h: 600 })
    expect(defaultSize('divider', 'h')).toEqual({ w: 600, h: 24 })
    expect(defaultSize('divider')).toEqual({ w: 600, h: 24 })
    expect(defaultSize('text')).toEqual(DEFAULT_SIZE.text)
  })

  it('新建分割线：方向写进 props，尺寸也跟着方向', () => {
    const { node: v } = makeNode('divider', page(), [], { dir: 'v' })
    expect(v.props).toMatchObject({ dir: 'v' })
    // 细边会被 `boundNode` 的最小尺寸抬起来（100×48）—— 竖向那条仍是"瘦高"，横向那条"宽扁"
    expect(v.w).toBe(100)
    expect(v.h).toBe(600)
    const { node: h } = makeNode('divider', page(), [])
    expect(h.props).toMatchObject({ dir: 'h' })
    expect(h.w).toBe(600)
    expect(h.h).toBe(48)
  })
})
