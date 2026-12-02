import { useEffect, useRef, type RefObject } from 'react'
import { fitScale } from '../../lib/pageEditor/canvas'
import { prefersReducedMotion } from '../../lib/anim'
import { isLayoutAnimating, useLayoutAnimating } from '../../lib/layoutAnim'

/** 落位（settle）的时长：容器那 180ms 走完之后，内容再"落"一下。 */
const SETTLE_MS = 160
/** 落位窗口比动画本身多留一点：`transition` 走完就撤标记，之后不再有过渡。 */
const SETTLE_HOLD_MS = SETTLE_MS + 60

/**
 * 外壳展开 / 收起那一趟写在编辑区那一栏上的**目标宽度**（`ChatCanvasSplit` 的
 * `data-width-target`）。没有 / 非法 = null。
 *
 * 这是"画布按最终尺寸落位"的**唯一**输入：揭示那一趟视口此刻可能只有 0 宽，
 * 按它算出来是 0.069 那种兜底值 —— 滑出来时先是一张极小的页面（用户 2026-11-16）。
 */
export function targetWidthOf(el: HTMLElement | null): number | null {
  if (!el) return null
  const host = el.closest('[data-width-target]')
  const value = Number(host?.getAttribute('data-width-target'))
  return Number.isFinite(value) && value > 0 ? value : null
}

/**
 * 算缩放 / 居中时该用的视口宽度。
 *
 * 外壳动画那一趟用**目标宽度**：视口每帧都在变，画布却要按最终那一档算一次、
 * 整趟不再改（两段式的第一段）。动画结束后 `data-width-target` 已经摘掉，用的就是实测宽度。
 *
 * **居中也要用它**（`PageCanvas` 的 `centerView`）：揭示刚开始时视口只有 0 宽，
 * 按 0 算出来的 pan 会把画布顶到视口左缘（实测就是"画布不是先落位再展开"）。
 */
export function viewportWidthOf(el: HTMLElement | null): number {
  if (!el) return 0
  return targetWidthOf(el) ?? el.clientWidth
}

/**
 * 视口 → 缩放：**唯一一处**决定"这一帧该用多大的缩放"的地方（原 `PageCanvas` 里的 effect）。
 *
 * 抽出来的原因有两个，第二条才是重点：
 * 1. `PageCanvas` 是个巨函数，判据（`functionSize.test.ts`）只许变小；
 * 2. 这套重算有**三段路**，写在一起才讲得清。
 *
 * 三段路（用户 2026-11-16 定："画布用两段式 —— 容器先走、内容再落位"）：
 * - **预览**：**一律不重算**（预览只让外框让位，不放大页面，见下面 `if (preview) return`）；
 * - **静止 / 拖分隔条 / 改窗口**：量到就重算，缩放立刻跟上（拖动要跟手）；
 * - **外壳展开 / 收起那 180ms**：**什么都不做** —— 画布原地不动，容器自己长 / 缩，
 *   于是这一程看到的是"揭示"，不是"整页跟着放大"（之前那样会一顿一顿地跳档：
 *   实测 0.238 → 0.273 → 0.335 → 0.454）；
 * - **动画走完**：给视口挂 `data-settle`，让 `.canvas` 与 `.paper-frame` 的 transform
 *   用 160ms 过渡到新值 —— 缩放与平移一起落位，不会"一边放大一边横移"。
 *
 * `resizeObserver` 那一支在动画期间同样直接返回（不再走"只写 transform 的便宜路径"）：
 * 那条路径每帧只改一半（缩放跟着变、平移不变），看起来就是内容在抖。
 */
export function useViewportScale({
  viewportRef,
  width,
  height,
  zoomMode,
  preview,
  scaleRef,
  onScale,
  dropAnchor,
  onSettled,
}: {
  viewportRef: RefObject<HTMLDivElement | null>
  /** 页面尺寸（画布坐标）。 */
  width: number
  height: number
  zoomMode: number | 'fit'
  preview: boolean
  /** 缩放的**同步**镜像（读数用；渲染期赋的那份会慢一拍）。 */
  scaleRef: { current: number }
  /** 缩放真的变了才调（同值时 React 自己会 bail out，但这里先挡一层）。 */
  onScale: (value: number) => void
  /** 缩放没变时作废光标锚点（否则它会一直挂着，把下一次缩放的视口拽走）。 */
  dropAnchor: () => void
  /**
   * 外壳那一趟**走完**时叫一下（缩放已经按新视口算好）。
   *
   * 用来把画布重新居中：预览退出那一趟，视口从"整屏"收回到"四栏"，
   * 而 `pan` 是**切出去那一拍**按整屏算的 —— 不重算就停在偏右的位置
   * （用户 2026-11-16："退出预览之后……有个小地图一直卡在下面"：画布偏出去 269px，
   * 判成"装不下"，缩略图就冒出来了）。
   */
  onSettled?: () => void
}): void {
  /** 正在跑一条改布局的动画：这一程不动画布，等它走完再落位。 */
  const layoutAnimating = useLayoutAnimating()
  /** 上一拍是不是在动画里（用来认出"动画刚走完"这一拍）。 */
  const wasAnimating = useRef(false)
  /** 上一拍是不是在预览里（认出"刚切过去 / 刚切回来"那一拍）。 */
  const wasPreview = useRef(preview)
  /** 刚切出预览、那一趟让位动画还没走完（走完了清掉）。 */
  const leavingPreview = useRef(false)
  /** 落位标记的撤销定时器。 */
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const vp = viewportRef.current
    if (!vp) return
    /** 这一栏正被让位（`display:none`）：不参与计算，保持上一次的缩放。 */
    const hidden = vp.closest('[data-hidden="true"]') !== null
    /** 这一趟有没有外壳写下来的目标宽度（揭示那一趟有，让位到 0 那一趟没有）。 */
    const target = targetWidthOf(vp)
    /** 算出这一刻该用的缩放（`'fit'` 按视口与页面尺寸；数字就是那一档）。 */
    const scaleForViewport = () => {
      const next =
        zoomMode === 'fit'
          ? fitScale(viewportWidthOf(vp), vp.clientHeight, width, height)
          : Number(zoomMode)
      return Number.isFinite(next) && next > 0 ? next : 1
    }
    const apply = () => {
      if (hidden) return
      const value = scaleForViewport()
      if (value === scaleRef.current) dropAnchor()
      // **同步**更新 ref：缩放刚改完就拖拽时读到旧值的话，节点会"飞到画布边缘"（2026-10-10）。
      scaleRef.current = value
      onScale(value)
    }
    /** 动画走完：给两层的 transform 一段短过渡，缩放与平移一起落位（两段式的第二段）。 */
    const settle = () => {
      if (holdTimer.current !== null) {
        clearTimeout(holdTimer.current)
        holdTimer.current = null
      }
      if (prefersReducedMotion()) {
        apply()
        return
      }
      vp.setAttribute('data-settle', 'true')
      // 先让浏览器认下这条过渡，再改值（同一帧里也行，隔一拍更稳）。
      requestAnimationFrame(() => {
        apply()
        holdTimer.current = setTimeout(() => {
          holdTimer.current = null
          vp.removeAttribute('data-settle')
        }, SETTLE_HOLD_MS)
      })
    }

    const justFinished = wasAnimating.current && !layoutAnimating
    wasAnimating.current = layoutAnimating
    /** 刚切进 / 切出预览这一拍：视口尺寸还是**过渡前**那个，此刻算出来的缩放是错的。 */
    const justToggledPreview = wasPreview.current !== preview
    wasPreview.current = preview
    if (hidden) return
    /** 刚切出预览那一趟也算"预览过渡"：这一程同样只居中、不缩放（见下面的分支）。 */
    if (justToggledPreview) leavingPreview.current = !preview
    const previewTransition = preview || leavingPreview.current
    /**
     * **预览（含切进 / 切出那一趟）：只居中，不重算缩放**（用户 2026-11-16："感觉也像是
     * 放大页面然后再慢慢缩放的……预览应该不是直接放大画布吧"）。
     *
     * 预览是把编辑器的外框（工具栏 / 标尺 / 对话与产物栏）让位、把页面**原样**摆进更大的
     * 区域 —— 不是"重新适应视口"。所以页面大小从头到尾不动，只跟着容器重新居中
     * （预览"退出回到进入预览时的画面"）。手动缩放过也一样。
     *
     * 切出来那一拍尤其要挡：那一刻对话栏还没收回来、视口还是预览那么宽，按它算 fit 会得到
     * 「83%」这种偏大的档 —— 画布先被放大、等动画走完才缩回 71%，就是"慢慢缩放"那一下。
     *
     * 居中要**逐帧**做：容器在变宽 / 变窄，而页面是靠 pan 定位的；只在收尾居一次，
     * 位置会"啪"地横移一大截（实测进去 32 → 333、出来 333 → 32）。
     */
    if (previewTransition) {
      if (!layoutAnimating) {
        /**
         * 切预览那一拍**不算收尾**：那一刻视口还是过渡前的尺寸，按它算 fit 就会得到
         * 偏大的档（出预览时正好是"预览那么宽" → 83%）。等那一趟真的走完（`justToggledPreview`
         * 为假）再按最终视口校一次，窗口在预览里被改过也不留错档。
         */
        if (!preview && !justToggledPreview) apply()
        onSettled?.()
        if (!justToggledPreview) leavingPreview.current = false
        return
      }
      let frame = 0
      const tick = () => {
        onSettled?.()
        frame = requestAnimationFrame(tick)
      }
      frame = requestAnimationFrame(tick)
      return () => cancelAnimationFrame(frame)
    }
    if (justToggledPreview) return
    if (layoutAnimating) {
      /**
       * 揭示那一趟（目标宽度 > 0）：按**目标宽度**算一次缩放，之后整趟都不再改 ——
       * 内容于是始终是最终大小，只是被容器"揭"出来。
       *
       * 让位那一趟（目标是 0 / 没有目标，编辑区正被收走）：**什么都不做**，
       * 保持原来那一档。以前这里会按"此刻正在缩小的宽度"再算一次，
       * 页面还没藏好就先记下一个偏小的值。
       */
      if (target !== null) apply()
      return
    }
    if (justFinished && scaleForViewport() !== scaleRef.current) settle()
    else apply()
    /* 这一趟走完：位置也要按**最终**视口收一次（见 `onSettled` 的说明）。 */
    if (justFinished) onSettled?.()

    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      if (isLayoutAnimating()) return
      apply()
    })
    ro.observe(vp)
    // 注意：这里**不**清落位的定时器 —— effect 会因为调用方回调换引用而重跑，
    // 清掉它就再也没人摘掉 `data-settle`，之后所有 transform 变化都会被过渡（画布一直"滑"）。
    return () => ro.disconnect()
  }, [
    viewportRef,
    width,
    height,
    zoomMode,
    preview,
    scaleRef,
    onScale,
    dropAnchor,
    onSettled,
    layoutAnimating,
  ])
}
