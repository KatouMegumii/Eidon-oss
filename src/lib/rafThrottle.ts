/**
 * 把高频事件压成"每帧最多一次"。
 *
 * 窗口 resize 在拖动窗口边缘时一秒能来几十上百次，而同步处理它的三处都很贵：
 * ECharts 重排重绘、整壳 React 重渲染、血缘图逐条量 DOM 再写 SVG 路径。
 * 每个事件都干一次 = 一帧里干好几次，纯浪费。
 *
 * 语义：**一帧最多调一次，且用的是最后一次的参数**（中间的都丢掉——resize 这类事件
 * 只有最新状态有意义）。用 `cancel()` 收尾，别在卸载后还调一次。
 */
export interface RafThrottled<A extends unknown[]> {
  (...args: A): void
  cancel: () => void
}

export function rafThrottle<A extends unknown[]>(fn: (...args: A) => void): RafThrottled<A> {
  let frame: number | null = null
  let pending: A

  const run = () => {
    frame = null
    fn(...pending)
  }

  const throttled = (...args: A) => {
    pending = args
    if (frame !== null) return
    frame = requestAnimationFrame(run)
  }

  throttled.cancel = () => {
    if (frame === null) return
    cancelAnimationFrame(frame)
    frame = null
  }

  return throttled
}
