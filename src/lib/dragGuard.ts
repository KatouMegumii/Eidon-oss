/**
 * 拖拽窗口期守卫：拖拽（splitter 调宽 / 列宽拖拽）结束瞬间 WKWebView 仍会
 * 派发一次 click，若该 click 的 target 不是手柄自身会误触发「点空白取消选中」。
 * 这里用一个共享的短窗口标志：拖拽开始 → 期间及结束后一小段时间内的 click
 * 一律忽略取消。
 */
interface DragGuardState {
  active: boolean
  /** 拖拽结束后仍忽略取消 click 的时间戳（ms）。 */
  until: number
}

const WINDOW_MS = 350

const guard = (): DragGuardState => {
  return ((window as unknown as { __eidonDragGuard?: DragGuardState }).__eidonDragGuard ??= {
    active: false,
    until: 0,
  })
}

/** 拖拽开始：置 active（期间 click 全部忽略）。 */
export function markDragStart(): void {
  const g = guard()
  g.active = true
  g.until = Date.now() + WINDOW_MS
}

/** 当前点击是否应被拖拽守卫忽略（拖拽中或刚结束的窗口期内）。 */
export function isDragGuardActive(): boolean {
  const g = guard()
  return g.active || Date.now() < g.until
}
