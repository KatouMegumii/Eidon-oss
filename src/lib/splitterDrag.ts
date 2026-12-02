/**
 * 拖动条的全局锁（唯一一份）。
 *
 * 拖动进行中需要两件事：**整窗禁选文字**（拖到夹取边界后继续拖，默认行为会选中底下的文案）
 * 与**锁住光标**（鼠标移出拖动条后光标会变回文本/箭头，看着像"拖丢了"）。
 * 这两件事写进 `body` 上的一个类，样式在 `controls.css` 的 `.splitbar` 那一节。
 *
 * 为什么不用 `document.body.style.cursor = 'row-resize'`（历史上那种写法）：
 * 内联样式只作用于 body 自己，子元素各有自己的 cursor，移到子元素上照样变回去；
 * `body.is-dragging-row *` 才能盖住全部后代。
 */
/**
 * `canvas`：关联画布自己的拖动（平移画布 / 挪节点）。与拖动条同一套锁——它在画布上拖到
 * 边界后继续拖也会选中底下的文字，所以用同一份机制，而不是另写一个类名。
 * `layer`：图层树里拖一行（整组换优先级）。**它以前没接这套锁**，于是拖动会把行里的
 * 文字选蓝（用户 2026-10-13 又一次报的："拖动会选到组件的文字部分……这个问题出现 n 遍了"）。
 */
/**
 * `scrub`：数字输入框上"横向拖动调值"（Scrubbable Number Input，用户 2026-10-13）。
 * 光标锁成 `ew-resize`、整窗禁选 —— 跟其它几档共用同一份锁与同一套 `body.is-dragging-*`。
 */
export type DragKind = 'row' | 'col' | 'canvas' | 'layer' | 'scrub' | 'window'

/**
 * **唯一一份**种类清单。`unlockDrag` 曾经把它手抄了一遍，于是加 `window` 那一档时
 * 只加了类型、忘了加清理 —— 拖完窗口整窗永久 `user-select:none` + 抓手光标。
 * 现在两边都从这份清单来，加档时不会再漏。
 */
export const DRAG_KINDS: readonly DragKind[] = ['row', 'col', 'canvas', 'layer', 'scrub', 'window']

/**
 * 兜底：**只要锁着，就一定会被解开** —— 这是 2026-11-05 用户报的那个 bug：
 * "鼠标变成拖动把手，之后再也没变回去"。
 *
 * 各手势的收尾只有 `pointerup` 一条路（`useSplitter` 的 `onPointerUp`、`PageCanvas`
 * 的 pointerup……），而下面三种情况 `pointerup` 根本收不到：
 *   ① 拖到窗口外再松手（指针跑到 webview 之外）；
 *   ② 拖到一半 Cmd+Tab 切走（窗口失焦，指针捕获也失效）；
 *   ③ 拖的过程中页面被路由切走（发起手势的元素直接卸载）。
 * 于是 `is-dragging-*` 永久留在 `body` 上 —— 整窗抓手光标 + 禁选文字。
 *
 * 所以锁的**生命周期**自己负责收尾，而不是指望每个调用点都记得：
 * 锁上的那一刻挂监听，解开时撤掉。一处改动覆盖全部六种手势。
 */
let uninstallSafetyNet: (() => void) | null = null

function onVisibilityChange(): void {
  if (document.visibilityState === 'hidden') unlockDrag()
}

function installSafetyNet(): void {
  if (uninstallSafetyNet) return
  const onEnd = () => unlockDrag()
  window.addEventListener('pointerup', onEnd, true)
  window.addEventListener('pointercancel', onEnd, true)
  window.addEventListener('blur', onEnd)
  document.addEventListener('visibilitychange', onVisibilityChange)
  uninstallSafetyNet = () => {
    window.removeEventListener('pointerup', onEnd, true)
    window.removeEventListener('pointercancel', onEnd, true)
    window.removeEventListener('blur', onEnd)
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
}

export function lockDrag(kind: DragKind): void {
  document.body.classList.add(`is-dragging-${kind}`)
  installSafetyNet()
}

export function unlockDrag(): void {
  document.body.classList.remove(...DRAG_KINDS.map((k) => `is-dragging-${k}`))
  uninstallSafetyNet?.()
  uninstallSafetyNet = null
}
