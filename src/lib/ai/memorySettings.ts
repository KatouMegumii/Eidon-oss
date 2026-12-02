/**
 * 记忆的两条设置（P1，2026-11-16）：是否允许**自动蒸馏**、以及它攒多少轮跑一次。
 *
 * 放 localStorage（与宽度偏好、步骤展示那几档同一套）：它是**这台机器的偏好**，
 * 不是会话内容；也没必要为它加一条 Rust 命令。
 *
 * 默认**开**：自动记忆是这次要做的重点，默认关掉等于没做。写成一条明确的开关，
 * 不想要的人在设置 → 记忆里一键关。
 */
import { useSyncExternalStore } from 'react'

export interface MemorySettings {
  /** 轮末自动从对话里提炼记忆（`auto` 来源）。 */
  autoDistill: boolean
}

const KEY = 'eidon-agent-memory'
export const DEFAULT_MEMORY_SETTINGS: MemorySettings = { autoDistill: true }

let cache: MemorySettings | null = null
const listeners = new Set<() => void>()

const emit = () => {
  for (const fn of listeners) fn()
}

function read(): MemorySettings {
  if (cache) return cache
  try {
    const raw = localStorage.getItem(KEY)
    const parsed = raw ? (JSON.parse(raw) as Partial<MemorySettings>) : {}
    cache = {
      autoDistill:
        typeof parsed.autoDistill === 'boolean'
          ? parsed.autoDistill
          : DEFAULT_MEMORY_SETTINGS.autoDistill,
    }
  } catch {
    // 读不出来 / 存的是坏 JSON：回默认值，不因为一条偏好把设置页打挂。
    cache = { ...DEFAULT_MEMORY_SETTINGS }
  }
  return cache
}

export function getMemorySettings(): MemorySettings {
  return read()
}

export function setMemorySettings(next: Partial<MemorySettings>): void {
  cache = { ...read(), ...next }
  try {
    localStorage.setItem(KEY, JSON.stringify(cache))
  } catch {
    // 存不上也不打断：这一次运行里开关仍是生效的。
  }
  emit()
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** 组件里读设置（设置页那一行开关）。 */
export function useMemorySettings(): MemorySettings {
  return useSyncExternalStore(subscribe, getMemorySettings)
}

/** 测试用：清掉缓存、订阅与落盘的偏好（下一次 `read()` 回到默认值）。 */
export function resetMemorySettings(): void {
  cache = null
  listeners.clear()
  try {
    localStorage.removeItem(KEY)
  } catch {
    // 无 localStorage 的环境（node）本来也没存过。
  }
}
