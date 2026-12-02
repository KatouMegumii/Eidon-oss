import { describe, it, expect } from 'vitest'
import type { ChatItem } from './transcript'
import {
  AT_BOTTOM_PX,
  READING_LINE_MAX_PX,
  RAIL_INSET_PX,
  TURN_PREVIEW_HEIGHT_PX,
  TURN_PROMPT_LIMIT,
  TURN_RESPONSE_LIMIT,
  TURN_SPACING_PX,
  activeTurnIndex,
  buildTurnMarks,
  markCenter,
  markTop,
  previewText,
  previewTopFor,
  previewTopWithin,
  railContentHeight,
  readingLineFor,
} from './turnRail'

const item = (over: Partial<ChatItem> = {}): ChatItem => ({
  id: 'i1',
  index: 0,
  role: 'user',
  text: '',
  thinking: '',
  streaming: false,
  error: null,
  stopped: false,
  tools: [],
  ...over,
})

describe('轮次轨道：文本预算（照 DSH）', () => {
  it('空白折叠成一行；含省略号在内不超过预算', () => {
    expect(previewText('  第一行\n第二行   第三行  ', 50)).toBe('第一行 第二行 第三行')
    expect(previewText('短句', 50)).toBe('短句')
    // DSH 的 preview()：`limit − 1` + `…`，总长**正好**是 limit。
    expect(previewText('a'.repeat(TURN_PROMPT_LIMIT), TURN_PROMPT_LIMIT)).toBe(
      `${'a'.repeat(TURN_PROMPT_LIMIT - 1)}…`,
    )
    expect(previewText('a'.repeat(TURN_PROMPT_LIMIT - 1), TURN_PROMPT_LIMIT)).toBe(
      'a'.repeat(TURN_PROMPT_LIMIT - 1),
    )
  })

  it('超预算截到 limit − 1 再补 …（截断前把尾部空白吃掉）', () => {
    const out = previewText('a'.repeat(TURN_PROMPT_LIMIT + 10), TURN_PROMPT_LIMIT)
    expect(out).toBe(`${'a'.repeat(TURN_PROMPT_LIMIT - 1)}…`)
    expect(out).toHaveLength(TURN_PROMPT_LIMIT)
    expect(previewText('字 '.repeat(80), 10)).toBe('字 字 字 字 字…')
  })
})

describe('轮次轨道：几何（照 DSH 的 paddingStart = 1）', () => {
  it('首枚刻度中心在 6px，盒子顶边在 1px', () => {
    expect(RAIL_INSET_PX).toBe(6)
    expect(markTop(0)).toBe(1)
    expect(markCenter(0)).toBe(6)
    expect(markCenter(11)).toBe(116)
    expect(markTop(3)).toBe(31)
  })

  it('内容总高 = n × 10 + 2（不是 n × 10 + 12）', () => {
    expect(railContentHeight(0)).toBe(0)
    expect(railContentHeight(2)).toBe(22)
    expect(railContentHeight(25)).toBe(252)
    // 与「首枚盒顶 1 + n×10 + 末枚盒底 1」一致
    expect(railContentHeight(25)).toBe(markTop(24) + TURN_SPACING_PX + 1)
  })
})

describe('轮次轨道：阅读线与贴底阈值（照 DSH）', () => {
  it('阅读线 = min(96, 视口高 × 0.2)', () => {
    expect(readingLineFor(800)).toBe(96)
    expect(readingLineFor(400)).toBe(80)
    expect(readingLineFor(2000)).toBe(READING_LINE_MAX_PX)
    // 量不到高度时是 0（别拿负值/NaN 去比）
    expect(readingLineFor(0)).toBe(0)
    expect(readingLineFor(Number.NaN)).toBe(0)
  })

  it('贴底阈值是 25px（不是 2px）', () => {
    expect(AT_BOTTOM_PX).toBe(25)
  })
})

describe('轮次轨道：把 transcript 折成梯子', () => {
  it('一轮从用户消息开始；回复取这一轮最后一条带文本的助手消息', () => {
    const marks = buildTurnMarks([
      item({ id: 'u0', role: 'user', text: '它有哪些字段？' }),
      item({ id: 'a1', role: 'assistant', text: '我这就去查' }),
      item({ id: 'a2', role: 'assistant', text: '' }),
      item({ id: 'a3', role: 'assistant', text: '有 3 个字段：日期、城市、金额。' }),
      item({ id: 'u4', role: 'user', text: '按城市汇总一下' }),
      item({ id: 'a5', role: 'assistant', text: '已经按城市汇总。' }),
    ])

    expect(marks.map((m) => m.id)).toEqual(['u0', 'u4'])
    expect(marks.map((m) => m.turn)).toEqual([1, 2])
    expect(marks[0].prompt).toBe('它有哪些字段？')
    // 不是"我这就去查" —— 那一轮最后说的是这句
    expect(marks[0].response).toBe('有 3 个字段：日期、城市、金额。')
    expect(marks[1].response).toBe('已经按城市汇总。')
  })

  it('助手消息出现在第一条用户消息之前时不造轮次', () => {
    const marks = buildTurnMarks([
      item({ id: 'a0', role: 'assistant', text: '开场白' }),
      item({ id: 'u1', role: 'user', text: '问题' }),
    ])
    expect(marks).toHaveLength(1)
    expect(marks[0].id).toBe('u1')
  })

  it('纯图片的提示词保持空串（由调用方按轮次号标注）', () => {
    const marks = buildTurnMarks([
      item({ id: 'u0', role: 'user', text: '', images: [{ data: 'x', mimeType: 'image/png' }] }),
      item({ id: 'a1', role: 'assistant', text: '收到' }),
    ])
    expect(marks[0].prompt).toBe('')
    expect(marks[0].response).toBe('收到')
  })

  it('还在生成时只让**最后一轮**呼吸', () => {
    const items = [
      item({ id: 'u0', role: 'user', text: '一' }),
      item({ id: 'u1', role: 'user', text: '二' }),
    ]
    expect(buildTurnMarks(items, true).map((m) => m.busy)).toEqual([false, true])
    expect(buildTurnMarks(items, false).map((m) => m.busy)).toEqual([false, false])
  })

  it('回复预览有自己的预算（120 字，三行）', () => {
    const marks = buildTurnMarks([
      item({ id: 'u0', role: 'user', text: '问' }),
      item({ id: 'a1', role: 'assistant', text: '答'.repeat(TURN_RESPONSE_LIMIT + 5) }),
    ])
    expect(marks[0].response).toBe(`${'答'.repeat(TURN_RESPONSE_LIMIT - 1)}…`)
    expect(marks[0].response).toHaveLength(TURN_RESPONSE_LIMIT)
  })

  it('每枚刻度记住自己的下标（判断"挂没挂进正文"用）', () => {
    const marks = buildTurnMarks([
      item({ id: 'u0', role: 'user', text: '一' }),
      item({ id: 'a1', role: 'assistant', text: '答一' }),
      item({ id: 'u2', role: 'user', text: '二' }),
      item({ id: 'a3', role: 'assistant', text: '答二' }),
    ])
    expect(marks.map((m) => m.at)).toEqual([0, 2])
  })
})

describe('轮次轨道：读数与预览位置', () => {
  it('阅读线以上最后一个轮次', () => {
    const tops = [0, 400, 900]
    expect(activeTurnIndex(tops, 0)).toBe(0)
    expect(activeTurnIndex(tops, 399)).toBe(0)
    expect(activeTurnIndex(tops, 400)).toBe(1)
    expect(activeTurnIndex(tops, 1000)).toBe(2)
  })

  it('还没挂进正文的轮次（null）跳过，不能拿 0 当顶边', () => {
    // 前两轮未挂载，正文从第三轮开始（顶边 600）。
    const tops = [null, null, 600, 1200]
    // 阅读线在正文最上面：读数应该是第一个已挂载的轮次（下标 2），不是 1。
    expect(activeTurnIndex(tops, 0)).toBe(2)
    expect(activeTurnIndex(tops, 700)).toBe(2)
    expect(activeTurnIndex(tops, 1300)).toBe(3)
    expect(activeTurnIndex([null, null], 100)).toBe(-1)
  })

  it('空梯子返回 -1（还没量到 / 没有轮次）', () => {
    expect(activeTurnIndex([], 100)).toBe(-1)
  })
})

describe('previewTopFor（卡片夹在轨道框里，不越过最低那根刻度）', () => {
  /**
   * 用户 2026-10-21："图 1 是 dsh，就到最低那根条子；eidon 直接超过这个了"。
   *
   * DSH 的卡片是 `clamp(0, center − 50, 100% − 100)`，`100%` = **轨道框**高
   * （内容撑开、最多 420）。所以卡片下沿最多到框底 ≈ 最后一根刻度再往下 6px。
   */
  it('25 轮的梯子（252px）里悬停最后一枚：卡底正好落在框底，不越界', () => {
    const frame = railContentHeight(25)
    expect(frame).toBe(252)
    const center = markCenter(24) // 246
    const top = previewTopFor(center, frame)
    expect(top).toBe(frame - TURN_PREVIEW_HEIGHT_PX) // 152
    expect(top + TURN_PREVIEW_HEIGHT_PX).toBe(frame)
    // 早先"以刻度为中心"会给 196 —— 卡片下沿 296，越过整条梯子 44px
    expect(center - TURN_PREVIEW_HEIGHT_PX / 2).toBe(196)
  })

  it('悬停顶部那几枚时同样被框顶挡住', () => {
    expect(previewTopFor(markCenter(0), 252)).toBe(0)
    expect(previewTopFor(markCenter(3), 252)).toBe(0)
    expect(previewTopFor(markCenter(10), 252)).toBe(56)
  })

  it('框比卡片还矮时贴框顶（与 CSS clamp 在 max < min 时取 min 一致）', () => {
    expect(previewTopFor(markCenter(2), 32)).toBe(0)
  })

  it('框高量不到（jsdom / 首帧）时退回以刻度为中心，不甩到 0', () => {
    expect(previewTopFor(300, 0)).toBe(300 - TURN_PREVIEW_HEIGHT_PX / 2)
  })
})

describe('previewTopWithin（把卡心夹进给定上下界的原语）', () => {
  it('位置够就卡心贴刻度（上 = center − 半张卡）', () => {
    expect(previewTopWithin(0, 800, 300)).toBe(300 - TURN_PREVIEW_HEIGHT_PX / 2)
  })

  it('靠近下界时整卡往上收，但不会高过刻度', () => {
    // 刻度中心 700，卡片 100 → 期望 650；下界 720 时最多到 620。
    expect(previewTopWithin(0, 760, 700)).toBe(650)
    expect(previewTopWithin(0, 720, 700)).toBe(620)
  })

  it('靠近上沿时整卡往下收，不会露头', () => {
    expect(previewTopWithin(0, 760, 20)).toBe(0)
  })

  it('上下界颠倒（框比卡片还矮）时以 top 为准 —— 与 CSS clamp 同解', () => {
    expect(previewTopWithin(0, 40, 260)).toBe(0)
  })
})
