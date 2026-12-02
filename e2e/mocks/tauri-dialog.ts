/**
 * e2e 用的 `@tauri-apps/plugin-dialog` 替身：浏览器里没有原生文件选择器。
 *
 * 默认返回 `null` = 用户取消（"取消不是错误"这条路径本来就要能走）。
 * 需要真的选一个目录的用例，在地址上带 `?pick=path`，这里就返回一个固定路径。
 */
export async function open(): Promise<string | null> {
  if (typeof window !== 'undefined' && window.location.search.includes('pick=path')) {
    return '/tmp/eidon-e2e-2'
  }
  return null
}

export async function save(): Promise<null> {
  return null
}

export async function message(): Promise<void> {}
export async function ask(): Promise<boolean> {
  return false
}
export async function confirm(): Promise<boolean> {
  return false
}
