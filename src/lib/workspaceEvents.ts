import type { QueryClient } from '@tanstack/react-query'
import { listen } from '@tauri-apps/api/event'
import { queryScopes } from './queryKeys'

/**
 * 工作区文件的实时事件（P2）。
 *
 * 后端在 `projects/` 上挂了 watcher：外部编辑器保存 / 新建 / 删除 `.page.json` 时推一条
 * `pages-changed`（250ms 合并）。这里只做一件事：让"当前项目的页面列表"重新拉一次。
 *
 * **不重读正在编辑的那一页**：编辑器有自己的保存时机与未落盘的草稿，外部改动由保存时的
 * revision 冲突拦下（`CONFLICT`），而不是在用户打字时悄悄把内容换掉。
 */
export function subscribeWorkspaceEvents(client: QueryClient): () => void {
  const pending = listen('pages-changed', () => {
    void client.invalidateQueries({ queryKey: queryScopes.projectPages })
  })
  return () => {
    void pending.then((unlisten) => unlisten()).catch(() => undefined)
  }
}
