/**
 * 外壳两栏的宽度档（用户 2026-11-06："右边那一栏的**最宽、最窄**跟左边侧边栏一致"）。
 *
 * 单一来源：左侧栏与右侧产物栏都从这里取 —— 改一处两栏一起变，不会出现
 * "左边能拖到 320、右边只能到 300"这种只有摸过才知道的差异。
 */
export const PANEL_WIDTH_DEFAULT = 280
export const PANEL_WIDTH_MIN = 260
export const PANEL_WIDTH_MAX = 320

/**
 * 「对话 | 页面 | 产物」三栏里那条对话竖栏的宽度（用户 2026-11-06）：
 * 点开产物里的页面之后，对话收成 320，可以拖到 280–360。
 *
 * 它比两侧栏窄一点也正常 —— 三栏同屏时，中间那块页面才是要看的东西。
 */
export const CHAT_SPLIT_WIDTH_DEFAULT = 320
export const CHAT_SPLIT_WIDTH_MIN = 280
export const CHAT_SPLIT_WIDTH_MAX = 360

/** 把对话竖栏的宽度夹回 [MIN, MAX]（拖动与首值走同一个口径）。 */
export function clampChatSplitWidth(width: number): number {
  if (!Number.isFinite(width)) return CHAT_SPLIT_WIDTH_DEFAULT
  return Math.min(CHAT_SPLIT_WIDTH_MAX, Math.max(CHAT_SPLIT_WIDTH_MIN, Math.round(width)))
}

/**
 * 栏间那条缝（`<Splitter/>`）的宽度：它在流里占 1px，自己画那条线。
 *
 * 外壳里凡是"这块变窄、那块补上"的算术都要算上它 —— 缝在栏收起时**不渲染**
 * （否则 0 宽区域还能抓到），那 1px 得归给隔壁那一栏，右缘才一像素不挪。
 */
export const SPLITTER_PX = 1

/**
 * 四栏里侧栏收起时，让出来补进对话栏的宽度（用户 2026-11-16："收起后把会话往左边拓宽"）。
 *
 * 让出来的**不只是侧栏那 280**：侧栏与主区之间那条 1px 缝在收起时也跟着不渲染，
 * 所以是 `侧栏宽 + SPLITTER_PX`。少算这 1px，右缘（对话栏 / 编辑区那条边界、
 * 也就栏头右端那枚按钮）会在收起 / 展开那一帧瞬移 1px —— 用户 2026-11-16 报的
 * "只有最右边那枚按钮会抖一下"就是它：右缘附近别的都是发丝线 / 空白，只有那枚图标
 * 的 1px 位移看得出来。
 */
export function chatGrowFor(sidebarCollapsed: boolean, sidebarWidth: number): number {
  return sidebarCollapsed ? sidebarWidth + SPLITTER_PX : 0
}

/**
 * 视口窄到这个值就不显示产物栏。
 *
 * 800×600 是外壳的验收档：左侧 280 + 右侧 280 只剩 240 给主区，两栏都不该硬撑。
 * 收的是**显示**不是用户的偏好 —— 窗口拉回来它还在（用户 2026-11-05 的提案也是这个口径）。
 */
export const ARTIFACTS_MIN_VIEWPORT = 1100
