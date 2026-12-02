import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { prefersReducedMotion } from '../lib/anim'
import { beginLayoutAnim, endLayoutAnim } from '../lib/layoutAnim'
/** `<Splitter/>` 自己占的那 1px（与外壳同一份常量）。 */
import { SPLITTER_PX } from '../lib/shellLayout'
import { SHELL_PANE_ANIM } from '../lib/shellMotion'
import { registerChatSplitCollapse } from '../lib/artifactsNav'
import { skipViewTransition } from '../lib/viewTransition'

/**
 * 「对话 | 页面 | 产物」那一屏的两趟展开（用户 2026-11-09）：
 * ① **对话窄 → 整屏**（点对话栏头那枚 `panel-right-close`）；
 * ② **页面（编辑区）展开**（点产物里的一页，对话缩回 320）。
 *
 * 2026-11-10 起还管**进 / 出预览**那一趟：预览要占满右侧整个视区，对话栏收到 0
 * （用户："现在进入预览这个动画，太生硬了"——原来是 `display:none` 一盖，画面直接跳）。
 *
 * 之前这两趟都是**瞬时**的：`flex: 1` 一挂、`display: none` 一盖，画面直接跳过去。
 * 这里补的和侧栏 / 产物栏**同一条缓动、同一个时长**（`--dur-180` / `SIDEBAR_ANIM_MS`），
 * 走 WAAPI —— 全仓的规矩：React 管状态、CSS 管静止态、WAAPI 管**两个状态之间**那一程。
 *
 * 为什么**只给对话栏**写宽度：动画这一程对话是 `flex:none` + 显式 px（`flex:1` 的
 * `flex-basis:0` 会把 width 整个盖掉）；**页面那一栏仍然是 `flex:1`**，宽度由"剩下多少"
 * 自己决定。之前两栏各写一段显式 px，而整宽里还夹着 1px 的 `<Splitter/>` ——
 * 动画期间宽度和 = 整宽（不含缝）、静止态 = 整宽 − 缝，收尾那一帧差 1px，
 * 画布 fit 因此重算一次、再居中一次（用户 2026-11-16："画布还是向内缩一下"）。
 * 页面跟着 flex 走，终态宽度天然就是静止态的宽度，这条缝就不再是"要手动对齐的常量"。
 *
 * 收尾：动画走到终点那一下**不立刻 cancel**——先让 React 用静止态（class / `data-hidden`）
 * 重渲染，再把动画撤掉（`useLayoutEffect` 的 cleanup 正好在这个时机），于是没有一帧回跳。
 */
const EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)'
const DURATION = 180

/** 某一状态下对话栏的**静止**宽度：预览 = 0（整屏让给画布）、整屏 = 整宽、其余 = 拖出来的那一档。 */
function chatWidthFor(
  expandedNow: boolean,
  previewNow: boolean,
  total: number,
  narrow: number,
): number {
  if (previewNow) return 0
  return expandedNow ? total : narrow
}

/**
 * 某一状态下两栏之间那条缝占不占位置：只有"对话窄 + 不在预览"才画 `<Splitter/>`。
 * 它会计入编辑区那一栏的**静止**宽度，画布 fit 必须按这条静止宽度算。
 */
function splitterFor(expandedNow: boolean, previewNow: boolean): number {
  return !expandedNow && !previewNow ? SPLITTER_PX : 0
}

interface ChatSplitAnim {
  /** 动画**开始**那一帧的对话宽度（等于动画前的画面）。 */
  fromChat: number
  /** 动画终点的对话宽度。 */
  toChat: number
  /** 这一趟的**整宽**（对话铺满时那一档）：栏头在动画里按它排版、再由栏宽裁切。 */
  full: number
  /**
   * 动画终点的**编辑区**宽度 = 整宽 − 对话 − 缝（最小 0）。
   *
   * 编辑区本身不写 keyframes（`flex:1` 跟着对话走），这个值只给画布：那一程按它算
   * fit 缩放 / 居中，于是整个揭示过程内容都是**最终大小、最终位置**，收尾不用再落一次。
   */
  toPage: number
  /**
   * 要不要把 `toPage` 交给画布（`data-width-target`）。
   *
   * **预览那一趟不交**（用户 2026-11-16："预览应该不是直接放大画布"）：预览只让外框让位，
   * 画布那一程保持原样；而且退出预览那一拍量到的 `total` 还是"预览中"的整宽，
   * 按它算出来的终点宽（1197 而不是 918）会让画布先被放大到 83% 再缩回 71%。
   */
  pageTarget: number | null
}

export function useChatSplitExpand(
  width: number,
  previewing = false,
  {
    /**
     * 跑不跑这两栏的宽度动画。默认跟外壳总开关（`SHELL_PANE_ANIM`，2026-11-16 按用户要求开回）；
     * 关掉时状态照旧翻、只是瞬间到位（`trip` 不跑，静止态接管）。
     */
    animate = SHELL_PANE_ANIM,
    /**
     * 对话栏收起（用户 2026-11-19："再点一下会话就把会话栏关掉"）。
     *
     * 与预览同一条"让位"（宽度 → 0），但**不是**预览那一趟：预览不把终点宽交给画布
     * （画布那一程保持原样），收起这里要走**展开 / 收起那条揭示** —— 把最终宽度交给画布
     * 先按终态算好 fit，否则动画期间 ResizeObserver 被冻结，走完才重算一次，
     * 用户看到的就是"先收空间、画布再缩一下"。
     */
    closed = false,
    /**
     * 入场那一趟从哪一端开始（用户 2026-11-19）：
     * - `full`（默认）：对话**整宽 → width** —— 从对话页点产物进来时，对话本来就是整宽的；
     * - `left`：对话 **0 → width** —— 从「画板 + 产物栏」点会话进来，画面里根本没有对话栏，
     *   从左边滑进来才对；按 `full` 演会先铺满一大片再收窄（用户 2026-11-19 报的现象）。
     */
    introFrom = 'full',
  }: { animate?: boolean; closed?: boolean; introFrom?: 'full' | 'left' } = {},
) {
  const [expanded, setExpandedState] = useState(false)
  /** 正在跑的这一趟；null = 静止（按 class / inline width 排版）。 */
  const [anim, setAnim] = useState<ChatSplitAnim | null>(null)
  const splitRef = useRef<HTMLDivElement>(null)
  const chatRef = useRef<HTMLDivElement>(null)
  const expandedRef = useRef(false)
  const previewRef = useRef(previewing)
  /** 对话栏收起（同步镜像：几条 effect 里都要读）。 */
  const closedRef = useRef(closed)
  /** `animate` 的同步镜像（`trip` 是 `useCallback([])`，读 props 里的值会过期）。 */
  const animateRef = useRef(animate)
  animateRef.current = animate
  /** 入场起点（挂载那一帧定下来就不变：入场只播一次）。 */
  const introFromRef = useRef(introFrom)
  /** 已经挂载过一轮了（入场动画只播一次）。 */
  const introRef = useRef(true)
  /** 有一趟动画正在跑（`setAnim` 的同步镜像）。 */
  const animatingRef = useRef(false)
  /** `playCollapse()` 等的那一趟跑完就 resolve（没有就 null）。 */
  const collapseResolveRef = useRef<(() => void) | null>(null)

  /**
   * 起一趟「对话 x → y」。
   *
   * 只写对话的 keyframes；编辑区那一栏是 `flex:1`，宽度由剩下多少决定 —— 于是
   * 终态宽度恰好等于静止态的宽度（含那条 1px 缝），画布收尾不会因为差 1px 再算一次。
   * `toGap` 是终态那条缝的宽度（`splitterFor`）。
   *
   * 两端都由**状态**推（不是量出来的）——这样同一组状态永远得到同一组 keyframes，
   * 连点、切路由都不会读到半路的宽度。返回 false = 这趟不跑（没 WAAPI / reduced-motion /
   * 量不到整宽 / 本来就在终点）。
   */
  const trip = useCallback(
    (fromChat: number, toChat: number, toGap: number, pageTarget?: false | number) => {
      if (!animateRef.current) return false
      const total = splitRef.current?.clientWidth ?? 0
      const chat = chatRef.current
      if (total <= 0 || typeof chat?.animate !== 'function' || prefersReducedMotion()) return false
      if (fromChat === toChat) return false
      /** 同步记一笔：`setAnim` 是异步的，调用方（`playCollapse`）要立刻知道这趟跑没跑。 */
      animatingRef.current = true
      setAnim({
        fromChat,
        toChat,
        full: total,
        toPage: Math.max(0, total - toChat - toGap),
        pageTarget:
          pageTarget === false
            ? null
            : typeof pageTarget === 'number'
              ? Math.max(0, pageTarget)
              : Math.max(0, total - toChat - toGap),
      })
      return true
    },
    [],
  )

  const setExpanded = useCallback(
    (next: boolean) => {
      const previous = expandedRef.current
      if (previous === next) return
      expandedRef.current = next
      // 预览 / 收起期间展开 / 收起不会改变画面（对话栏本来就收到 0 了），等回来再体现。
      if (!previewRef.current && !closedRef.current) {
        const total = splitRef.current?.clientWidth ?? 0
        trip(
          chatWidthFor(previous, false, total, width),
          chatWidthFor(next, false, total, width),
          splitterFor(next, false),
        )
      }
      setExpandedState(next)
    },
    [trip, width],
  )

  /**
   * **入场动画**（用户 2026-11-10："点击产物打开……都没有动画，但是从任何地方触发都要有展开、收起"）。
   *
   * 根因：从会话页点产物打开编辑区，是**路由挂载**（`/chat/:sid` → `/chat/:sid/canvas/...`），
   * 组件是新建的 —— 没有"从 A 到 B"可插值，`setExpanded` 那条路根本不会被调用。
   * 所以挂载这一帧也补同一趟：对话 = 整宽 → `width`，编辑区由 0 跟着 flex 长出来。
   * 放在 layout effect 里：状态更新在**绘制之前**落地，第一帧画的就是 `from` 那一端，
   * 不会先闪一下静止态。
   */
  useLayoutEffect(() => {
    if (!introRef.current) return
    introRef.current = false
    const total = splitRef.current?.clientWidth ?? 0
    /**
     * 从「画板 + 产物栏」进来（用户 2026-11-19）：对话栏**从左边滑进来**。
     *
     * 这里**不走宽度动画**：那一趟动的是 width（主线程属性），而入场这一刻画布 /
     * 对话正在挂载，主线程被占住 —— 浏览器跳帧，用户看到的就是"一卡、一闪、直接到位置"
     * （2026-11-19 实测：帧间隔一次跳了 200ms，动画时间直接跳到 167/180）。
     * 改成 **transform**（合成器上的属性）：布局第一帧就落在静止态（对话 320、画布让好位），
     * 只把这一栏的内容从左推进来 —— 主线程再卡，画面也是自己滑到位的。
     * 内容整条在 `.ws-chat-split__chat` 的 `overflow:hidden` 里滑，不会压到侧栏上。
     */
    if (introFromRef.current === 'left') {
      const chat = chatRef.current
      const kids = chat ? (Array.from(chat.children) as HTMLElement[]) : []
      if (kids.length === 0 || typeof kids[0]?.animate !== 'function') return
      if (!animateRef.current || prefersReducedMotion()) return
      for (const kid of kids) {
        kid.animate([{ transform: 'translateX(-100%)' }, { transform: 'translateX(0)' }], {
          duration: DURATION,
          easing: EASE,
          fill: 'both',
        })
      }
      return
    }
    trip(
      total,
      chatWidthFor(false, previewRef.current || closedRef.current, total, width),
      splitterFor(false, previewRef.current || closedRef.current),
    )
    // 只在挂载跑一次；`width` 变化不该重播入场
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /**
   * 关闭页面之前**先把编辑区收起来**（同一件事的另一头）：
   * 关掉是"离开这条路由"，组件马上要卸载 —— 不在这之前播完，屏幕上就是"啪"一下没了。
   * 做法与展开完全对称：走同一趟 `trip(width → 整宽)`，并让静止态落在"对话整屏"
   * （`setExpanded(true)`），于是动画结束到卸载之间那一帧也是对的（不会回跳成窄栏）。
   *
   * 返回的 Promise 在动画走完（或被取消 / 卸载）时 resolve —— 调用方 `await` 它再 `navigate`。
   */
  const playCollapse = useCallback(() => {
    if (expandedRef.current) return Promise.resolve()
    const total = splitRef.current?.clientWidth ?? 0
    if (total <= 0) return Promise.resolve()
    const done = trip(width, total, splitterFor(true, false))
    setExpandedState(true)
    expandedRef.current = true
    if (!done) return Promise.resolve()
    return new Promise<void>((resolve) => {
      collapseResolveRef.current = resolve
    })
  }, [trip, width])

  /**
   * 进 / 出预览这一趟（与上面同一段缓动、同一个时长）。
   * 静止态由 `ChatCanvasSplit` 的 class 决定（预览 = `display:none`、否则按 inline width 排版），
   * 这里只负责**两个状态之间**那一程 —— 于是那条规矩照旧：CSS 管静止、WAAPI 管过渡。
   */
  useLayoutEffect(() => {
    if (previewRef.current === previewing) return
    const previous = previewRef.current
    previewRef.current = previewing
    const total = splitRef.current?.clientWidth ?? 0
    /* 预览那一趟不把终点宽交给画布：画布保持原样，别在切出去那一拍按"预览中的整宽"重算。
       「收起」那一档与预览叠着时以预览为准（宽度反正都是 0），退出预览再按收起 / 展开落。 */
    const yieldBefore = previous || closedRef.current
    const yieldAfter = previewing || closedRef.current
    trip(
      chatWidthFor(expandedRef.current, yieldBefore, total, width),
      chatWidthFor(expandedRef.current, yieldAfter, total, width),
      splitterFor(expandedRef.current, yieldAfter),
      false,
    )
  }, [previewing, trip, width])

  /**
   * 收起 / 恢复对话栏这一趟（用户 2026-11-19）：与展开 / 收起同一条揭示 ——
   * 终点宽交给画布（`pageTarget` 用默认值），动画期间内容就是最终大小，
   * 不会出现"先收空间、画布再缩一下"。
   */
  useLayoutEffect(() => {
    if (closedRef.current === closed) return
    const previous = closedRef.current
    closedRef.current = closed
    /* 「对话整屏」/ 预览时对话栏本来就不是"窄那一栏"：这一拍不动画 ——
       调用方会在同一拍把收起状态复位（展开键画在对话栏头里，收起会成死结）。 */
    if (expandedRef.current || previewRef.current) return
    const total = splitRef.current?.clientWidth ?? 0
    trip(
      chatWidthFor(expandedRef.current, previous, total, width),
      chatWidthFor(expandedRef.current, closed, total, width),
      splitterFor(expandedRef.current, closed),
    )
  }, [closed, trip, width])

  useLayoutEffect(() => {
    const current = anim
    const chat = chatRef.current
    if (!current || !chat) return
    const options = { duration: DURATION, easing: EASE, fill: 'both' as const }
    /**
     * 换页那条 View Transition 如果正在跑，先让它让位：它的根快照会把整个界面
     * **冻在捕获那一帧**（160ms），而下面这条 width 动画在快照底下继续跑 ——
     * 用户看到的就正是"展开到一半停住、然后一下跳到位"（2026-11-16）。
     * 画布舞台的交叉淡入让位给这条宽度动画；换页仍由 `stageEnter` 的 160ms 淡入兜住。
     */
    skipViewTransition()
    // 这一条动的是 width：动画期间不让 observer 驱动 React（见 `lib/layoutAnim`）。
    beginLayoutAnim()
    let settled = false
    const settle = () => {
      if (settled) return
      settled = true
      animatingRef.current = false
      endLayoutAnim()
      // `playCollapse()` 在等这一趟：走完 / 被取消都放行（调用方随后 navigate）
      const resolve = collapseResolveRef.current
      collapseResolveRef.current = null
      resolve?.()
    }
    const chatAnim = chat.animate(
      [{ width: `${current.fromChat}px` }, { width: `${current.toChat}px` }],
      options,
    )
    chatAnim.onfinish = () => {
      if (settled) return
      // **只翻状态、先别放信号**：`endLayoutAnim()` 挪到下面那条 cleanup 里 ——
      // 静止态（`data-hidden` / `--chat-full`）要先落进 DOM，别人才好按"现在是静止态"结算。
      // 用户 2026-11-16：画布在让位那一帧读到的是"还没藏起来"，于是把 0 面积的兜底缩放
      // （0.069）记了下来，下一次滑出来先是一张极小的页面。动画由 cleanup 撤掉，不会回跳。
      setAnim(null)
    }
    return () => {
      // cleanup 可能先于 onfinish（被新一趟顶掉 / 卸载）：两条路都得把信号放掉。
      chatAnim.cancel()
      settle()
    }
  }, [anim])

  /**
   * 关闭页面那条路由之前要能播一趟收起 —— 把句柄登记到 `lib/artifactsNav`，
   * 产物栏（在壳里，够不到这个组件）`await` 它再 `navigate`。登记放在这里，
   * 页面文件就只负责接线（`pageWiring.test.ts` 钉着 200 行上限）。
   */
  useEffect(() => {
    registerChatSplitCollapse(playCollapse)
    return () => registerChatSplitCollapse(null)
  }, [playCollapse])

  return { expanded, setExpanded, playCollapse, anim, splitRef, chatRef }
}
