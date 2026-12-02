import { createContext, useContext } from 'react'

/**
 * 外壳给"栏头自己画那一屏"的两样东西（用户 2026-11-06）。
 *
 * 「侧栏 | 对话 | 编辑器 | 产物」四栏里，顶栏那一行让给了三栏各自的栏头
 * （对话名 / 页面名 / 产物），于是两件事必须由外壳告诉它们：
 *   ① 内容左缘要让开多少 —— 与顶栏 context 的 `paddingLeft` 同一个值
 *      （侧栏收起时含 macOS 红绿灯与固定按钮，见 `contextInset`）；
 *   ② 产物栏的开关 —— 顶栏不画了，收起后那个"显示产物栏"的按钮得挪进栏头，
 *      否则在四栏里把产物栏收起来就再也打不开了。
 */
export interface ShellChrome {
  /**
   * 内容左缘**追加**要让开的距离（px）—— 在 `.ws-topbar` 自己的 `--sp-3` 之外。
   * 全宽页面是 0（总 12 = `EDGE_MIN_INSET`）；侧栏收起让红绿灯时会更大。
   * 栏头必须写成 `calc(var(--sp-3) + …)`，直接覆盖 `paddingLeft` 会丢掉基础那一档。
   */
  topbarPadLeft: number
  /** 产物栏是否**真的**显示着（窄窗口下会是 false，但用户的偏好还留着）。 */
  artifactsOpen: boolean
  toggleArtifacts: () => void
  /**
   * 侧栏收起后**分给对话栏的宽度**（四栏那一屏，2026-11-16；否则 0）。
   *
   * 用户："收起后把会话往左边拓宽" —— 侧栏让出来的宽度给对话，不把编辑器挤宽；
   * 对话的右缘因此不动，编辑器 / 产物栏位置也不动。
   */
  chatGrowWidth: number
  /**
   * 侧栏正走收起 / 展开那一趟（`.ws[data-sidebar-animating]` 的同一个窗口）。
   *
   * 四栏那一屏靠它决定"这一程谁吸收宽度"：窗户开着时编辑区钉住、对话栏 `flex:1`
   * （见 `useChatSidebarAbsorb`）—— 右缘因此由布局决定，不受两条动画取整影响。
   */
  sidebarAnimating: boolean
}

const ShellChromeContext = createContext<ShellChrome | null>(null)

export const ShellChromeProvider = ShellChromeContext.Provider

/** 不在外壳里（或外壳没提供）时返回 null —— 调用方按"没有就让位给默认值"处理。 */
export function useShellChrome(): ShellChrome | null {
  return useContext(ShellChromeContext)
}
