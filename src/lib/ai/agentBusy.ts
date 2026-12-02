import type { Agent } from '@earendil-works/pi-agent-core'

/**
 * pi 的"我还在跑"——**别只看 `streaming`**（2026-11-18）。
 *
 * `streaming` 来自 `agent.state.isStreaming`，是**界面**的语言：流停了就是 false。
 * 而 pi 发完 `agent_end` 还要跑完事件监听器与生命周期 promise 才清 activeRun，
 * 这中间 `prompt()` 会直接抛 `Agent is already processing a prompt…`。
 *
 * 旧代码只看 `streaming` 分流，于是这段窗口里发出的话撞在这句上，界面再把它渲染成
 * 「本轮运行失败 / 这一轮没跑成」——用户插话之后紧接着发就撞上了。`agent.signal`
 * 只在有 activeRun 时存在，正好是"运行时还在跑吗"的判据。
 */
export function piBusy(agent: Agent | null | undefined): boolean {
  return Boolean(agent?.signal)
}
