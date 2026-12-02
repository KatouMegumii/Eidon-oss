import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  MIN_FREE,
  alignNodes,
  boundNode,
  boundNodes,
  chooseFreePosition,
  clampWheelPan,
  distributeNodes,
  equalizeSize,
  fitScale,
  gridStepForZoom,
  gridStrokeForZoom,
  zoomFactorForWheel,
  wheelDeltaPx,
  guideSnap,
  intersects,
  marqueeHits,
  marginEdges,
  usableArea,
  minSize,
  nodeBounds,
  panForPoint,
  panToCenter,
  snapMoveDelta,
  snapResizeGuides,
} from './canvas'
import type { PageNode, PageSettings } from '../pageLayoutApi'

/** 设计稿那份默认画布：1200×840、12 列、页边距 24、列间距 16、行高 24、网格 8px */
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

describe('canvas · 相交与包围盒', () => {
  it('相交判定（gap 是"要留出的缝"）', () => {
    expect(intersects(node('a', 0, 0, 100, 100), node('b', 50, 50, 100, 100))).toBe(true)
    expect(intersects(node('a', 0, 0, 100, 100), node('b', 100, 0, 100, 100))).toBe(false)
    expect(intersects(node('a', 0, 0, 100, 100), node('b', 110, 0, 100, 100), 16)).toBe(true)
  })

  it('包围盒 = 所有组件的并集', () => {
    expect(nodeBounds([node('a', 10, 20, 100, 50), node('b', 200, 300, 50, 50)])).toEqual({
      x: 10,
      y: 20,
      w: 240,
      h: 330,
    })
  })
})

describe('canvas · 夹进画布', () => {
  it('越界回到画布内、尺寸不小于下限', () => {
    const out = boundNode(page(), node('a', 2000, -50, 10, 10))
    expect(out.w).toBe(MIN_FREE.w)
    expect(out.h).toBe(MIN_FREE.h)
    expect(out.x).toBe(1200 - MIN_FREE.w)
    expect(out.y).toBe(0)
  })

  it('整页夹一遍（读回来 / 改画布尺寸后用）', () => {
    const out = boundNodes(page({ width: 400, height: 400 }), [node('a', 900, 900, 900, 900)])
    expect(out[0].x + out[0].w).toBeLessThanOrEqual(400)
    expect(out[0].y + out[0].h).toBeLessThanOrEqual(400)
  })
})

describe('canvas · free 模式：找空位 / 吸附 / 参考线', () => {
  it('新组件找第一个不重叠的落点', () => {
    // 横向被占满 → 只能换行
    const pos = chooseFreePosition(page(), [node('a', 0, 24, 1200, 64)], 500, 64)
    expect(pos.y).toBeGreaterThan(24)
    // 右边还有空位 → 就地摆
    const beside = chooseFreePosition(page(), [node('a', 24, 24, 500, 64)], 500, 64)
    expect(beside).toEqual({ x: 544, y: 24 }) // 步长 65（按宽算出来的 8 的倍数）×…
  })

  it('网格步长吸附：位移对齐到 gridSize', () => {
    const snapped = snapMoveDelta(page(), node('a', 103, 41, 100, 48), 0, 0, [], [], 1)
    expect(snapped.dx).toBe(1) // 103 → 104（最近的 8 的整数倍）
    expect(snapped.dy).toBe(-1) // 41 → 40
  })

  it('智能参考线：对齐到别的组件左边缘，并给出参考线位置', () => {
    const other = node('o', 200, 400, 100, 48)
    const bounds = { x: 204, y: 100, w: 100, h: 48 }
    const hit = guideSnap(page(), bounds, 0, 0, [], [other], 1)
    expect(hit.vRef).toBe(200)
    expect(hit.dx).toBe(-4)
  })

  it('关掉吸附与参考线就原样返回', () => {
    const snapped = snapMoveDelta(
      page({ snap: false, guides: false }),
      node('a', 103, 41),
      5,
      5,
      [],
      [],
      1,
    )
    expect([snapped.dx, snapped.dy]).toEqual([5, 5])
  })

  it('用户参考线是吸附目标：拖到它附近就贴住，并给出对齐线位置', () => {
    // 纵线只提供 x；组件左缘 304 离它 4px（阈值 5）→ 吸到 300
    const guides = [{ id: 'g1', axis: 'v' as const, pos: 300 }]
    const hit = guideSnap(page(), { x: 304, y: 100, w: 100, h: 48 }, 0, 0, [], [], 1, guides)
    expect(hit.vRef).toBe(300)
    expect(hit.dx).toBe(-4)
    // 横线只提供 y
    const hGuides = [{ id: 'g2', axis: 'h' as const, pos: 200 }]
    const hitY = guideSnap(page(), { x: 100, y: 204, w: 100, h: 48 }, 0, 0, [], [], 1, hGuides)
    expect(hitY.hRef).toBe(200)
    expect(hitY.dy).toBe(-4)
  })

  it('snapMoveDelta 默认就把用户参考线算进去（不用另开开关）', () => {
    const guides = [{ id: 'g1', axis: 'h' as const, pos: 200 }]
    const snapped = snapMoveDelta(
      page({ snap: false }),
      node('a', 100, 204),
      0,
      0,
      [],
      [],
      1,
      guides,
    )
    expect(snapped.dy).toBe(-4)
    expect(snapped.guides?.hRef).toBe(200)
  })

  it('Alt = 临时忽略吸附（网格与参考线都放行，照设计稿"忽略吸附 Alt + 拖动"）', () => {
    const guides = [{ id: 'g1', axis: 'v' as const, pos: 300 }]
    const alt = snapMoveDelta(page(), node('a', 303, 41), 5, 5, [], [], 1, guides, true)
    expect([alt.dx, alt.dy]).toEqual([5, 5])
    expect(alt.guides).toBeNull()
  })

  /**
   * **网格与参考线是竞争候选**（用户 2026-10-13："默认吸附移动+改大小这个测试还是不行，开启吸附
   * 网格的情况下，还是吸附网格，我认为吸附网格和这个不冲突啊"）。
   *
   * 上一轮是"先量化、再把量化结果拉向参考线"：网格线永远在量化位置附近，参考线几乎总输。
   * 现在两者都按**原始（未吸附）**位置量距离，近者胜、平手参考线胜（见 `pickCandidate`）。
   * 下面每一条都断言**精确坐标**：吸错候选、吸错轴、或"平手让给网格"都会红。
   */
  it('竞争候选：参考线更近（差 2）就参考线赢，哪怕最近的网格线只差 5', () => {
    // gridSize 12：原始左缘 307，最近网格线 312（差 5）；参考线 305（差 2）→ 参考线赢
    const guides = [{ id: 'g1', axis: 'v' as const, pos: 305 }]
    const snapped = snapMoveDelta(
      page({ gridSize: 12 }),
      node('a', 305, 100),
      2,
      0,
      [],
      [],
      1,
      guides,
    )
    expect(snapped.dx).toBe(0) // 305 + 0 = 305（**不是**网格线 312）
    expect(snapped.guides?.vRef).toBe(305)
  })

  it('竞争候选：网格更近（差 3）就网格赢，参考线在阈值内也不让路、不出对齐线', () => {
    // gridSize 8：原始左缘 307，最近网格线 304（差 3）；参考线 303（差 4，仍在阈值 5 内）→ 网格赢
    const guides = [{ id: 'g1', axis: 'v' as const, pos: 303 }]
    const snapped = snapMoveDelta(page(), node('a', 305, 100), 2, 0, [], [], 1, guides)
    expect(snapped.dx).toBe(-1) // 305 − 1 = 304（网格线）
    expect(snapped.guides?.vRef ?? null).toBeNull()
  })

  it('竞争候选：参考线差 6（阈值外）、网格差 2 → 网格赢（对照：阈值那道门还在）', () => {
    const guides = [{ id: 'g1', axis: 'v' as const, pos: 300 }]
    const snapped = snapMoveDelta(page(), node('a', 306, 100), 0, 0, [], [], 1, guides)
    expect(snapped.dx).toBe(-2) // 306 − 2 = 304
    expect(snapped.guides).toBeNull()
  })

  it('竞争候选：**平手**时参考线赢（原始 307：网格 304 差 3、参考线 310 差 3）', () => {
    const guides = [{ id: 'g1', axis: 'v' as const, pos: 310 }]
    const snapped = snapMoveDelta(page(), node('a', 305, 100), 2, 0, [], [], 1, guides)
    expect(snapped.dx).toBe(5) // 305 + 5 = 310
    expect(snapped.guides?.vRef).toBe(310)
  })

  it('竞争候选**逐轴独立**：X 网格赢、Y 参考线赢（纵线不参与 Y、横线不参与 X）', () => {
    // 原始 (307, 203)：X 网格 304（差 3）胜过纵线 303（差 4）；Y 横线 201（差 2）胜过网格 200（差 3）
    const guides = [
      { id: 'gv', axis: 'v' as const, pos: 303 },
      { id: 'gh', axis: 'h' as const, pos: 201 },
    ]
    const snapped = snapMoveDelta(page(), node('a', 305, 200), 2, 3, [], [], 1, guides)
    expect(snapped.dx).toBe(-1) // 304（网格）
    expect(snapped.dy).toBe(1) // 201（参考线）
    expect(snapped.guides).toEqual({ vRef: null, hRef: 201, dx: -1, dy: 1 })
  })

  it('改大小同样吸参考线：拖哪条边就吸哪条边（对面那条边不动）', () => {
    const v = [{ id: 'g1', axis: 'v' as const, pos: 700 }]
    const h = [{ id: 'g2', axis: 'h' as const, pos: 300 }]
    const box = { x: 100, y: 200, w: 603, h: 64 } // 右缘 703、离 700 差 3

    // 拖右边缘 → 右缘吸到 700，宽度跟着变（左缘不动）
    const east = snapResizeGuides(box, 'e', v, 1)
    expect(east.box).toEqual({ x: 100, y: 200, w: 600, h: 64 })
    expect(east.vRef).toBe(700)

    // 拖左边缘 → 左缘吸到 700（x 变、右缘不动）
    const west = snapResizeGuides({ x: 703, y: 200, w: 100, h: 64 }, 'w', v, 1)
    expect(west.box).toEqual({ x: 700, y: 200, w: 103, h: 64 })
    expect(west.vRef).toBe(700)

    // 拖下边缘 → 底边吸到 300
    const south = snapResizeGuides({ x: 100, y: 200, w: 100, h: 103 }, 's', h, 1)
    expect(south.box).toEqual({ x: 100, y: 200, w: 100, h: 100 })
    expect(south.hRef).toBe(300)

    // 角把手：两条边各自吸自己那条轴（se = 右缘 + 底边）
    const se = snapResizeGuides({ x: 100, y: 200, w: 603, h: 103 }, 'se', [...v, ...h], 1)
    expect(se.box).toEqual({ x: 100, y: 200, w: 600, h: 100 })
    expect([se.vRef, se.hRef]).toEqual([700, 300])
  })

  it('改大小吸参考线：超出阈值 / 那条轴没有参考线 / 只拖另一条轴 → 原样返回', () => {
    const v = [{ id: 'g1', axis: 'v' as const, pos: 700 }]
    // 差 6 > 阈值 5 → 不吸
    expect(snapResizeGuides({ x: 100, y: 0, w: 606, h: 64 }, 'e', v, 1).box.w).toBe(606)
    expect(snapResizeGuides({ x: 100, y: 0, w: 606, h: 64 }, 'e', v, 1).vRef).toBeNull()
    // 只拖下边缘（'s'）：横轴不参与，纵轴也没有参考线 → 原样
    const south = snapResizeGuides({ x: 100, y: 0, w: 606, h: 64 }, 's', v, 1)
    expect(south.box).toEqual({ x: 100, y: 0, w: 606, h: 64 })
    expect([south.vRef, south.hRef]).toEqual([null, null])
    // 空参考线表 → 原样
    expect(snapResizeGuides({ x: 100, y: 0, w: 603, h: 64 }, 'e', [], 1).box.w).toBe(603)
    // 阈值按屏幕像素给：缩放 0.5 时同样的 6px 画布距离 = 3 屏幕 px → 吸得上
    expect(snapResizeGuides({ x: 100, y: 0, w: 606, h: 64 }, 'e', v, 0.5).box.w).toBe(600)
  })

  /**
   * **改大小那条路**也把网格与参考线当竞争候选（用户："默认吸附移动+改大小这个测试还是不行"）：
   * 网格候选还是改动前那条量化（`e`/`s` 量化尺寸、`w`/`n` 量化位置），但距离按**原始边位置**量。
   * 每一条都断言精确的 `box` 与 `vRef`。
   */
  it('改大小 · 竞争候选：参考线更近（差 2）就参考线赢，哪怕网格只差 5', () => {
    // 拖左边缘：原始 x 307，网格 312（差 5）；参考线 305（差 2）→ 参考线赢
    const v = [{ id: 'g1', axis: 'v' as const, pos: 305 }]
    const hit = snapResizeGuides({ x: 307, y: 0, w: 100, h: 64 }, 'w', v, 1, 12)
    expect(hit.box).toEqual({ x: 305, y: 0, w: 102, h: 64 }) // 右缘 407 不动
    expect(hit.vRef).toBe(305)
  })

  it('改大小 · 竞争候选：网格更近（差 3）就网格赢，参考线在阈值内也不让路', () => {
    // 拖左边缘：原始 x 307，网格 304（差 3）；参考线 303（差 4，仍在阈值内）→ 网格赢、不出线
    const v = [{ id: 'g1', axis: 'v' as const, pos: 303 }]
    const hit = snapResizeGuides({ x: 307, y: 0, w: 100, h: 64 }, 'w', v, 1, 8)
    expect(hit.box).toEqual({ x: 304, y: 0, w: 103, h: 64 })
    expect(hit.vRef).toBeNull()
  })

  it('改大小 · 竞争候选：**平手**时参考线赢', () => {
    // 原始 x 307：网格 304（差 3）、参考线 310（差 3）→ 参考线赢
    const v = [{ id: 'g1', axis: 'v' as const, pos: 310 }]
    const hit = snapResizeGuides({ x: 307, y: 0, w: 100, h: 64 }, 'w', v, 1, 8)
    expect(hit.box).toEqual({ x: 310, y: 0, w: 97, h: 64 })
    expect(hit.vRef).toBe(310)
  })

  it('改大小 · 竞争候选：参考线差 6（阈值外）、网格差 2 → 网格赢（对照）', () => {
    // 拖右边缘：原始右缘 306（x=100, w=206）；网格量化尺寸 206 → 208（边 308，差 2）；
    // 参考线 300 差 6 → 阈值外 → 网格
    const v = [{ id: 'g1', axis: 'v' as const, pos: 300 }]
    const hit = snapResizeGuides({ x: 100, y: 0, w: 206, h: 64 }, 'e', v, 1, 8)
    expect(hit.box.w).toBe(208)
    expect(hit.vRef).toBeNull()
  })

  it('改大小 · 右边缘：网格量化的是**尺寸**，但距离按原始边量 —— 参考线更近就参考线赢', () => {
    // 原始右缘 306：网格量化尺寸 206 → 208（边 308，差 2）；参考线 305（差 1）→ 参考线赢
    const v = [{ id: 'g1', axis: 'v' as const, pos: 305 }]
    const hit = snapResizeGuides({ x: 100, y: 0, w: 206, h: 64 }, 'e', v, 1, 8)
    expect(hit.box.w).toBe(205)
    expect(hit.vRef).toBe(305)
  })

  it('改大小 · 对照：网格关、参考线也在阈值外 → 原样返回（不吸任何东西）', () => {
    const v = [{ id: 'g1', axis: 'v' as const, pos: 700 }]
    const hit = snapResizeGuides({ x: 100, y: 0, w: 606, h: 64 }, 'e', v, 1, null)
    expect(hit.box).toEqual({ x: 100, y: 0, w: 606, h: 64 })
    expect([hit.vRef, hit.hRef]).toEqual([null, null])
  })
})

describe('canvas · 对齐 / 分布 / 统一尺寸 / 框选', () => {
  it('对齐到画布（单选默认就是对画布）', () => {
    const out = alignNodes(page(), [node('a', 100, 100)], 'left', true)
    expect(out[0].x).toBe(0)
    const center = alignNodes(page(), [node('a', 100, 100, 200, 48)], 'center', true)
    expect(center[0].x).toBe((1200 - 200) / 2)
  })

  it('多选时对齐到选区包围盒', () => {
    const out = alignNodes(
      page(),
      [node('a', 0, 0, 100, 48), node('b', 300, 100, 100, 48)],
      'top',
      false,
    )
    expect(out.map((n) => n.y)).toEqual([0, 0])
  })

  it('等间距分布：≥3 枚才做，空间不足给 null', () => {
    const out = distributeNodes(
      [node('a', 0, 0, 100, 48), node('b', 300, 0, 100, 48), node('c', 1000, 0, 100, 48)],
      'h',
    )
    expect(out?.map((n) => n.x)).toEqual([0, 500, 1000]) // 间距 = (1100 − 300) / 2 = 400
    expect(distributeNodes([node('a', 0, 0, 100, 48), node('b', 10, 0, 100, 48)], 'h')).toBeNull()
    // 空间不够（总宽 > 区间）→ null
    expect(
      distributeNodes(
        [node('a', 0, 0, 100, 48), node('b', 50, 0, 100, 48), node('c', 120, 0, 100, 48)],
        'h',
      ),
    ).toBeNull()
  })

  it('统一尺寸取第一枚', () => {
    const out = equalizeSize([node('a', 0, 0, 200, 48), node('b', 300, 0, 100, 90)], 'w')
    expect(out.map((n) => n.w)).toEqual([200, 200])
  })

  it('框选命中隐藏的不算', () => {
    const hits = marqueeHits(
      [
        node('a', 10, 10, 50, 50),
        node('b', 10, 10, 50, 50, { hidden: true }),
        node('c', 500, 500, 50, 50),
      ],
      { x: 0, y: 0, w: 100, h: 100 },
    )
    expect(hits).toEqual(['a'])
  })
})

/**
 * 网格的屏幕口径（用户 2026-10-10："这俩为啥不是矢量的？……能一劳永逸修复吗？"）：
 * 描边恒约 1px（不跟着缩放变亚像素），间距掉到 4px 以下就按 2 的幂往上翻（不糊成一片）。
 */
describe('canvas · 最小尺寸（只剩自由画布一种）', () => {
  it('自由画布是 100×48；网格布局那套已随模式收掉', () => {
    expect(minSize()).toEqual(MIN_FREE)
  })
})

/**
 * 滚轮缩放（用户 2026-10-10："幅度太大了，怎么一下就干到底了，平滑一点行不"）：
 * 幅度跟**滚动距离**成比例（指数），而不是每个事件乘一个固定倍率。
 */
describe('zoomFactorForWheel · 滚轮缩放幅度', () => {
  it('向上滚放大、向下滚缩小，静止不动就是 1', () => {
    expect(zoomFactorForWheel(-100)).toBeGreaterThan(1)
    expect(zoomFactorForWheel(100)).toBeLessThan(1)
    expect(zoomFactorForWheel(0)).toBe(1)
    expect(zoomFactorForWheel(Number.NaN)).toBe(1)
  })

  it('幅度跟距离成比例：鼠标一格（100px）约 5%，滚一点点只动一点点', () => {
    expect(zoomFactorForWheel(-100)).toBeCloseTo(1.0513, 3)
    expect(zoomFactorForWheel(-4)).toBeLessThan(1.003)
    // 指数可加：两次 50px 的累积 = 一次 100px（跟事件个数无关，只跟滚过的距离有关）
    expect(zoomFactorForWheel(-50) ** 2).toBeCloseTo(zoomFactorForWheel(-100), 6)
  })

  it('单次夹在 ±8%：一次巨大的 deltaY 不会直接干到底', () => {
    expect(zoomFactorForWheel(-100000)).toBeCloseTo(1.08, 6)
    expect(zoomFactorForWheel(100000)).toBeCloseTo(0.92, 6)
  })

  it('deltaMode 1（行）/ 2（页）先归一成像素', () => {
    expect(zoomFactorForWheel(-1, 1)).toBeCloseTo(zoomFactorForWheel(-16, 0), 6)
    expect(zoomFactorForWheel(-1, 2)).toBeCloseTo(zoomFactorForWheel(-400, 0), 6)
    expect(zoomFactorForWheel(-1, 2)).toBeCloseTo(1.08, 6)
  })
})

describe('网格在屏幕上的疏密与描边', () => {
  it('间距够大时不动（factor 1）', () => {
    expect(gridStepForZoom(8, 1)).toEqual({ step: 8, factor: 1 })
    expect(gridStepForZoom(24, 0.5)).toEqual({ step: 24, factor: 1 })
    expect(gridStepForZoom(40, 0.25).factor).toBe(1) // 40 × 0.25 = 10px ≥ 4
  })

  it('缩得太小就按 2 的幂往上翻，翻完屏幕间距 ≥ 4px，而且**永远是原步长的整数倍**', () => {
    // 8px 网格缩到 25% → 屏幕上只有 2px：翻一倍到 16（正好 4px）
    expect(gridStepForZoom(8, 0.25)).toEqual({ step: 16, factor: 2 })
    // 行距 40 缩到 10% → 4px：刚好够，不翻
    expect(gridStepForZoom(40, 0.1)).toEqual({ step: 40, factor: 1 })
    // 行距 40 缩到 5% → 2px：翻一倍到 80（4px）
    expect(gridStepForZoom(40, 0.05)).toEqual({ step: 80, factor: 2 })
    for (const [step, scale] of [
      [8, 0.25],
      [2, 0.1],
      [40, 0.05],
      [16, 0.02],
    ] as const) {
      const r = gridStepForZoom(step, scale)
      expect(r.step * scale).toBeGreaterThanOrEqual(4)
      expect(r.step % step).toBe(0) // 画出来的位置仍是真网格线的子集
      expect(Math.log2(r.factor) % 1).toBe(0)
    }
  })

  it('缩放量不到（0 / NaN）时原样返回，不除零', () => {
    expect(gridStepForZoom(8, 0)).toEqual({ step: 8, factor: 1 })
    expect(gridStepForZoom(8, Number.NaN)).toEqual({ step: 8, factor: 1 })
    expect(gridStepForZoom(0, 0.5)).toEqual({ step: 0, factor: 1 })
  })

  it('描边除以缩放：屏幕上恒约 1px / 0.9px（缩到 25% 也不再是亚像素）', () => {
    expect(gridStrokeForZoom(1, 1)).toBe(1)
    expect(gridStrokeForZoom(0.25, 1)).toBe(4) // 4 画布 px × 0.25 = 1 屏幕 px
    expect(gridStrokeForZoom(0.25, 0.9)).toBeCloseTo(3.6)
    expect(gridStrokeForZoom(2, 1)).toBe(0.5) // 放大时反而变细，屏幕上仍是 1px
    expect(gridStrokeForZoom(0, 1)).toBe(1) // 不除零
  })
})

describe('fitScale（适应页面内容：宽高都要装得下）', () => {
  it('宽受限时按宽度算（视口很宽但很矮之外的情形）', () => {
    // 视口 1000×2000：宽度可用的 936 / 1200 = 0.78 是小的那个
    expect(fitScale(1000, 2000, 1200, 840)).toBeCloseTo(936 / 1200, 5)
  })

  it('高受限时按高度算（这条就是 2026-10-10 用户报的"只有宽度完整展示"）', () => {
    // 视口 1000×500：高度可用的 382 / 840 = 0.455 比宽度的 0.78 小
    expect(fitScale(1000, 500, 1200, 840)).toBeCloseTo(382 / 840, 5)
  })

  it('整页都装得下：结果乘上画布尺寸不超过视口', () => {
    const s = fitScale(700, 620, 1200, 840)
    expect(1200 * s).toBeLessThanOrEqual(700 - 64 + 0.001)
    expect(840 * s).toBeLessThanOrEqual(620 - 118 + 0.001)
  })

  it('页面比视口小的时候不放大到夸张（封顶 1.5）', () => {
    expect(fitScale(4000, 4000, 400, 300)).toBe(1.5)
  })

  it('视口量不到（0）时给下限，不返回 0 或负数', () => {
    const s = fitScale(0, 0, 1200, 840)
    expect(s).toBeGreaterThan(0)
    expect(Number.isFinite(s)).toBe(true)
  })
})

/**
 * 平移（J，2026-10-13）：视口是**一层变换**（`pan` + `scale`），不是滚动容器。
 *
 * 这里钉两件事：① 换算只有 `panForPoint` / `panToCenter` 一条口径（居中与光标锚点共用）；
 * ② 滚动模型那套脚手架（320px 余量、`min-width:calc(100% + 640px)`、`margin:auto` 居中、
 * `scrollToCenterPoint`）**整套退场了** —— CSS 与源码里都不许再出现，否则就是"半死机制"。
 */
describe('平移（pan-offset 视口，无界）', () => {
  const PAGE_W = 1200
  const PAGE_H = 840

  it('panForPoint：把画布点放到目标屏幕位置（pan = 目标 − 点 × 缩放）', () => {
    expect(panForPoint(300, 200, 1)).toBe(100)
    expect(panForPoint(300, 200, 1.0513)).toBeCloseTo(300 - 200 * 1.0513, 6)
    // 负数 / 大数都是合法值：平移**没有边界**（这正是这一轮要的）
    expect(panForPoint(0, 5000, 2)).toBe(-10000)
    expect(panForPoint(100, -5000, 2)).toBe(10100)
  })

  it('panToCenter：把画布点挪到视区中心（缩略图拖动与"适应页面内容"共用）', () => {
    expect(panToCenter(600, 1, 800)).toBe(-200) // 800/2 − 600
    expect(panToCenter(0, 1, 600)).toBe(300)
    expect(panToCenter(600, 0.5, 800)).toBe(100) // 屏幕上 300
  })

  /**
   * 滚轮是**有界**的（拖动才是无界）：用户 2026-10-13
   * "滚动不要超出视区限制，但是拖动模式可以"。
   */
  it('clampWheelPan：内容装得下时该轴**纹丝不动**', () => {
    // 内容 ≤ 视口 → 无论滚多少、从哪滚，都不动（没得滚的滚动条也不会动）
    expect(clampWheelPan(0, -100, 300, 800)).toBe(0)
    expect(clampWheelPan(250, 100, 300, 800)).toBe(250) // 居中位置 + 滚轮 = 还是居中位置
    expect(clampWheelPan(-9999, 100, 300, 800)).toBe(-9999)
  })

  it('clampWheelPan：内容比视口大时，滚到页面/视口边缘就停', () => {
    // 内容 1200、视口 800 → 允许 pan ∈ [−400, 0]
    expect(clampWheelPan(0, -50, 1200, 800)).toBe(-50) // 在范围内：正常滚
    expect(clampWheelPan(-50, -50, 1200, 800)).toBe(-100)
    expect(clampWheelPan(-350, -100, 1200, 800)).toBe(-400) // 夹在下界（页面右缘贴视口右缘）
    expect(clampWheelPan(-400, -100, 1200, 800)).toBe(-400) // 已经到底：不动
    expect(clampWheelPan(-50, 100, 1200, 800)).toBe(0) // 夹在上界（页面左缘贴视口左缘）
    expect(clampWheelPan(0, 100, 1200, 800)).toBe(0) // 已经在顶：不动
  })

  it('clampWheelPan：拖动甩出范围之后，滚轮**只朝范围方向**放行（不硬拽回来）', () => {
    // 拖动把页面甩到 pan=−2000（内容 1200、视口 800 → 范围 [−400, 0]）
    // 继续往外滚（更负）→ 被吃掉；往回滚 → 放行，直到重新进入范围
    expect(clampWheelPan(-2000, -100, 1200, 800)).toBe(-2000)
    expect(clampWheelPan(-2000, 100, 1200, 800)).toBe(-1900)
    // 另一侧：pan=+900（甩到右边），往外（更正）被吃掉，往回放行
    expect(clampWheelPan(900, 100, 1200, 800)).toBe(900)
    expect(clampWheelPan(900, -100, 1200, 800)).toBe(800)
    // 一次大滚动直接冲过范围时，仍然夹在范围内（不会冲到另一头之外）
    expect(clampWheelPan(-2000, 5000, 1200, 800)).toBe(0)
  })

  it('「适应页面内容」两轴都**精确**居中（页面中心 = 视口中心），且不夹取', () => {
    const cases = [
      [752, 726, 0.5],
      [1392, 1006, 1.2],
      [272, 400, 0.1],
    ] as const
    for (const [vpW, vpH, s] of cases) {
      const frameW = PAGE_W * s
      const frameH = PAGE_H * s
      const px = panToCenter(PAGE_W / 2, s, vpW)
      const py = panToCenter(PAGE_H / 2, s, vpH)
      // 居中 = 两侧余量相等，也就是 `(视口 − 页面) / 2`
      expect(px).toBeCloseTo((vpW - frameW) / 2, 6)
      expect(py).toBeCloseTo((vpH - frameH) / 2, 6)
      // 反过来说：页面中心 + pan 落在视口中心
      expect(px + frameW / 2).toBeCloseTo(vpW / 2, 6)
      expect(py + frameH / 2).toBeCloseTo(vpH / 2, 6)
    }
  })

  it('滚轮位移归一：像素/行/页三档（平移与缩放共用同一份口径）', () => {
    expect(wheelDeltaPx(12, 0)).toBe(12)
    expect(wheelDeltaPx(3, 1)).toBe(48)
    expect(wheelDeltaPx(2, 2)).toBe(800)
    expect(wheelDeltaPx(Number.NaN, 0)).toBe(0)
    // 缩放那条路仍按归一后的距离算（一格 100px ≈ 5%）
    expect(zoomFactorForWheel(100)).toBeCloseTo(Math.exp(-0.05), 6)
    expect(zoomFactorForWheel(1, 1)).toBeCloseTo(Math.exp(-16 * 0.0005), 6)
  })

  it('滚动模型那套脚手架**整套退场**（CSS + 源码都不许再有）', () => {
    const css = readFileSync(
      resolve(process.cwd(), 'src/products/canvas/dashboardBuilder.css'),
      'utf8',
    )
    const rule = (selector: string) => {
      const i = css.indexOf(`\n${selector}`)
      expect(i, `找不到规则：${selector}`).toBeGreaterThan(-1)
      // 去掉注释：规则块的注释里会**解释**被删掉的声明（比如 min-width），不能算命中
      return css.slice(i + 1, css.indexOf('}', i) + 1).replace(/\/\*[\s\S]*?\*\//g, '')
    }
    // 视口不滚了（没有滚动条、也没有滚动范围）
    expect(rule('.dash .stage-viewport {')).toContain('overflow:hidden')
    // 320px 余量那条 calc 一条都不留（注释里提到它不算 —— 先去掉注释再查）
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toContain('calc(100% + 640px)')
    const host = rule('.dash .paper-host {')
    expect(host).not.toContain('min-width')
    expect(host).not.toContain('min-height')
    expect(host).not.toContain('padding')
    expect(host).not.toContain('display:flex')
    // 居中不再靠 `margin:auto`（那是滚动模型的 hack）；frame 只由 translate 摆放
    expect(rule('.dash .paper-frame {')).not.toContain('margin:auto')
    expect(rule('.dash .paper-frame {')).toContain('position:absolute')
    // 源码里不许再出现滚动口径的标识符 / 属性
    const canvasSrc = readFileSync(resolve(process.cwd(), 'src/lib/pageEditor/canvas.ts'), 'utf8')
    const canvasComp = readFileSync(
      resolve(process.cwd(), 'src/products/canvas/PageCanvas.tsx'),
      'utf8',
    )
    for (const gone of ['PAN_SLACK_PX', 'panContentSize', 'scrollToCenterPoint']) {
      expect(canvasSrc, `canvas.ts 里不该再有 ${gone}`).not.toContain(gone)
      expect(canvasComp, `PageCanvas 里不该再有 ${gone}`).not.toContain(gone)
    }
    for (const gone of ['scrollLeft', 'scrollTop', 'frameAt']) {
      expect(canvasComp, `PageCanvas 里不该再有 ${gone}`).not.toContain(gone)
    }
  })
})

describe('可用范围（页边距）· 2026-10-14', () => {
  const withMargins = (over: Partial<PageSettings> = {}): PageSettings => ({
    ...page(),
    marginTop: 40,
    marginRight: 20,
    marginBottom: 60,
    marginLeft: 80,
    ...over,
  })

  it('usableArea = 画布去掉四边（四边各自算，不对称也对）', () => {
    // 1200×840 的画布，四边 80/20/40/60
    expect(usableArea(withMargins())).toEqual({ x: 80, y: 40, w: 1100, h: 740 })
  })

  it('退化兜底：两边边距之和 ≥ 画布尺寸时**退回整块画布**（不是负尺寸）', () => {
    // 左右加起来 2400 > 1200
    expect(usableArea(withMargins({ marginLeft: 1200, marginRight: 1200 }))).toEqual({
      x: 0,
      y: 0,
      w: 1200,
      h: 840,
    })
    expect(usableArea(withMargins({ marginTop: 900, marginBottom: 900 }))).toEqual({
      x: 0,
      y: 0,
      w: 1200,
      h: 840,
    })
  })

  it('虚线**逐边**给：边距为 0 的那条不画（用户 2026-10-14）', () => {
    // 只有上和左非零 → 只出 top / left 两条
    expect(
      marginEdges(withMargins({ marginTop: 40, marginRight: 0, marginBottom: 0, marginLeft: 80 })),
    ).toEqual({ top: true, right: false, bottom: false, left: true })
    // 四边都非零 → 四条都出
    expect(marginEdges(withMargins())).toEqual({
      top: true,
      right: true,
      bottom: true,
      left: true,
    })
    // 四边全 0 → 一条都不出（那时"可用范围 = 整块画布"）
    expect(
      marginEdges(withMargins({ marginTop: 0, marginRight: 0, marginBottom: 0, marginLeft: 0 })),
    ).toEqual({ top: false, right: false, bottom: false, left: false })
    // 退化（两边之和 ≥ 尺寸 → usableArea 已退回整块画布）→ 一条都不出，
    // 否则这些线会全落在画布边上
    expect(marginEdges(withMargins({ marginLeft: 900, marginRight: 900 }))).toEqual({
      top: false,
      right: false,
      bottom: false,
      left: false,
    })
  })

  it('网格吸附的**基准移到可用范围左上角**（所见即所吸）', () => {
    // 网格步长 8、左边距 5 → 网格线在 5,13,21…；把组件拖到 x≈13 应吸到 13（而不是 16）
    const p = withMargins({
      marginLeft: 5,
      marginTop: 0,
      gridSize: 8,
      snap: true,
      gridVisible: true,
    })
    const bounds = { x: 13, y: 100, w: 100, h: 50 }
    const r = snapMoveDelta(p, bounds, 0.4, 0, [], [], 1)
    // 13.4 距离 13（基准 5 上的网格线）比距离 16 更近 → 吸到 13
    expect(bounds.x + r.dx).toBe(13)
  })

  it('页边距四条边是吸附目标（软引导：吸过去但不阻挡）', () => {
    const p = withMargins({
      marginLeft: 80,
      gridSize: 8,
      snap: false,
      gridVisible: false,
      guides: true,
    })
    // 网格关掉，只剩参考线那一套 —— 靠近左边距(80)应吸到 80
    const bounds = { x: 78, y: 300, w: 100, h: 50 }
    const r = snapMoveDelta(p, bounds, 0, 0, [], [], 1)
    expect(bounds.x + r.dx).toBe(80)
    // 而且它**不阻挡**：拖到 200 这种远处就落在 200，不会被拉回 80
    const far = { x: 200, y: 300, w: 100, h: 50 }
    expect(far.x + snapMoveDelta(p, far, 0, 0, [], [], 1).dx).toBe(200)
  })
})
