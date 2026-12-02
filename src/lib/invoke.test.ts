import { describe, it, expect, vi, beforeEach } from 'vitest'
import { AppInvokeError, invoke, invokeErrorDetail, type ErrorDto } from './invoke'

// Stub the Tauri core module before importing invoke.
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}))

import { invoke as tauriInvoke } from '@tauri-apps/api/core'
const mockTauriInvoke = vi.mocked(tauriInvoke)

beforeEach(() => {
  vi.clearAllMocks()
})

describe('invoke — success path', () => {
  it('returns the resolved value from Tauri', async () => {
    mockTauriInvoke.mockResolvedValue({ status: 'ok', version: '0.0.0' })
    const result = await invoke<{ status: string }>('health_check')
    expect(result.status).toBe('ok')
  })
})

describe('invoke — ErrorDto from Rust', () => {
  const cases: Array<{ dto: ErrorDto; expectedCode: ErrorDto['code'] }> = [
    { dto: { code: 'INTERNAL', message: 'boom' }, expectedCode: 'INTERNAL' },
    { dto: { code: 'NOT_FOUND', message: 'missing' }, expectedCode: 'NOT_FOUND' },
    { dto: { code: 'INVALID_INPUT', message: 'bad' }, expectedCode: 'INVALID_INPUT' },
    { dto: { code: 'IO', message: 'I/O error occurred' }, expectedCode: 'IO' },
    { dto: { code: 'DATABASE', message: 'db fail' }, expectedCode: 'DATABASE' },
    { dto: { code: 'TIMEOUT', message: '查询超过 30 秒已中断' }, expectedCode: 'TIMEOUT' },
  ]

  for (const { dto, expectedCode } of cases) {
    it(`maps ${expectedCode} to AppInvokeError`, async () => {
      mockTauriInvoke.mockRejectedValue(dto)
      await expect(invoke('any_command')).rejects.toThrow(AppInvokeError)

      try {
        await invoke('any_command')
      } catch (err) {
        expect(err).toBeInstanceOf(AppInvokeError)
        expect((err as AppInvokeError).code).toBe(expectedCode)
        expect((err as AppInvokeError).message).toBe(dto.message)
      }
    })
  }
})

describe('invoke — non-ErrorDto rejection', () => {
  it('wraps a plain string rejection as INTERNAL', async () => {
    mockTauriInvoke.mockRejectedValue('network timeout')
    await expect(invoke('any_command')).rejects.toThrow(AppInvokeError)

    try {
      await invoke('any_command')
    } catch (err) {
      expect((err as AppInvokeError).code).toBe('INTERNAL')
      expect((err as AppInvokeError).message).toBe('network timeout')
    }
  })

  it('wraps a native Error rejection as INTERNAL', async () => {
    mockTauriInvoke.mockRejectedValue(new Error('native error'))

    try {
      await invoke('any_command')
    } catch (err) {
      expect((err as AppInvokeError).code).toBe('INTERNAL')
      expect((err as AppInvokeError).message).toBe('native error')
    }
  })
})

describe('AppInvokeError', () => {
  it('has name AppInvokeError', () => {
    const err = new AppInvokeError({ code: 'INTERNAL', message: 'x' })
    expect(err.name).toBe('AppInvokeError')
  })

  it('exposes raw dto', () => {
    const dto: ErrorDto = { code: 'NOT_FOUND', message: 'thing' }
    const err = new AppInvokeError(dto)
    expect(err.raw).toEqual(dto)
  })
})

/**
 * 给用户看的错误细节（2026-11-06）。
 *
 * 场景：前端调了后端**还没有**的命令（dev 里热更了前端、Rust 进程没重启）。Tauri 只回
 * "Command xxx not found"，对用户没有意义 —— 这里把它翻成"该重启应用"。
 */
describe('invokeErrorDetail', () => {
  it('"Command xxx not found" 补一句该做什么', () => {
    const detail = invokeErrorDetail(new Error('Command agent_session_set_pinned not found'))
    expect(detail).toContain('应用需要重启')
  })

  it('其它错误原样给出', () => {
    expect(invokeErrorDetail(new Error('数据库被锁住了'))).toBe('数据库被锁住了')
  })

  it('不是 Error 就没有细节', () => {
    expect(invokeErrorDetail('boom')).toBeUndefined()
    expect(invokeErrorDetail(null)).toBeUndefined()
  })
})
