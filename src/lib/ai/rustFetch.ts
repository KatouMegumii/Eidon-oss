/**
 * The `fetch` implementation handed to `pi-ai` in place of the network.
 *
 * `pi-ai`'s Anthropic adapter accepts a custom `fetch` (`ProviderRequestOptions.fetch`),
 * so we let it build a completely normal provider request — headers, system
 * blocks, tool declarations, retries, SSE parsing — and only intercept the
 * transport. The request never leaves the process as an HTTP call from the
 * webview: it goes to Rust, which holds the credential.
 *
 * Returning a real `Response` (rather than a bespoke stream type) is what keeps
 * the SDK on its normal path: it reads `status`, `headers`, and `body` exactly
 * as it would from the network.
 */
/**
 * 传输层：`pi-ai` 的 fetch 实现 + Rust 代理通道（原来拆在 `proxy.ts`，2026-10-22 合并）。
 *
 * Agent loop 跑在 webview 里，**token 不在**。每次 provider 请求都走 `ai_proxy_stream`，
 * 由 Rust 从 Keychain 取凭证并回传原始字节流。线上格式刻意很笨：路径 + body + 字节；
 * Anthropic 的语义（system blocks / tools / tool_use / 缓存）全留在 `pi-ai` 这一侧。
 */
import type { FetchFunction } from '@earendil-works/pi-ai'
import type { UnlistenFn } from '@tauri-apps/api/event'
import { listen } from '@tauri-apps/api/event'
import { invoke } from '../invoke'

export const AI_PROXY_EVENT = 'ai-proxy://event'

/** Mirrors Rust `AiProxyEvent`. */
export interface AiProxyEvent {
  session_id: string
  /** `head` (response status) | `chunk` | `done` | `error`. */
  kind: 'head' | 'chunk' | 'done' | 'error'
  status?: number | null
  /** Base64-encoded response bytes (`chunk` only). */
  data?: string | null
  message?: string | null
}

/** Mirrors Rust `AiProxyRequest`. */
export interface AiProxyRequest {
  session_id: string
  /**
   * 用哪个端点（`ai_endpoints.id`）。
   *
   * 这里给的是**已存库的端点 id**，不是主机名 —— 真正的 base URL 由 Rust 从库里读，
   * 所以前端依然没法把凭证指向任意主机。
   */
  endpoint_id: string
  /** Path relative to the endpoint's base URL — never a host. */
  path: string
  /** Request body already serialized by `pi-ai`. */
  body: string
}

export const aiProxyApi = {
  stream: (request: AiProxyRequest) => invoke<void>('ai_proxy_stream', { request }),
  cancel: (sessionId: string) => invoke<boolean>('cancel_ai_proxy', { session_id: sessionId }),
}

/**
 * Decode one base64 chunk into bytes.
 *
 * The backend sends base64 rather than text because an HTTP chunk boundary can
 * land inside a multi-byte UTF-8 character — decoding per chunk would corrupt
 * CJK text, which is most of what this app produces.
 */
export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
  return out
}

let counter = 0

/** Unique per call so concurrent streams cannot cross-talk on the channel. */
export function nextProxySessionId(): string {
  counter += 1
  return `agent-${Date.now().toString(36)}-${counter}`
}

/**
 * The path the backend will see. Only the path is meaningful: the origin is a
 * placeholder (`http://ai.local`) because the real host belongs to Rust and must
 * never be part of the frontend bundle.
 */
export function proxyPathOf(input: RequestInfo | URL): string {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  return new URL(url, 'http://ai.local').pathname
}

/**
 * 造一个"发往指定端点"的 fetch。
 *
 * 端点 id 只是**一个 id**（真正的 base URL 由 Rust 从库里读），所以前端仍然
 * 没法把凭证指向任意主机。默认那份 `rustFetch` 用默认端点，历史调用点不用改。
 */
/** 与 Rust 侧 `ai_endpoint::DEFAULT_ENDPOINT_ID` 同一个值（种子里那个历史端点）。 */
export const DEFAULT_ENDPOINT_ID = 'default'

export function createRustFetch(endpointId: string): FetchFunction {
  return async (input, init) => {
    const sessionId = nextProxySessionId()
    const path = proxyPathOf(input)

    if (typeof init?.body !== 'string') {
      // pi-ai always hands us a serialized JSON body; anything else means the
      // integration changed underneath us and silently sending "" would produce a
      // confusing provider error instead of a clear one.
      throw new Error('rustFetch 只接受字符串请求体')
    }

    let controller: ReadableStreamDefaultController<Uint8Array> | null = null
    let closed = false
    let unlisten: UnlistenFn | null = null
    let headSettled = false

    let resolveHead!: (status: number) => void
    let rejectHead!: (err: Error) => void
    const head = new Promise<number>((resolve, reject) => {
      resolveHead = resolve
      rejectHead = reject
    })

    const cleanup = () => {
      unlisten?.()
      unlisten = null
    }

    const finishWith = (err: Error) => {
      if (!headSettled) {
        headSettled = true
        rejectHead(err)
      } else if (!closed) {
        closed = true
        controller?.error(err)
      }
      cleanup()
    }

    unlisten = await listen(AI_PROXY_EVENT, (ev) => {
      const e = ev.payload as AiProxyEvent
      if (e.session_id !== sessionId) return

      switch (e.kind) {
        case 'head':
          if (!headSettled) {
            headSettled = true
            resolveHead(e.status ?? 200)
          }
          return
        case 'chunk':
          if (e.data && !closed) controller?.enqueue(base64ToBytes(e.data))
          return
        case 'done':
          if (!headSettled) {
            // Stream ended before any status — treat as an empty 200 so the SDK
            // reports a provider-level problem rather than a transport one.
            headSettled = true
            resolveHead(200)
          }
          if (!closed) {
            closed = true
            controller?.close()
          }
          cleanup()
          return
        default:
          finishWith(new Error(e.message ?? 'AI 代理出错'))
      }
    })

    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c
      },
      cancel() {
        // The SDK dropped the body (e.g. the user aborted) — stop the backend too.
        closed = true
        void aiProxyApi.cancel(sessionId)
        cleanup()
      },
    })

    const onAbort = () => {
      void aiProxyApi.cancel(sessionId)
    }
    init.signal?.addEventListener('abort', onAbort)

    aiProxyApi
      .stream({
        session_id: sessionId,
        endpoint_id: endpointId,
        path,
        body: init.body,
      })
      .catch((err: unknown) => {
        finishWith(err instanceof Error ? err : new Error(String(err)))
      })

    const status = await head
    // `new Response` rejects statuses outside 200–599; a broken proxy is a 502.
    const safeStatus = status >= 200 && status <= 599 ? status : 502
    return new Response(stream, {
      status: safeStatus,
      headers: { 'content-type': 'text/event-stream' },
    })
  }
}

/** 默认端点那一份（历史调用点用）。 */
export const rustFetch: FetchFunction = createRustFetch(DEFAULT_ENDPOINT_ID)
