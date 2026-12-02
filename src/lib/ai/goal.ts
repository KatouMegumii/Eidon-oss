/**
 * 「目标」—— 这段对话的跨轮长期目标（P1，2026-11-13）。
 *
 * 与 `todo_write` 的区别：清单是**这一轮**的步骤（做完就消失），目标是**整段对话**
 * 的方向（用户从「+ → 目标」设，重开还在）。模型每轮都看得到它，所以偏离主线时
 * 能自己拉回来，而不是等用户再说一遍。
 *
 * 纯函数：格式化只在 `transformContext` 里被拼进提示词块。
 */

/** 目标最多这么多字（与 Rust 侧 `MAX_GOAL_LEN` 同一条；两边都拦，前端先给提示）。 */
export const MAX_GOAL_CHARS = 300

/** 用户输入 → 落库值：去首尾空白，空串当"清掉"（`null`），超长返回错误文案。 */
export function normalizeGoalInput(raw: string): { goal: string | null } | { error: string } {
  const goal = raw.trim()
  if (goal === '') return { goal: null }
  const length = [...goal].length
  if (length > MAX_GOAL_CHARS) {
    return { error: `目标最多 ${MAX_GOAL_CHARS} 个字（现在 ${length} 个）` }
  }
  return { goal }
}

/**
 * 注入给模型的那一行。
 *
 * 没有目标就返回 `null`（不花 token 说"这段对话没有目标"）；有就原样给，
 * 并说明它是**跨轮长期**的 —— 否则模型会把它当成这一轮的临时指令。
 */
export function formatGoal(goal: string | null | undefined): string | null {
  const text = goal?.trim()
  if (!text) return null
  return `- 这段对话的目标（用户设的，跨轮有效；偏离主线时拉回来，别每轮复述）：${text}`
}

/* ─────────────────────────────────────────────────────────────
   进程内状态
   ───────────────────────────────────────────────────────────── */

/**
 * 当前目标放在**模块级**而不是 `agentStore` 里：它要进 `transformContext`
 * （每请求读一次）与输入卡那两枚组件；store 那个巨函数已经贴着上限，
 * 而且目标本来就是"这一屏的状态"，跟着窗口走。
 *
 * 落库仍然以**会话**为准：切会话时由 `agentSessionApi.load` 灌回来，
 * 新会话由 `useGoalSync` 清掉。
 */
let goal: string | null = null
let editing = false
const listeners = new Set<() => void>()

const emit = () => {
  for (const fn of listeners) fn()
}

/** `useSyncExternalStore` 的订阅口。 */
export function subscribeGoal(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export const getGoal = (): string | null => goal
export const isGoalEditing = (): boolean => editing

/** 换目标（`null` = 清掉）。同值不通知。 */
export function setGoalValue(next: string | null): void {
  if (goal === next) return
  goal = next
  emit()
}

/** 目标编辑卡开着 / 关着。 */
export function setGoalEditing(next: boolean): void {
  if (editing === next) return
  editing = next
  emit()
}

/** 新会话 / 清空：目标跟着回到"没设"。 */
export function resetGoal(): void {
  setGoalEditing(false)
  setGoalValue(null)
}
