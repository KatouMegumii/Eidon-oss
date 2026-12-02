/**
 * e2e 用的 `@tauri-apps/api/event` 替身：事件总线在浏览器里不存在，
 * `listen` 返回一个空 unlisten 即可（应用只是注册，不依赖它有回放）。
 */
type UnlistenFn = () => void

export async function listen<T>(
  _event: string,
  _handler: (event: { payload: T }) => void,
): Promise<UnlistenFn> {
  return () => {}
}

export async function emit(_event: string, _payload?: unknown): Promise<void> {}
