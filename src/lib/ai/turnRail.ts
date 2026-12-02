/**
 * 轮次轨道（照 DSH 的 TurnNavigator，用户 2026-10-20："加一个跟 dsh 一样定位对话
 * 的那个东西，样式、逻辑都保持一致"）。
 *
 * DSH 在对话正文右侧挂一条竖轨，**每一轮**一枚 10px 节距的刻度：
 *   · 刻度默认是短横（scaleX .6），hover / 聚焦时变长一点（.9），当前这一轮最长（1）；
 *   · hover 出一张卡片：这一轮的**提示词**（一行）+ **回复预览**（三行）；
 *   · 点刻度跳到那一轮；读数跟着滚动走（阅读线以上最后一个轮次）；
 *   · 轨道比可视区高时**自己在框里滚**，两端用 24px 渐隐标出还能滚；
 *   · 少于两轮不出现（一枚刻度没有"定位"可言），正文窄于 900px 也不出现。
 *
 * 这里只放**纯函数**：轮次怎么折、预览怎么截、读数是哪一轮、预览卡贴哪儿。
 * DOM 与滚动都留在 `components/ai/TurnRail.tsx` 里，这样这些规则可以脱离浏览器测。
 */
import type { ChatItem } from './transcript'

/** 相邻刻度的固定节距（DSH 的 TURN_SPACING_PX）。 */
export const TURN_SPACING_PX = 10

/**
 * 首尾刻度**中心**到轨道端头的留白（DSH 的 `RAIL_INSET_PX`，配套写法是
 * `paddingStart = 6 − 10/2 = 1`）。
 *
 * 是「中心」不是「顶边」：DSH 的虚拟列表首枚刻度盒子从 1px 开始、中心落在 6。
 * 早先这里按「盒子顶边 = 6」实现，整条梯子比 DSH 低 5px、内容再高 10px
 * （2026-10-21 对着 DSH 截图比出来的）。
 */
export const RAIL_INSET_PX = 6

/** 首枚刻度盒子的顶边（= 6 − 半格）。 */
export function markTop(index: number): number {
  return index * TURN_SPACING_PX + RAIL_INSET_PX - TURN_SPACING_PX / 2
}

/** 第 index 枚刻度的中心（轨道坐标，不含滚动量）。 */
export function markCenter(index: number): number {
  return index * TURN_SPACING_PX + RAIL_INSET_PX
}

/** 整条梯子的高度：两端各留 `INSET − 半格`（DSH 同口径 = n×10 + 2）。 */
export function railContentHeight(count: number): number {
  if (count <= 0) return 0
  return count * TURN_SPACING_PX + (RAIL_INSET_PX - TURN_SPACING_PX / 2) * 2
}

/** 轨道两端渐隐的宽度（DSH 的 FADE_PX）。 */
export const FADE_PX = 24

/** 贴底判定：距底 ≤ 25px 就算"跟着尾巴"（DSH 的 ScrollFollow 阈值）。 */
export const AT_BOTTOM_PX = 25

/** 阅读线上限（DSH 的 `min(96, height × 0.2)`）。 */
export const READING_LINE_MAX_PX = 96

/** 阅读线比例（DSH 的 `height × 0.2`）。 */
export const READING_LINE_RATIO = 0.2

/**
 * 阅读线在可视区里的位置：正文顶边往下 `min(96px, 20%)`。
 *
 * DSH 就是这么算的（`readVisibleTurn`），**不是**按比例 35% 一路往下 ——
 * 窗口高 800px 时 DSH 的线在 96px、35% 会到 280px，同一个滚动位置会指着
 * 不同的轮次（用户 2026-10-21："体感还是没有 100% 复刻"）。
 */
export function readingLineFor(height: number): number {
  if (!(height > 0)) return 0
  return Math.min(READING_LINE_MAX_PX, height * READING_LINE_RATIO)
}

/** 提示词预览预算：卡片上那一行（DSH 的 50 字符）。 */
export const TURN_PROMPT_LIMIT = 50

/** 回复预览预算：卡片至多三行（DSH 的 120 字符）。 */
export const TURN_RESPONSE_LIMIT = 120

/** 正文比这更窄就不挂轨道（DSH 的容器查询断点）。 */
export const TURN_RAIL_MIN_WIDTH = 900

export interface TurnMark {
  /** 这一轮**用户消息**的 id；正文里同一颗元素带 `data-turn-anchor`。 */
  id: string
  /** 这一轮用户消息在 transcript 里的下标（判断"挂没挂进正文"用）。 */
  at: number
  /** 轮次号，从 1 开始（纯图片的轮次没有预览文字，就用它标注）。 */
  turn: number
  /** 这一轮首条人类提示词的一行预览；没有合格文本时是 `''`。 */
  prompt: string
  /** 这一轮最后一条带文本的助手消息预览；还没落定时是 `''`。 */
  response: string
  /** 这一轮还在生成 —— 轨道上那一枚会呼吸。 */
  busy: boolean
}

/**
 * 预览文本归一化：空白折叠、截断、截断时补省略号。
 *
 * 口径与 DSH 的 `preview()` 一致：**含省略号在内**不超过 `limit` 字
 * （`limit − 1` + `…`）。早先切成 `limit` 字再加 `…`，同一张卡比 DSH 多一个字。
 */
export function previewText(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= limit - 1) return flat
  return `${flat.slice(0, limit - 1).trimEnd()}…`
}

/**
 * 把 transcript 折成一条轮次梯子。
 *
 * 一轮从**用户消息**开始（Eidon 的 transcript 里这就是人的一句话），
 * 回复取这一轮**最后一条带文本的助手消息** —— 工具调用之间会有多条助手消息，
 * 取第一条会让预览停在"我这就去查"，而用户想知道的是这一轮最后说了什么。
 * 纯图片的提示词保持 `''`，由调用方按轮次号标注（DSH 同）。
 */
/**
 * 预览文本按 **item 身份**缓存（跟 `buildTranscript` 的结构共享配套）。
 *
 * 流式时每帧都会调一次 `buildTurnMarks`，历史 item 的对象是不变的 —— 没有这层
 * 缓存，几百轮每条都要跑一遍正则 + 截断，纯属白烧。
 */
const previewCache = new WeakMap<ChatItem, { prompt?: string; response?: string }>()

function previewFor(item: ChatItem, kind: 'prompt' | 'response'): string {
  let entry = previewCache.get(item)
  if (!entry) {
    entry = {}
    previewCache.set(item, entry)
  }
  const cached = entry[kind]
  if (cached !== undefined) return cached
  const text = previewText(item.text, kind === 'prompt' ? TURN_PROMPT_LIMIT : TURN_RESPONSE_LIMIT)
  entry[kind] = text
  return text
}

export function buildTurnMarks(items: readonly ChatItem[], streaming = false): TurnMark[] {
  const marks: TurnMark[] = []
  items.forEach((item, index) => {
    if (item.role === 'user') {
      marks.push({
        id: item.id,
        at: index,
        turn: marks.length + 1,
        prompt: previewFor(item, 'prompt'),
        response: '',
        busy: false,
      })
      return
    }
    const current = marks[marks.length - 1]
    if (!current) return
    const response = previewFor(item, 'response')
    if (response !== '') current.response = response
  })
  if (streaming && marks.length > 0) marks[marks.length - 1].busy = true
  return marks
}

/**
 * 阅读线以上**最后一个已挂载**的轮次；都没过线就是第一个已挂载的。
 *
 * `tops` 是各轮锚点在**内容坐标**里的顶边（不随滚动变）；`null` 表示这一轮
 * 还没挂进正文（按需加载的老轮次）—— 跳过它，不能拿 0 当顶边（那会把读数
 * 误判成"还在更早那一轮"）。全都没挂载时返回 -1。
 */
export function activeTurnIndex(tops: readonly (number | null)[], line: number): number {
  let index = -1
  for (let i = 0; i < tops.length; i += 1) {
    const top = tops[i]
    if (top === null) continue
    if (index === -1) index = i
    if (top <= line) index = i
    else break
  }
  return index
}

/** 预览卡的固定高度预算（DSH 的 `--turn-preview-height: 100px`）。 */
export const TURN_PREVIEW_HEIGHT_PX = 100

/**
 * 预览卡相对**轨道框**的 `top` —— DSH 的
 * `clamp(0px, center − h/2, 100% − h)`，`100%` 就是轨道框的高度。
 *
 * 用户 2026-10-21 说的"有个最低值、有个最高值，一定程度内鼠标动它不变"就是这条：
 * 卡片被夹在框里，贴到底部那几枚刻度时**卡片不再下移**，只有内容在换；
 * 而框底 = 最后一根刻度再往下 6px，所以卡片永远不会越过最低那根条子。
 *
 * 框高量不到（jsdom / 首帧）时退回"以刻度为中心"，别把卡片甩到 0。
 */
export function previewTopFor(
  center: number,
  frameHeight: number,
  height: number = TURN_PREVIEW_HEIGHT_PX,
): number {
  if (!(frameHeight > 0)) return center - height / 2
  return previewTopWithin(0, frameHeight, center, height)
}

/**
 * 把"卡心贴刻度"的位置夹进给定的上下界（框坐标）。
 *
 * 上下界交给调用方；`bottom − height < top`（框比卡片还矮）时以 `top` 为准 ——
 * 与 CSS `clamp()` 在 max < min 时返回 min 的行为一致。
 *
 * @param top    允许的最小 top
 * @param bottom 允许的最大下沿
 * @param center 刻度中心（框坐标）
 * @param height 卡片高度预算
 */
export function previewTopWithin(
  top: number,
  bottom: number,
  center: number,
  height: number = TURN_PREVIEW_HEIGHT_PX,
): number {
  const max = Math.max(top, bottom - height)
  return Math.min(Math.max(center - height / 2, top), max)
}
