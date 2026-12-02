/**
 * 页面切换的**交叉淡入**（View Transitions API，2026-11-16）。
 *
 * 用户："现在切换的效果还是很僵硬，是不是应该用哪种框架加载的样式会比较无感啊？"
 *
 * 换页时旧页是**直接换成**新页的（`useCanvasEditingEngine` 读到新 layout 就 `setLayout`），
 * 舞台上那 160ms 的 `opacity 0 → 1` 只会把新页**从空白里淡出来** —— 看起来像闪一下。
 * 这里借浏览器自己的 View Transitions：旧 DOM 与新 DOM 各拍一张快照，交叉淡入，
 * 中间不出现空白帧。只给画布舞台命名（`.dash .stage` 的 `canvas-stage`），那一组
 * 旧 / 新快照交叉淡入；根快照**照画但不做动画**（旧的一帧立刻换新的一帧）——
 * 外壳那一趟因此纹丝不动，只有舞台在换页。
 *
 * 根快照**不能藏**：过渡进行中浏览器只画这套伪元素树，活动的 DOM 那一趟不画 ——
 * 藏掉根快照 = 画布以外整片空白（2026-11-16 实测，用户："画布以外的地方变白，
 * 画布反而不变白"）。代价是它是一张静态图：整屏会被冻 160ms。
 *
 * **外壳宽度动画进行中就不跑这趟**（否则宽度动画在静态图底下跑，用户看到的就是
 * "展开到一半停住、然后一下跳到位"）：`isLayoutAnimating()` 时直接 `update()`，
 * 换页的过渡交给 `CanvasWorkbench` 的 `stageEnter` 淡入；宽度动画开始时还会
 * `skipViewTransition()` 撤掉已经起跑的那一趟（`useChatSplitExpand` / 侧栏窗口）。
 *
 * 不支持的 WebView（老 WKWebView）或"减弱动态效果"时也直接更新。
 */
import { flushSync } from 'react-dom'
import { prefersReducedMotion } from './anim'
import { isLayoutAnimating } from './layoutAnim'

interface ViewTransitionLike {
  finished: Promise<void>
  /** 浏览器支持时用它中途撤掉这一趟（撤掉后 `finished` 会落地）。 */
  skipTransition?: () => void
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => ViewTransitionLike
}

/** 正在跑一趟交叉淡入（舞台自己的 WAAPI 淡入要让位，别叠两层）。 */
let running = false
/** 当前这一趟的句柄：`skipViewTransition()` 用它撤掉正在冻屏的那一趟。 */
let active: ViewTransitionLike | null = null
/** 趟次：旧的一趟收尾时不许把新一趟的状态清掉。 */
let generation = 0
/** 兜底：`finished` 万一不 resolve，别让"正在过渡"永远为真（舞台就再也不淡入了）。 */
let releaseTimer: ReturnType<typeof setTimeout> | null = null

function release(): void {
  running = false
  active = null
  if (releaseTimer !== null) {
    clearTimeout(releaseTimer)
    releaseTimer = null
  }
}

/** 这个 WebView 有没有 View Transitions。 */
export function viewTransitionsSupported(): boolean {
  return typeof (document as ViewTransitionDocument).startViewTransition === 'function'
}

/** 这一帧是不是正被交叉淡入接管（`CanvasWorkbench` 的舞台淡入据此让位）。 */
export function isViewTransitionRunning(): boolean {
  return running
}

/**
 * 撤掉正在跑的那一趟（没有就什么都不做）。
 *
 * 外壳要开始一条改宽度的动画时调用：View Transition 的根快照会冻住整屏，
 * 不撤掉的话宽度动画有一半是在快照底下跑的。撤掉后 DOM 立刻是活的 ——
 * 画面会停在当前那一帧，不会闪回旧页（`update` 早已执行完）。
 */
export function skipViewTransition(): void {
  const transition = active
  if (!transition) return
  try {
    transition.skipTransition?.()
  } catch {
    /* 老实现没有 / 已经结束：交给 finished 收尾 */
  }
}

/**
 * 用一次 View Transition 执行 `update`（里面会 `flushSync`，DOM 当帧就换好）。
 * 不支持 / 减弱动态效果 / **正在跑外壳宽度动画** / 调用抛错 → 直接执行 `update`。
 */
export function crossFadePage(update: () => void): void {
  const doc = document as ViewTransitionDocument
  if (!doc.startViewTransition || prefersReducedMotion() || isLayoutAnimating()) {
    update()
    return
  }
  try {
    running = true
    const mine = ++generation
    const transition = doc.startViewTransition(() => {
      flushSync(update)
    })
    active = transition
    if (releaseTimer !== null) clearTimeout(releaseTimer)
    releaseTimer = setTimeout(() => {
      if (mine === generation) release()
    }, 1000)
    void transition.finished.finally(() => {
      if (mine === generation) release()
    })
  } catch {
    release()
    update()
  }
}
