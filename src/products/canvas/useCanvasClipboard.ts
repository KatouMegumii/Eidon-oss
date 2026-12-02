import { useCallback, type Dispatch, type SetStateAction } from 'react'
import { duplicateNode } from '../../lib/pageEditor/nodes'
import { bringForward, bringToFront, sendBackward, sendToBack } from '../../lib/pageEditor/layers'
import type { PageLayout, PageNode, PageSettings } from '../../lib/pageLayoutApi'

/**
 * 剪贴板与图层顺序（2026-10-22，判据 7）。
 *
 * 剪切 / 复制 / 粘贴与 ⌘C·⌘V·⌘X **共用这一份实现**（别处不许再写一遍）——
 * 右键菜单和快捷键都调这里。
 */
export function useCanvasClipboard({
  layoutRef,
  selection,
  setSelection,
  clipboard,
  setClipboard,
  commitEdit,
  notify,
}: {
  layoutRef: { current: PageLayout | null }
  selection: string[]
  setSelection: Dispatch<SetStateAction<string[]>>
  clipboard: PageNode[]
  setClipboard: (nodes: PageNode[]) => void
  commitEdit: (nodes: PageNode[], settings?: Partial<PageSettings>) => void
  notify: (kind: 'success' | 'error', title: string, detail?: string) => void
}) {
  const copySelection = useCallback(() => {
    const cur = layoutRef.current
    if (!cur || selection.length === 0) return
    setClipboard(cur.nodes.filter((n) => selection.includes(n.id)).map((n) => ({ ...n })))
  }, [selection, layoutRef, setClipboard])

  const pasteClipboard = useCallback(() => {
    const cur = layoutRef.current
    if (!cur || clipboard.length === 0) return
    let nodes = cur.nodes
    let height = cur.page.height
    const ids: string[] = []
    for (const src of clipboard) {
      const made = duplicateNode(src, { ...cur.page, height }, nodes)
      nodes = made.nodes
      height = made.height
      ids.push(made.node.id)
    }
    commitEdit(nodes, { height })
    setSelection(ids)
  }, [clipboard, commitEdit, layoutRef, setSelection])

  const cutSelection = useCallback(() => {
    const cur = layoutRef.current
    if (!cur) return
    const picked = cur.nodes.filter((n) => selection.includes(n.id) && !n.locked)
    if (picked.length === 0) {
      notify('error', '请先解锁组件', '锁定的组件不会被剪切')
      return
    }
    setClipboard(picked.map((n) => ({ ...n })))
    commitEdit(cur.nodes.filter((n) => !picked.some((p) => p.id === n.id)))
    setSelection([])
  }, [commitEdit, notify, selection, layoutRef, setClipboard, setSelection])

  const arrange = useCallback(
    (action: 'front' | 'back' | 'forward' | 'backward') => {
      const cur = layoutRef.current
      if (!cur || selection.length === 0) return
      const fn =
        action === 'front'
          ? bringToFront
          : action === 'back'
            ? sendToBack
            : action === 'forward'
              ? bringForward
              : sendBackward
      const next = fn(cur.nodes, selection)
      if (!next) return // 已经在那一端：不是一次改动，别压快照
      commitEdit(next)
    },
    [commitEdit, layoutRef, selection],
  )

  return { copySelection, pasteClipboard, cutSelection, arrange }
}
