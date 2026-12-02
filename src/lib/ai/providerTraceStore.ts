/**
 * Provider trace 的唯一状态槽（生产 / testkit 共享）。
 * 生产 `providerTrace.ts` 只负责写入；测试口在 `providerTrace.testkit.ts`。
 */
import type { ProviderTraceEntry } from './providerTrace'

export interface ProviderTraceState {
  buffer: ProviderTraceEntry[]
  enabled: boolean
  listeners: Set<() => void>
}

export const providerTraceState: ProviderTraceState = {
  buffer: [],
  enabled: false,
  listeners: new Set(),
}
