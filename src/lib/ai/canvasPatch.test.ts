import { describe, it, expect } from 'vitest'
import type { PageNode, PageSettings } from '../pageLayoutApi'
import { applyOps, parseOps, summarizePatch, MAX_OPS } from './canvasPatch'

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

describe('parseOps —— 模型产出的 JSON 在这里被严格挡一遍', () => {
  it('收下合法的操作', () => {
    const ops = parseOps([
      { op: 'add', kind: 'text', text: '标题' },
      { op: 'move', id: 'n1', x: 1, y: 2 },
      { op: 'resize', id: 'n1', w: 10, h: 20 },
      { op: 'rename', id: 'n1', name: '  新名字  ' },
      { op: 'remove', id: 'n1' },
      { op: 'set', id: 'n1', hidden: true },
    ])
    expect(ops).toHaveLength(6)
    expect(ops[3]).toEqual({ op: 'rename', id: 'n1', name: '新名字' })
  })

  it('不认识的东西一律拒绝，不猜', () => {
    const bad: unknown[] = [
      'not an array',
      [],
      [{ op: 'move', id: 'n1' }], // 缺坐标
      [{ op: 'move', id: 'n1', x: 1, y: NaN }],
      [{ op: 'move', id: 'n1', x: 1, y: 1e9 }],
      [{ op: 'move', x: 1, y: 2 }], // 缺 id
      [{ op: 'add', kind: 'group' }], // 不让 AI 直接建组合
      [{ op: 'add', kind: 'text', dir: 'x' }],
      [{ op: 'rename', id: 'n1', name: '   ' }],
      [{ op: 'set', id: 'n1' }],
      [{ op: 'explode', id: 'n1' }],
      [{ op: 'remove', id: '' }],
    ]
    for (const input of bad) {
      expect(() => parseOps(input), JSON.stringify(input)).toThrow()
    }
  })

  it('一次操作数有上限', () => {
    const many = Array.from({ length: MAX_OPS + 1 }, () => ({ op: 'remove', id: 'n1' }))
    expect(() => parseOps(many)).toThrow()
  })
})

describe('applyOps —— 整份生效，或整份拒绝', () => {
  it('add 自动找空位，并能设文本内容', () => {
    const result = applyOps([], parseOps([{ op: 'add', kind: 'text', text: '销售看板' }]), page)
    expect(result.nodes).toHaveLength(1)
    expect((result.nodes[0].props as { text: string }).text).toBe('销售看板')
    // 自动落位：夹在画布内
    expect(result.nodes[0].x).toBeGreaterThanOrEqual(0)
    expect(result.nodes[0].x + result.nodes[0].w).toBeLessThanOrEqual(page.width)
    expect(result.lines[0].op).toBe('add')
  })

  it('move / resize / rename / remove / set 各改一处', () => {
    const nodes = [node()]
    expect(
      applyOps(nodes, parseOps([{ op: 'move', id: 'n1', x: 99, y: 88 }]), page).nodes[0],
    ).toMatchObject({ x: 99, y: 88 })
    expect(
      applyOps(nodes, parseOps([{ op: 'resize', id: 'n1', w: 300, h: 90 }]), page).nodes[0],
    ).toMatchObject({ w: 300, h: 90 })
    expect(
      applyOps(nodes, parseOps([{ op: 'rename', id: 'n1', name: '图表' }]), page).nodes[0].name,
    ).toBe('图表')
    expect(applyOps(nodes, parseOps([{ op: 'remove', id: 'n1' }]), page).nodes).toHaveLength(0)
    expect(
      applyOps(nodes, parseOps([{ op: 'set', id: 'n1', hidden: true }]), page).nodes[0].hidden,
    ).toBe(true)
  })

  it('任何一个 id 对不上 → 整份拒绝（不做"部分成功"）', () => {
    const nodes = [node()]
    expect(() =>
      applyOps(
        nodes,
        parseOps([
          { op: 'rename', id: 'n1', name: 'ok' },
          { op: 'move', id: 'ghost', x: 1, y: 1 },
        ]),
        page,
      ),
    ).toThrow(/ghost/)
  })

  it('**锁定的组件不会被移动 / 改尺寸 / 删除**，但改名与显隐照旧', () => {
    const nodes = [node({ locked: true })]

    const moved = applyOps(nodes, parseOps([{ op: 'move', id: 'n1', x: 500, y: 500 }]), page)
    expect(moved.nodes[0]).toMatchObject({ x: 10, y: 20 }) // 没动
    expect(moved.skippedLocked).toEqual(['文本1'])

    const resized = applyOps(nodes, parseOps([{ op: 'resize', id: 'n1', w: 999, h: 999 }]), page)
    expect(resized.nodes[0]).toMatchObject({ w: 200, h: 60 })

    const removed = applyOps(nodes, parseOps([{ op: 'remove', id: 'n1' }]), page)
    expect(removed.nodes).toHaveLength(1)

    // 改名 / 显隐不属于"位置与尺寸"，锁定不该拦它们
    expect(
      applyOps(nodes, parseOps([{ op: 'rename', id: 'n1', name: '新' }]), page).nodes[0].name,
    ).toBe('新')
    expect(
      applyOps(nodes, parseOps([{ op: 'set', id: 'n1', hidden: true }]), page).nodes[0].hidden,
    ).toBe(true)
  })

  it('多步操作按顺序叠加（后面的看得见前面的结果）', () => {
    const result = applyOps(
      [node()],
      parseOps([
        { op: 'rename', id: 'n1', name: '标题' },
        { op: 'add', kind: 'text', text: '副标题' },
        { op: 'move', id: 'n1', x: 0, y: 0 },
      ]),
      page,
    )
    expect(result.nodes).toHaveLength(2)
    expect(result.nodes[0]).toMatchObject({ name: '标题', x: 0, y: 0 })
    expect(result.lines.map((l) => l.op)).toEqual(['rename', 'add', 'move'])
  })
})

describe('changes —— 画布高亮要画在哪儿', () => {
  it('每一步都产出一条带矩形的改动记录，种类分得清', () => {
    const result = applyOps(
      [node({ id: 'a' }), node({ id: 'b', x: 300, y: 300 })],
      parseOps([
        { op: 'remove', id: 'a' },
        { op: 'move', id: 'b', x: 500, y: 400 },
        { op: 'add', kind: 'text', text: '新标题' },
      ]),
      page,
    )
    expect(result.changes.map((c) => c.kind)).toEqual(['remove', 'update', 'add'])
    // remove 用**原**矩形（高亮要框在它现在待的地方）
    expect(result.changes[0].rect).toMatchObject({ x: 10, y: 20 })
    // move 用**新**矩形（高亮要框在它要去的地方）
    expect(result.changes[1].rect).toMatchObject({ x: 500, y: 400 })
    // add 的矩形来自自动落位，必须在画布内
    const added = result.changes[2].rect
    expect(added.x).toBeGreaterThanOrEqual(0)
    expect(added.x + added.w).toBeLessThanOrEqual(page.width)
  })

  it('被锁住跳过的操作**不进**高亮（没发生的事不该画出来）', () => {
    const result = applyOps(
      [node({ id: 'a', locked: true })],
      parseOps([{ op: 'move', id: 'a', x: 999, y: 999 }]),
      page,
    )
    expect(result.changes).toEqual([])
    expect(result.skippedLocked).toEqual(['文本1'])
  })
})

describe('summarizePatch —— 给确认卡片看的人话', () => {
  it('按操作类型计数，并如实报告跳过的锁定项', () => {
    const { lines, skippedLocked } = applyOps(
      [node({ id: 'a' }), node({ id: 'b' }), node({ id: 'c', locked: true, name: '锁着的' })],
      parseOps([
        { op: 'remove', id: 'a' },
        { op: 'move', id: 'b', x: 1, y: 1 },
        { op: 'move', id: 'c', x: 1, y: 1 },
      ]),
      page,
    )
    const text = summarizePatch(lines, skippedLocked)
    expect(text).toContain('删除 1')
    expect(text).toContain('移动 1')
    expect(text).toContain('跳过锁定 1')
  })
})

describe('style / group —— 完整可视化要的两类操作（2026-11-20）', () => {
  it('文本可以改字号 / 字重 / 颜色 / 对齐 / 文字 / 填充', () => {
    const props = { text: '标题', size: 24, weight: 600, color: '#1d2532', align: 'left' }
    const nodes = [node({ props: props as PageNode['props'] })]
    const result = applyOps(
      nodes,
      parseOps([
        {
          op: 'style',
          id: 'n1',
          style: { text: '销售看板', size: 32, weight: 700, align: 'center' },
          fill: '#ffffff',
        },
      ]),
      page,
    )
    expect(result.nodes[0].props).toMatchObject({
      text: '销售看板',
      size: 32,
      weight: 700,
      align: 'center',
      color: '#1d2532',
    })
    expect(result.nodes[0].fill).toBe('#ffffff')
    expect(result.lines[0].label).toContain('字号 32')
  })

  it('样式值域与后端同一套：越界 / 错类型 / 错组件都拒', () => {
    const nodes = [node()]
    expect(() =>
      applyOps(nodes, parseOps([{ op: 'style', id: 'n1', style: { size: 4 } }]), page),
    ).toThrow(/8–200/)
    expect(() =>
      applyOps(nodes, parseOps([{ op: 'style', id: 'n1', style: { weight: 350 } }]), page),
    ).toThrow(/400/)
    expect(() =>
      applyOps(nodes, parseOps([{ op: 'style', id: 'n1', style: { color: 'red' } }]), page),
    ).toThrow(/#rgb/)
    expect(() =>
      applyOps(nodes, parseOps([{ op: 'style', id: 'n1', style: { radius: 4 } }]), page),
    ).toThrow(/只有图片/)

    const image = node({
      kind: 'image',
      props: { src: '', fit: 'fill', radius: 0 } as PageNode['props'],
    })
    expect(() =>
      applyOps([image], parseOps([{ op: 'style', id: 'n1', style: { size: 20 } }]), page),
    ).toThrow(/只有文本/)
  })

  it('图表属性不走 patch（走 update_chart），并说清楚', () => {
    const chart = node({ kind: 'analysis', props: {} as PageNode['props'] })
    expect(() =>
      applyOps([chart], parseOps([{ op: 'style', id: 'n1', style: { palette: 'teal' } }]), page),
    ).toThrow(/update_chart/)
  })

  it('锁定不拦样式（锁定只管位置与尺寸）', () => {
    const nodes = [node({ locked: true })]
    const result = applyOps(nodes, parseOps([{ op: 'style', id: 'n1', style: { size: 40 } }]), page)
    expect((result.nodes[0].props as { size: number }).size).toBe(40)
  })

  it('成组：生成组合节点、成员指上来；解组回到顶层', () => {
    const a = node({ id: 'a', x: 0, y: 0, w: 100, h: 50 })
    const b = node({ id: 'b', x: 120, y: 0, w: 100, h: 50 })
    const grouped = applyOps(
      [a, b],
      parseOps([{ op: 'group', ids: ['a', 'b'], name: '标题组' }]),
      page,
    )
    const group = grouped.nodes.find((n) => n.kind === 'group')
    expect(group).toMatchObject({ name: '标题组' })
    expect(grouped.nodes.filter((n) => n.group_id === group!.id)).toHaveLength(2)
    expect(grouped.changes.some((c) => c.kind === 'add')).toBe(true)

    const ungrouped = applyOps(grouped.nodes, parseOps([{ op: 'ungroup', id: group!.id }]), page)
    expect(ungrouped.nodes.some((n) => n.kind === 'group')).toBe(false)
    expect(ungrouped.nodes.every((n) => n.group_id === null)).toBe(true)
  })

  it('复制：新 id、稍微错开、名字自动编号（图表也能复制）', () => {
    const nodes = [node({ id: 'a', name: '文本1' })]
    const result = applyOps(nodes, parseOps([{ op: 'duplicate', id: 'a' }]), page)
    expect(result.nodes).toHaveLength(2)
    const copy = result.nodes[1]!
    expect(copy.id).not.toBe('a')
    expect(copy.name).toBe('文本2')
    expect(result.lines[0].label).toContain('文本1')
  })

  it('成组至少两枚；ids 重复 / 不存在整份拒绝', () => {
    expect(() => parseOps([{ op: 'group', ids: ['a'] }])).toThrow(/两枚/)
    expect(() => parseOps([{ op: 'group', ids: ['a', 'a'] }])).toThrow(/重复/)
    const nodes = [node({ id: 'a' })]
    expect(() => applyOps(nodes, parseOps([{ op: 'group', ids: ['a', 'ghost'] }]), page)).toThrow(
      /ghost/,
    )
  })
})
