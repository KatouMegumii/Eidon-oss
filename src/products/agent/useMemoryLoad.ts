/**
 * 把长期记忆读进内存（每个窗口一次）。
 *
 * 为什么要有这个 hook：`transformContext` 每请求都跑，**不能在那里等 IPC**
 * （`docs/ENGINEERING.md` §6），所以记忆在窗口挂载时读一次；写 / 删时工具自己同步缓存。
 * 单独成文件只是为了让 `AgentWindow` 那行调用保持一行（巨函数棘轮）。
 */
import { useEffect } from 'react'
import { ensureMemoriesLoaded } from '../../lib/ai/memory'

export function useMemoryLoad(): void {
  useEffect(() => {
    void ensureMemoriesLoaded()
  }, [])
}
