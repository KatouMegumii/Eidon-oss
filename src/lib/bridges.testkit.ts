/**
 * `bridges` 的测试口（testkit）。
 *
 * 生产模块不再导出 `resetNavigator` / `resetPageBridge`；测试从这里清，
 * 清的是 `bridgesStore` 里生产正在用的状态。
 */
import { bridgesState } from './bridgesStore'

export function resetNavigator(): void {
  bridgesState.navigator = null
  bridgesState.pathnameSource = null
}

export function resetPageBridge(): void {
  bridgesState.bridge = null
}

/** 会话 → 项目那条源（`SessionProjectBridge` 登记的东西）。 */
export function resetSessionProjectSource(): void {
  bridgesState.sessionProjectSource = null
}
