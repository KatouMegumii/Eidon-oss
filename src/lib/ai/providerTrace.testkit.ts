/** `providerTrace` 的测试口：读、清、订阅、开关、全清；不动生产写入 API。 */
import type { ProviderTraceEntry } from './providerTrace'
import { providerTraceState } from './providerTraceStore'

function notify(): void {
  for (const fn of providerTraceState.listeners) fn()
}

export function getTrace(): readonly ProviderTraceEntry[] {
  return providerTraceState.buffer
}

export function clearTrace(): void {
  providerTraceState.buffer = []
  if (providerTraceState.enabled) notify()
}

export function setTraceWatched(on: boolean): void {
  providerTraceState.enabled = on
  if (on) notify()
}

export function subscribeTrace(fn: () => void): () => void {
  providerTraceState.listeners.add(fn)
  return () => {
    providerTraceState.listeners.delete(fn)
  }
}

export function resetTrace(): void {
  providerTraceState.buffer = []
  providerTraceState.enabled = false
  providerTraceState.listeners.clear()
}
