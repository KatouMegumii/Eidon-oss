/**
 * 历史消息的**分页窗口**（照 DSH 的 `paginate()`，用户 2026-10-20）。
 *
 * DSH 的分页口径不是"几轮"，而是**消息数**：
 *
 *   · 普通一页至少 `minMessages` 条（50）**且**跨过 `minTurns` 个轮次起点（2），
 *     从尾往前扫，两个下限都满足才在一个轮次起点切开；
 *   · 单页最多 `maxMessages` 条（500）—— **这个上限优先**，所以极长的一轮
 *     （445 步那种）会被切在轮中间，而不是整轮塞进来；
 *   · 跳转补页用更大的 `minMessages`（200），少来回几次。
 *
 * 为什么必须按消息数：Eidon 的一轮 = 一次提问到停下来，工具循环可能让一轮里
 * 有几百条 assistant 消息。按"8 轮"分页时，遇到这种会话这一页仍然是近千条，
 * 分页等于没做（这正是 2026-10-20 那次"按轮分页"的漏洞）。
 *
 * 这里只放纯函数；"窗口起点要粘住、不能随流式增长漂移"是调用方的事。
 */
import type { ChatItem } from './transcript'

export interface HistoryPageLimits {
  /** 一页至少包含多少条消息。 */
  minMessages: number
  /** 一页至少跨过多少个轮次起点（用户消息）。 */
  minTurns: number
  /** 一页最多包含多少条消息；优先级高于另外两个下限。 */
  maxMessages: number
}

/** 普通历史页（DSH 的 `HISTORY_PAGE_OPTIONS`）。 */
export const HISTORY_PAGE: HistoryPageLimits = {
  minMessages: 50,
  minTurns: 2,
  maxMessages: 500,
}

/** 跳转补页（DSH 的 `JUMP_PAGE_OPTIONS`：只把 minMessages 抬到 200）。 */
export const JUMP_PAGE: HistoryPageLimits = {
  ...HISTORY_PAGE,
  minMessages: 200,
}

/**
 * 从 `end` 往前找**下一页**的起点（返回的这条消息属于这一页）。
 *
 * 与 DSH `paginate()` 同序：先判轮次起点，再计数，最后看条数上限。
 * 扫描到数组开头仍没满足下限，就返回 0（历史到头了）。
 */
export function previousPageStart(
  items: readonly Pick<ChatItem, 'role'>[],
  end: number,
  limits: HistoryPageLimits = HISTORY_PAGE,
): number {
  const stop = Math.max(0, Math.min(end, items.length))
  let count = 0
  let turns = 0
  for (let i = stop - 1; i >= 0; i -= 1) {
    if (items[i].role === 'user') {
      turns += 1
      // 轮次起点本身也算这一页的第一条，所以 cut 取 i（含）。
      if (count >= limits.minMessages && turns >= limits.minTurns) return i
    }
    count += 1
    if (count >= limits.maxMessages) return i
  }
  return 0
}

/** 默认窗口：最后一页。 */
export function tailPageStart(
  items: readonly Pick<ChatItem, 'role'>[],
  limits: HistoryPageLimits = HISTORY_PAGE,
): number {
  return previousPageStart(items, items.length, limits)
}

/**
 * 跳转用：从**当前窗口起点**一页一页往前补，直到覆盖 `target`
 * （DSH 的 `loadThrough`：目标已经在窗口里就什么都不做）。
 *
 * 与 DSH 一样带**无进展保护**：某一页没能让起点继续往前（空页 / 数据源说还有
 * 但没给新内容），立刻停下，绝不空转。返回值 <= target 才算覆盖到。
 */
export function coverPageStart(
  items: readonly Pick<ChatItem, 'role'>[],
  from: number,
  target: number,
  limits: HistoryPageLimits = JUMP_PAGE,
): number {
  let start = Math.max(0, Math.min(from, items.length))
  while (start > target) {
    const next = previousPageStart(items, start, limits)
    if (next >= start) break
    start = next
  }
  return start
}
