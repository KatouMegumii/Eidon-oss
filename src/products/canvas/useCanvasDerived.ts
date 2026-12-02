import { useMemo } from 'react'
import type { PageLayout, PageNode } from '../../lib/pageLayoutApi'
import type { UserGuide } from '../../lib/pageEditor/userGuides'

/**
 * 从 `layout` / `selection` 派生出来的只读视图：用户参考线、当前选中的节点、
 * "这一页是不是已经没了"。纯计算，不碰状态，抽出来只为守住编辑器 hook 的行数上限。
 */
export function useCanvasDerived({
  layout,
  selection,
  pageId,
  pages,
  loadError,
}: {
  layout: PageLayout | null
  selection: string[]
  pageId: string | undefined
  pages: { id: string }[] | undefined
  loadError: string | null
}) {
  const guides = useMemo<UserGuide[]>(() => layout?.page.userGuides ?? [], [layout])
  const node = useMemo<PageNode | null>(
    () => layout?.nodes.find((n) => n.id === selection[0]) ?? null,
    [layout, selection],
  )
  // 版面读不出来时，"这一页是不是已经没了"看列表；读得出来就画（版面是权威）。
  const missing =
    !layout && !!loadError && pages !== undefined && !pages.some((p) => p.id === pageId)
  return { guides, node, missing }
}
