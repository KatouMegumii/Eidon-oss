/**
 * 滚动即显滚动条（全站一处，与 `tokens.css` 里那几条滚动条规则配套）。
 *
 * 为什么需要它，而不是纯 CSS：滚动条拇指的显示条件写不出"这个元素正在被滚"。用户两次反馈
 * "看不到滚到哪了"——第一次在画布那枚提示框、第二次在卡片的字段列表——第一次是模块里自己补了
 * 一条 `:hover` 规则（那条能生效，但只在光标**正好压在那条 5px 宽的拇指上**时才算 hover 到），
 * 于是这次干脆做成**行为**：谁被滚，就给谁挂上 `is-scrolling`，CSS 只管把拇指显出来
 * （`.is-scrolling::-webkit-scrollbar-thumb`），1.2s 后自己摘掉。
 *
 * 为什么挂在 document 上：滚动事件**不冒泡**，但在**捕获阶段**能被 document 收到
 * （`addEventListener('scroll', …, true)`），这样任何容器（画布里的卡片列表、弹窗里的列表、
 * 页面主体）都不用各自接线。`passive: true`：这里只加个 class，不阻止任何默认行为。
 */
const REVEAL_MS = 1200

/** 正在滚的那个元素（`document` 的滚动落到 `documentElement` 上）。 */
function scrollTarget(target: EventTarget | null): HTMLElement | null {
  if (target === document) return document.documentElement
  return target instanceof HTMLElement ? target : null
}

/** 能不能滚（`overflow: auto/scroll` 且内容比视口高）。 */
function scrollableAncestor(target: EventTarget | null): HTMLElement | null {
  let el = target instanceof HTMLElement ? target : null
  while (el && el !== document.documentElement) {
    const style = getComputedStyle(el)
    const canScroll = /auto|scroll|overlay/.test(style.overflowY)
    if (canScroll && el.scrollHeight > el.clientHeight + 1) return el
    el = el.parentElement
  }
  return null
}

/**
 * 滚一滚就显滚动条。
 *
 * 两个入口都接上，因为"滚了但条不显"这件事有两种可能：
 * - 浏览器**没派发 `scroll`**（无头/虚拟时间里实测 `fired=0`；某些引擎里程序化滚动也不派发），
 * - 或者派发了但被别的东西吃掉。
 *
 * 所以除了 `scroll`，还在 `wheel`（捕获、passive）上直接把**光标底下那个可滚容器**点亮——
 * 这一条不依赖任何事件派发顺序，用户"滚轮一滚"时必然命中，也是这条需求（"我滚轮一滚就会出现
 * 滚动条，不需要单独选中"）最直接的实现。
 */
export function installScrollReveal(target: Document = document): () => void {
  const timers = new WeakMap<HTMLElement, number>()
  const reveal = (el: HTMLElement | null) => {
    if (!el) return
    el.classList.add('is-scrolling')
    const prev = timers.get(el)
    if (prev !== undefined) window.clearTimeout(prev)
    timers.set(
      el,
      window.setTimeout(() => el.classList.remove('is-scrolling'), REVEAL_MS),
    )
  }
  const onScroll = (e: Event) => reveal(scrollTarget(e.target))
  const onWheel = (e: Event) => {
    // 光标底下是哪个可滚容器，就点亮哪个（`wheel` 的 target 就是光标所在的那个元素）
    reveal(scrollableAncestor(e.target) ?? scrollTarget(e.target))
  }
  target.addEventListener('scroll', onScroll, { capture: true, passive: true })
  target.addEventListener('wheel', onWheel, { capture: true, passive: true })
  return () => {
    target.removeEventListener('scroll', onScroll, true)
    target.removeEventListener('wheel', onWheel, true)
  }
}
