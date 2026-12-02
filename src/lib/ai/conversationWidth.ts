/**
 * 对话正文的水平宽度（照 DSH，用户 2026-10-20："整个对话的视窗水平比例设置和
 * 拖动变化逻辑，跟 dsh 拉齐"）。
 *
 * DSH 的口径（`ConversationWidthControls`，从 app.asar 里拆出来的实际行为）：
 *   · 默认宽 = clamp(列宽 × 0.64, 680, 920)；
 *   · 用户拖过之后改用 localStorage 里的偏好，夹在 [640, 列宽 - 176]；
 *   · 两侧各一条 `col-resize` 把手，拖右侧/左侧都是**对称**改宽（×2 位移）；
 *   · 偏好存在 `dsh.conversation.contentWidth`。
 *
 * 这里只搬"比例 + 夹取"这两条纯函数，以及 Eidon 自己的 localStorage 键。
 * 列宽由调用方量（`.agent` 的 clientWidth），0 表示还没量到。
 */

/** 拖动偏好的 localStorage 键（Eidon 自己的命名空间，不碰 DSH 的键）。 */
export const WIDTH_PREF_KEY = 'eidon.conversation.contentWidth'

/** 拖动下限（DSH 的 CONTENT_MIN）。 */
export const CONTENT_MIN = 640

/** 两侧把手 + 安全边距预留的总宽（DSH 的 CONTENT_EDGE_BUDGET）。 */
export const CONTENT_EDGE_BUDGET = 176

/** 还没量到列宽时用的默认值（跟 `--agent-content-width` 的 fallback 一致）。 */
export const DEFAULT_CONTENT_WIDTH = 712

/**
 * 正文窄到这个值以下，输入卡的工具行**只留图标**（模式 / 模型各一枚符号，2026-11-06）。
 *
 * 只有「对话 + 页面」三栏那条竖栏会走到这里（280–360 的列 → 正文 232–312）；
 * 正常窗口最窄一档（800 的窗口）正文也有 ~470，那一排文字装得下。
 */
export const COMPOSER_ICON_ROW_MAX_WIDTH = 420

/**
 * 对话列的窄形态断点（用户 2026-11-16："如果对话窄到一定程度，就走那个窄的形态"）。
 *
 * 四栏里侧栏收起后对话会从 320 拓宽到 ~600（见 `chatGrowFor` / `useChatSidebarAbsorb`）：过了这条线
 * 就按"宽对话"排（输入卡文字、统计条完整）；低于它仍是窄形态（输入卡只留图标、
 * 统计条收成 token）。
 *
 * 值由 `COMPOSER_ICON_ROW_MAX_WIDTH` 反推：列宽 → 正文宽要减 48（两侧各 24），
 * 两个断点于是落在**同一条列宽**上，不会出现"输入卡还是图标、统计条先变宽"的错位。
 * 轮次轨道有它自己的 900 断点（按正文宽判定），不跟着这条走。
 */
export const NARROW_CHAT_MAX_WIDTH = COMPOSER_ICON_ROW_MAX_WIDTH + 48

/** 读拖动偏好；没有、坏了、或存储不可用都当"没设置"。 */
export function readWidthPreference(
  storage: Pick<Storage, 'getItem'> = window.localStorage,
): number | null {
  try {
    const raw = storage.getItem(WIDTH_PREF_KEY)
    if (raw === null) return null
    const value = Number(raw)
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

/** 写拖动偏好。隐私模式 / 存储被禁用时静默失败 —— 宽度仍然当场生效。 */
export function writeWidthPreference(
  width: number,
  storage: Pick<Storage, 'setItem'> = window.localStorage,
): void {
  try {
    storage.setItem(WIDTH_PREF_KEY, String(Math.round(width)))
  } catch {
    // 存不了就不存；不影响这次拖动的结果。
  }
}

/**
 * 由列宽与偏好算出正文宽。
 *
 * `columnWidth` 是 `.agent` 的 clientWidth（含它自己的内边距）。正文列有 24px 侧距，
 * 所以上限再压到 `列宽 - 48`，保证正文与输入卡都装得下。
 */
export function resolveContentWidth(columnWidth: number, preference: number | null): number {
  if (!Number.isFinite(columnWidth) || columnWidth <= 0) {
    // 还没量到列宽（首帧 / 测试）：有偏好就按 DSH 的绝对上下限夹住，
    // 免得拖到一半出现"元素超出列宽"或松手回弹。
    if (preference === null) return DEFAULT_CONTENT_WIDTH
    return Math.min(Math.max(preference, CONTENT_MIN), 920)
  }

  const fit = Math.max(240, columnWidth - 48)
  // DSH 的 max 是「列宽 - 176」，但不能超过 fit（窄窗口下别把正文顶出去）。
  const max = Math.min(fit, Math.max(CONTENT_MIN, columnWidth - CONTENT_EDGE_BUDGET))

  if (preference !== null) {
    return Math.min(Math.max(preference, CONTENT_MIN), max)
  }
  return Math.min(Math.max(680, Math.min(columnWidth * 0.64, 920)), fit)
}
