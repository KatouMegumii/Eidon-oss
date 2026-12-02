import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_MEMORY_SETTINGS,
  getMemorySettings,
  resetMemorySettings,
  setMemorySettings,
} from './memorySettings'

beforeEach(() => resetMemorySettings())

describe('memorySettings —— 自动记忆默认开、可关、记得住', () => {
  it('默认开（这次的重点就是让它自己长记忆）', () => {
    expect(DEFAULT_MEMORY_SETTINGS.autoDistill).toBe(true)
    expect(getMemorySettings().autoDistill).toBe(true)
  })

  it('关掉之后读回来还是关的（写进 localStorage）', () => {
    setMemorySettings({ autoDistill: false })
    expect(getMemorySettings().autoDistill).toBe(false)
    // 模拟"下次启动"：清掉进程内缓存，只剩 localStorage
    const saved = localStorage.getItem('eidon-agent-memory')
    expect(saved).toContain('false')
    resetMemorySettings()
    localStorage.setItem('eidon-agent-memory', saved ?? '{}')
    expect(getMemorySettings().autoDistill).toBe(false)
  })

  it('坏 JSON / 缺字段回默认，不抛', () => {
    localStorage.setItem('eidon-agent-memory', '{oops')
    resetMemorySettings()
    expect(getMemorySettings().autoDistill).toBe(true)

    localStorage.setItem('eidon-agent-memory', '{"other":1}')
    resetMemorySettings()
    expect(getMemorySettings().autoDistill).toBe(true)
  })
})
