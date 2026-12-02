/**
 * 轮末自动蒸馏的**接线**：读设置、按会话节流、问模型、落库、同步缓存。
 *
 * 规则在 `memoryDistill.ts`（纯函数）；这里只做四件事，且每一步失败都**静默**：
 * 这是后台整理，不该让用户这一轮报错、也不该弹出确认卡。
 *
 * 三条约束：
 * 1. **按会话节流**：换会话（或新对话）计数归零，同一段里攒够轮数才跑一次；
 * 2. **先记账再等待**：`markDistilled` 在 `await` 之前，避免同一段被并发触发两次；
 * 3. **来源写 `auto`**：写进去的每一条都带来源，用户能在设置 → 记忆里一眼看出
 *    哪几条是助手自己提的、可直接删。
 */
import { agentMemoryApi } from '../agentMemoryApi'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { askModelOnce } from './agent'
import { applyMemoryAdded, cachedMemories } from './memory'
import {
  DISTILL_SYSTEM_PROMPT,
  distillMemories,
  markDistilled,
  shouldDistill,
} from './memoryDistill'
import { getMemorySettings } from './memorySettings'

/** 上一次蒸馏发生在哪一段会话（换了就重置节流）。 */
let lastSessionId: string | null = null

export interface DistillRunInput {
  sessionId: string | null
  messages: readonly AgentMessage[]
  modelId: string
  endpointId?: string
  protocol?: import('../aiEndpointApi').EndpointProtocol
}

/** 跑一次（不符合条件时**什么都不做**，不报错）。 */
export async function runMemoryDistill(input: DistillRunInput): Promise<void> {
  if (input.sessionId !== lastSessionId) {
    lastSessionId = input.sessionId
    markDistilled([]) // 新会话：计数归零
  }
  if (!getMemorySettings().autoDistill) return
  if (!input.modelId || input.sessionId === null) return
  if (!shouldDistill(input.messages)) return

  // 先记账：`await` 期间可能又有一轮结束，不能让它再跑一遍。
  markDistilled(input.messages)

  const existing = cachedMemories()
  const result = await distillMemories({
    messages: input.messages,
    existing,
    ask: (prompt) =>
      askModelOnce({
        modelId: input.modelId,
        endpointId: input.endpointId,
        protocol: input.protocol,
        system: DISTILL_SYSTEM_PROMPT,
        prompt,
        maxTokens: 512,
      }),
  })

  for (const text of result.memories) {
    try {
      const saved = await agentMemoryApi.add(text, 'auto')
      applyMemoryAdded(saved)
    } catch {
      // 写不进去（例如记忆存满了）：这一轮就到此为止，别把后面的也堆在错误上。
      break
    }
  }
}

/** 测试用：重置节流状态。 */
export function resetMemoryDistillRun(): void {
  lastSessionId = null
  markDistilled([])
}
