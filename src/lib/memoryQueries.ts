import { agentMemoryApi } from './agentMemoryApi'
import { queryKeys } from './queryKeys'

/**
 * 跨会话记忆的列表查询（设置 → 记忆）。
 *
 * `staleTime: 0`：记忆会被对话里的工具随时改，进设置页就应该看最新的，
 * 而不是吃 30 秒的全局缓存。删除之后由面板自己失效这一条。
 */
export const memoryListQuery = {
  queryKey: queryKeys.memories(),
  queryFn: () => agentMemoryApi.list(100),
  staleTime: 0,
}
