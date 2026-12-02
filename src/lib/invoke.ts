import { invoke as tauriInvoke } from '@tauri-apps/api/core'

/** Stable error codes mirrored from Rust `ErrorCode`. */
export type ErrorCode =
  'INTERNAL' | 'NOT_FOUND' | 'INVALID_INPUT' | 'IO' | 'DATABASE' | 'TIMEOUT' | 'CONFLICT'

/** Serialised form of Rust `ErrorDto` as received over IPC. */
export interface ErrorDto {
  code: ErrorCode
  message: string
}

/** Application-level error thrown by `invoke`. */
export class AppInvokeError extends Error {
  readonly code: ErrorCode
  readonly raw: ErrorDto

  constructor(dto: ErrorDto) {
    super(dto.message)
    this.name = 'AppInvokeError'
    this.code = dto.code
    this.raw = dto
  }
}

function isErrorDto(value: unknown): value is ErrorDto {
  if (typeof value !== 'object' || value === null) return false
  const obj = value as Record<string, unknown>
  return typeof obj['code'] === 'string' && typeof obj['message'] === 'string'
}

/**
 * Unified wrapper around `@tauri-apps/api/core` invoke.
 * Converts Rust `CommandError` (which serialises as `ErrorDto`) into
 * `AppInvokeError` so callers always catch a typed error, never a raw string.
 */
export async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await tauriInvoke<T>(command, args)
  } catch (err) {
    // Tauri serialises Err(CommandError) as the `ErrorDto` JSON object.
    if (isErrorDto(err)) {
      throw new AppInvokeError(err)
    }
    // Unexpected/non-Tauri error — wrap so callers always see Error instances.
    throw new AppInvokeError({
      code: 'INTERNAL',
      message: err instanceof Error ? err.message : String(err),
    })
  }
}

/**
 * 给用户看的错误细节。
 *
 * Tauri 在"前端调了后端**没有的**命令"时只会回一句 `Command xxx not found` ——
 * 开发时最常见的成因是：vite 热更了前端，但跑着的 Rust 进程还是旧的（新增命令得重启）。
 * 这句话本身对用户没有任何意义，所以补一句"该做什么"。
 */
export function invokeErrorDetail(err: unknown): string | undefined {
  const message = err instanceof Error ? err.message : undefined
  if (!message) return undefined
  if (/command\s+\S+\s+not found/i.test(message)) {
    return `${message}（应用需要重启：这是后端新增的命令）`
  }
  return message
}
