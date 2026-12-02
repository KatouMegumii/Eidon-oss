import { useEffect, type RefObject } from 'react'
import { registerPageBridge } from '../../lib/bridges'
import type { PageLayout, PageNode, PageSettings } from '../../lib/pageLayoutApi'
import type { CanvasChange } from '../../contracts/canvas'

/**
 * 把编辑能力发布给 AI（见 `lib/bridges.ts`）。
 *
 * AI 页面 / 入口不在编辑器组件树里，够不到 `commitEdit`；不发布这个把手，
 * AI 就只能绕过撤销栈直接写文件（既不可撤销，又会跟节流保存打架）。
 * 走 `commitEdit` → **AI 的改动和人的改动是同一个撤销栈**。
 */
export function usePageBridge({
  pageId,
  projectId,
  layoutRef,
  selectionRef,
  alignTarget,
  commitEdit,
  setPreview,
  setSelection,
}: {
  pageId: string | undefined
  projectId: string | undefined
  layoutRef: RefObject<PageLayout | null>
  selectionRef: RefObject<string[]>
  alignTarget: 'selection' | 'canvas'
  commitEdit: (nodes: PageLayout['nodes'], settings?: Partial<PageSettings>) => void
  setPreview: React.Dispatch<React.SetStateAction<CanvasChange[] | null>>
  setSelection: (selection: string[]) => void
}) {
  useEffect(() => {
    if (!pageId || !projectId) return
    return registerPageBridge({
      pageId,
      projectId,
      getLayout: () => {
        const layout = layoutRef.current
        if (!layout) throw new Error('页面还没加载完')
        return layout
      },
      // 选区与「对齐参考」是 AI 上下文的一部分（用户说"把选中的这几个对齐"时，
      // 模型要拿到 id 和矩形，而不是反问是哪几个）。
      getSelection: () => [...(selectionRef.current ?? [])],
      getAlignTarget: () => alignTarget,
      applyNodes: (next: PageNode[], settings?: Partial<PageSettings>) =>
        commitEdit(next, settings),
      setPreview,
      /**
       * 定位一个组件：选中它 + 滚进视区。
       *
       * 用 DOM 查而不是把 ref 传下来：画布已经把每个组件渲染成 `[data-node]`，
       * 而"滚进视区"本来就是浏览器的事（`scrollIntoView` 会自己算缩放后的位置）。
       * 查询**限定在画布的滚动容器里**，不去全文档瞎找。
       */
      locate: (nodeId) => {
        setSelection([nodeId])
        const el = document.querySelector(`.stage-viewport [data-node="${CSS.escape(nodeId)}"]`)
        el?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' })
      },
    })
  }, [
    pageId,
    projectId,
    commitEdit,
    layoutRef,
    selectionRef,
    alignTarget,
    setPreview,
    setSelection,
  ])
}
