/**
 * Raw provider trace (P7 · transparency).
 *
 * When an agent misbehaves, the question is almost never "what did it say" but
 * "what did we actually send, and what actually came back" — which model, which
 * thinking blocks, whether tools were declared at all. `pi-ai` already exposes
 * `onPayload` / `onResponse` / `onProviderStreamEvent`, so this costs us no
 * instrumentation; it only has to stay bounded and stay out of React's way.
 *
 * Not a zustand store on purpose: stream events arrive per token, and a store
 * would re-render subscribers on every one of them. This is a plain ring buffer
 * that only notifies while a panel is actually watching it.
 */

import { providerTraceState } from './providerTraceStore'

export interface ProviderTraceEntry {
  /** `Date.now()`. */
  at: number
  kind: 'request' | 'response' | 'event'
  /** Truncated JSON — this is for eyeballing, not for parsing. */
  text: string
}

/** Rolling window. Deltas are chatty, so the tail is what you usually want anyway. */
export const MAX_TRACE_ENTRIES = 300
const MAX_TEXT_CHARS = 2000
/**
 * 超长时保留**头 + 尾**。
 *
 * 只留头会把"最关键的一段"切掉：模式说明与「当前界面 / 引用 / 记忆」都追加在
 * system 的**末尾**，而基础提示本身就接近 2000 字 —— 全留头的话，排查时恰好看不到
 * 这一轮注入的上下文。尾部留 700 字，够看清注入了什么。
 */
const TAIL_CHARS = 700

const notify = () => {
  for (const fn of providerTraceState.listeners) fn()
}

/** Pretty-print and clamp. Never throws — a trace must not break a run. */
export function formatTraceText(value: unknown): string {
  let text: string
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value)
  } catch {
    text = String(value)
  }
  if (text === undefined) text = ''
  if (text.length <= MAX_TEXT_CHARS) return text
  const head = MAX_TEXT_CHARS - TAIL_CHARS
  return `${text.slice(0, head)}…（省略 ${text.length - MAX_TEXT_CHARS} 字）…${text.slice(-TAIL_CHARS)}`
}

export function pushTrace(kind: ProviderTraceEntry['kind'], value: unknown): void {
  providerTraceState.buffer.push({ at: Date.now(), kind, text: formatTraceText(value) })
  if (providerTraceState.buffer.length > MAX_TRACE_ENTRIES) {
    providerTraceState.buffer = providerTraceState.buffer.slice(-MAX_TRACE_ENTRIES)
  }
  // 面板没开就不惊动 React —— 否则每个 token 都要走一遍订阅者。
  if (providerTraceState.enabled) notify()
}
