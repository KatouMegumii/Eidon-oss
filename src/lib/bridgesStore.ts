/**
 * 命令式桥的**唯一状态槽**。
 *
 * 生产侧 `bridges.ts` 只负责登记 / 注销 / 读取；测试清理
 * （`resetNavigator` / `resetPageBridge`）放在 `bridges.testkit.ts`。
 * 两边共享同一个对象，测试清的就是生产正在用的那一个。
 */
import type { PageBridge } from './bridges'

export interface BridgesState {
  navigator: ((path: string) => void) | null
  pathnameSource: (() => string) | null
  /** 会话 → 项目（普通对话页的工具要项目 id；没人登记 = null）。 */
  sessionProjectSource: ((sessionId: string) => string | null) | null
  bridge: PageBridge | null
}

export const bridgesState: BridgesState = {
  navigator: null,
  pathnameSource: null,
  sessionProjectSource: null,
  bridge: null,
}
