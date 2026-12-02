/**
 * 记忆的进程内缓存 + 提示词块（P1 · 跨会话记忆，2026-11-13）。
 *
 * 为什么要有这一层：`transformContext` 每次 provider 请求前都跑，**不能在那里等一次
 * IPC**（`docs/ENGINEERING.md` §6）。所以记忆在打开助手时读一次进内存，之后 tool 写入 /
 * 删除时同步更新这一份；请求路径上只读数组。
 *
 * 读不到（IPC 失败 / 老库没这表）就当"没有记忆"：不编、也不让整轮请求失败。
 */
import { agentMemoryApi, type AgentMemory } from '../agentMemoryApi'

/** 一次注入最多多少条。 */
export const MAX_CONTEXT_MEMORIES = 12
/** 这一块最多占多少字符（按整条收，不截半句 —— 半句记忆会被当成完整规则）。 */
export const MAX_CONTEXT_MEMORY_CHARS = 1600

let cache: AgentMemory[] = []
let inflight: Promise<void> | null = null
/** 读过一次就不再自动重读：请求路径上只读数组；要刷新得显式 `force`。 */
let loaded = false

/** 当前缓存（按最近更新在前；由 `ensureMemoriesLoaded` / 工具写入维护）。 */
export function cachedMemories(): readonly AgentMemory[] {
  return cache
}

/** 读一次；并发调用共用同一个请求。读失败 = 空，不抛。 */
export function ensureMemoriesLoaded(force = false): Promise<void> {
  if (inflight) return inflight
  if (loaded && !force) return Promise.resolve()
  inflight = agentMemoryApi
    .list(100)
    .then((rows) => {
      cache = rows
      loaded = true
    })
    .catch(() => {
      // 读不到就当没有：记忆是锦上添花，不该让第一轮请求失败。
    })
    .finally(() => {
      inflight = null
    })
  return inflight
}

/** `remember` 之后同步这一份（后端已经去重：同 id 替换，新的排最前）。 */
export function applyMemoryAdded(memory: AgentMemory): void {
  cache = [memory, ...cache.filter((item) => item.id !== memory.id)]
}

/** 编辑之后同步这一份（同一 id 替换、排到最前，与后端 `updated_at` 的口径一致）。 */
export function applyMemoryUpdated(memory: AgentMemory): void {
  cache = [memory, ...cache.filter((item) => item.id !== memory.id)]
}

/** `forget` 之后同步这一份。 */
export function applyMemoryRemoved(id: string): void {
  cache = cache.filter((item) => item.id !== id)
}

/** 测试用：把缓存恢复到"还没加载"。 */
export function resetMemoryCache(): void {
  cache = []
  inflight = null
  loaded = false
}

/**
 * 注入给模型的那一块。
 *
 * - 只列**文字**，不列 id：忘掉/查看走 `forget_memory` / `list_memories`（按文字匹配，
 *   后端本来就不允许两条一模一样的记忆）；
 * - 有预算：条数与总字符都封顶，超出如实说"还有几条没列"，不静默截断；
 * - 结尾那句"无关就别硬套"是内容契约的一部分 —— 记忆最坏的用法是被模型当成
 *   每一轮都适用的指令。
 */
export function formatMemories(memories: readonly AgentMemory[] = cache): string | null {
  if (memories.length === 0) return null

  const lines = ['- 长期记忆（用户以前让你记住的事；与当前任务无关就别硬套，也别整段念给用户）：']
  let used = 0
  let shown = 0
  for (const memory of memories.slice(0, MAX_CONTEXT_MEMORIES)) {
    if (shown > 0 && used + memory.text.length > MAX_CONTEXT_MEMORY_CHARS) break
    lines.push(`  - ${memory.text}`)
    used += memory.text.length
    shown += 1
  }
  if (shown < memories.length) {
    lines.push(`- 另有 ${memories.length - shown} 条没列（用 list_memories 看全）`)
  }
  return lines.join('\n')
}
