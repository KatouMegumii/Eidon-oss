import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQuery as render } from '../../test/renderWithQuery.testkit'
import { AgentWindow } from './AgentWindow'
import { useAgentStore } from '../../store/agentStore'
import { useStepDisplayStore } from '../../store/stepDisplayStore'
import type { ChatItem } from '../../lib/ai/transcript'
import { resetPageBridge } from '../../lib/bridges.testkit'

/**
 * 长会话的**实测**（2026-11-02，评审第 5 条："先量再做"）。
 *
 * 虚拟化不是免费的：对话是"贴底滚动 + TurnRail 定位 + 高度不定（markdown / 工具卡 / 流式）"，
 * 上虚拟化要重写锚定与 rail 偏移。所以先量，再决定值不值。
 *
 * 这里量两件东西：
 *  ① **DOM 节点数**（确定性，CI 稳定）—— 它是渲染成本的主要代理指标；
 *  ② **渲染耗时**（只打印、不做断言：jsdom 里波动大，写死会变成 flaky 测试）。
 *
 * 阈值写在下面的常量里。
 */
vi.mock('../../lib/agentSessionApi', () => ({
  agentRunApi: { record: vi.fn(), list: vi.fn() },
}))

const item = (over: Partial<ChatItem>): ChatItem => ({
  id: 'i',
  index: 0,
  role: 'assistant',
  text: '',
  thinking: '',
  streaming: false,
  error: null,
  stopped: false,
  tools: [],
  ...over,
})

/** 造 n 条消息：用户一行 + 助手（带一段 markdown 正文）。 */
function conversation(n: number): ChatItem[] {
  const items: ChatItem[] = []
  for (let i = 0; i < n; i += 1) {
    if (i % 2 === 0) {
      items.push(
        item({
          id: `u${i}`,
          index: i,
          role: 'user',
          text: `第 ${i} 个问题：帮我看看这个数据集`,
          timestamp: 1_000 + i,
        }),
      )
    } else {
      items.push(
        item({
          id: `a${i}`,
          index: i,
          role: 'assistant',
          text: `回答 ${i}：\n\n- 第一条结论\n- 第二条结论\n\n\`\`\`sql\nselect 1\n\`\`\``,
          timestamp: 1_001 + i,
          timing: { durationMs: 1_200, ttftMs: 200 },
        }),
      )
    }
  }
  return items
}

beforeEach(() => {
  useStepDisplayStore.setState({ mode: 'standard', timing: 'completion' })
  resetPageBridge()
})

describe('长会话实测（量，不虚拟化）', () => {
  const sizes = [200, 500, 1000]
  const results: Array<{ size: number; nodes: number; ms: number }> = []

  it('渲染 200 / 500 / 1000 条：节点数与耗时', () => {
    for (const size of sizes) {
      useAgentStore.setState({
        items: conversation(size),
        streaming: false,
        sessionLoading: false,
        queued: [],
        pendingApproval: null,
      })
      const started = performance.now()
      const view = render(<AgentWindow />)
      const ms = performance.now() - started
      const nodes = view.container.querySelectorAll('*').length
      results.push({ size, nodes, ms })
      console.log(
        `[perf] ${size} 条 → ${nodes} 节点 / ${ms.toFixed(0)}ms（${(nodes / size).toFixed(1)} 节点/条）`,
      )
      view.unmount()
    }
    // 记录（不在断言里用，避免 jsdom 抖动）
    expect(results).toHaveLength(sizes.length)
  })

  it('展开档（verbose）下 1000 条的最坏情况', () => {
    useStepDisplayStore.setState({ mode: 'verbose', timing: 'completion' })
    useAgentStore.setState({
      items: conversation(1000),
      streaming: false,
      sessionLoading: false,
      queued: [],
      pendingApproval: null,
    })
    const started = performance.now()
    const view = render(<AgentWindow />)
    const ms = performance.now() - started
    const nodes = view.container.querySelectorAll('*').length
    console.log(
      `[perf] verbose 1000 条 → ${nodes} 节点 / ${ms.toFixed(0)}ms（${(nodes / 1000).toFixed(1)} 节点/条）`,
    )
    view.unmount()
    expect(nodes).toBeGreaterThan(0)
  })

  it('节点数随消息线性增长：1000 条不得超过 200 条的 6 倍（超了说明有 per-item 的重复挂载）', () => {
    const small = results.find((r) => r.size === 200)?.nodes ?? 0
    const large = results.find((r) => r.size === 1000)?.nodes ?? 0
    expect(small).toBeGreaterThan(0)
    expect(large / small).toBeLessThan(6)
  })
})
