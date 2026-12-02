import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }))
vi.mock('../invoke', () => ({ invoke: vi.fn() }))

import { listen } from '@tauri-apps/api/event'
import { invoke } from '../invoke'
import { proxyPathOf, rustFetch } from './rustFetch'
import type { AiProxyEvent } from './rustFetch'

type Handler = (ev: { payload: AiProxyEvent }) => void

let handler: Handler | null = null

/** base64 of the UTF-8 bytes — `btoa` alone is Latin-1 only and would throw on CJK. */
function b64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (const byte of bytes) bin += String.fromCharCode(byte)
  return btoa(bin)
}

async function startedSessionId(): Promise<string> {
  await vi.waitFor(() => expect(invoke).toHaveBeenCalled())
  const call = vi.mocked(invoke).mock.calls[0]
  const request = (call[1] as { request: { session_id: string } }).request
  return request.session_id
}

function send(payload: AiProxyEvent) {
  handler?.({ payload })
}

beforeEach(() => {
  vi.clearAllMocks()
  handler = null
  vi.mocked(listen).mockImplementation(async (_event, cb) => {
    handler = cb as unknown as Handler
    return () => {}
  })
  vi.mocked(invoke).mockResolvedValue(undefined as never)
})

describe('rustFetch —— 把后端的字节流伪装成一个真的 Response', () => {
  it('head 决定状态码，chunk 拼成响应体，done 收尾', async () => {
    const pending = rustFetch('http://ai.local/v1/messages', {
      method: 'POST',
      body: '{"model":"m"}',
    })
    const sid = await startedSessionId()

    // 后端只收到 **端点 id** + path + body：base URL 与 token 由 Rust 从库/Keychain 取，
    // webview 既拿不到、也没法把凭证指向别的主机。
    expect(invoke).toHaveBeenCalledWith('ai_proxy_stream', {
      request: {
        session_id: sid,
        endpoint_id: 'default',
        path: '/v1/messages',
        body: '{"model":"m"}',
      },
    })

    send({ session_id: sid, kind: 'head', status: 200 })
    send({ session_id: sid, kind: 'chunk', data: b64('event: a\n') })
    send({ session_id: sid, kind: 'chunk', data: b64('data: 数据集\n\n') })
    send({ session_id: sid, kind: 'done' })

    const res = await pending
    expect(res.status).toBe(200)
    // 多字节字符跨 chunk 也不能被拆坏 —— 这正是后端用 base64 的理由。
    expect(await res.text()).toBe('event: a\ndata: 数据集\n\n')
  })

  it('非 2xx 原样透传（SDK 才知道怎么读 provider 的错误体）', async () => {
    const pending = rustFetch('http://ai.local/v1/messages', { method: 'POST', body: '{}' })
    const sid = await startedSessionId()

    send({ session_id: sid, kind: 'head', status: 401 })
    send({ session_id: sid, kind: 'chunk', data: b64('{"error":"nope"}') })
    send({ session_id: sid, kind: 'done' })

    const res = await pending
    expect(res.status).toBe(401)
    expect(await res.text()).toBe('{"error":"nope"}')
  })

  it('别的会话的事件必须被忽略（并发流不能串台）', async () => {
    const pending = rustFetch('http://ai.local/v1/messages', { method: 'POST', body: '{}' })
    const sid = await startedSessionId()

    send({ session_id: 'other', kind: 'chunk', data: b64('不该出现') })
    send({ session_id: sid, kind: 'head', status: 200 })
    send({ session_id: sid, kind: 'chunk', data: b64('只有我') })
    send({ session_id: sid, kind: 'done' })

    expect(await (await pending).text()).toBe('只有我')
  })

  it('后端报错时 fetch 直接 reject，而不是给 SDK 一个空响应', async () => {
    const pending = rustFetch('http://ai.local/v1/messages', { method: 'POST', body: '{}' })
    const sid = await startedSessionId()

    send({ session_id: sid, kind: 'error', message: '请先配置 AI（更新凭据）' })

    await expect(pending).rejects.toThrow('请先配置 AI（更新凭据）')
  })

  it('用户中断时通知后端停下（否则流会一直跑）', async () => {
    const ac = new AbortController()
    const pending = rustFetch('http://ai.local/v1/messages', {
      method: 'POST',
      body: '{}',
      signal: ac.signal,
    })
    const sid = await startedSessionId()
    send({ session_id: sid, kind: 'head', status: 200 })
    await pending

    ac.abort()
    expect(invoke).toHaveBeenCalledWith('cancel_ai_proxy', { session_id: sid })
  })

  it('请求体不是字符串就直接失败，不要静默发空 body', async () => {
    await expect(
      rustFetch('http://ai.local/v1/messages', { method: 'POST', body: new Uint8Array() }),
    ).rejects.toThrow('rustFetch 只接受字符串请求体')
  })
})

describe('proxyPathOf —— 只把 path 交给后端', () => {
  it('从完整 URL 里取 pathname', () => {
    expect(proxyPathOf('http://ai.local/v1/messages')).toBe('/v1/messages')
  })

  it('Request 对象也一样', () => {
    expect(proxyPathOf(new Request('http://ai.local/v1/messages'))).toBe('/v1/messages')
  })
})
