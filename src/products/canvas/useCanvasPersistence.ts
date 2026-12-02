import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { PageLayout } from '../../lib/pageLayoutApi'
import { useCanvasAutosave } from './useCanvasAutosave'
import { useCanvasConflict } from './useCanvasConflict'

/**
 * 页面持久化的两个副作用：自动保存（节流 / ⌘S / 离开补存）与文件冲突的两条出路。
 *
 * 合成一个 hook 只是为了让 `useCanvasEditor` 别继续超行数棘轮 —— 两者本来就围绕
 * 同一份 "layout + revision" 状态，放一起也说得通。
 */
export function useCanvasPersistence({
  pageId,
  layout,
  dirty,
  setDirty,
  layoutRef,
  dirtyRef,
  setLayout,
  notify,
}: {
  pageId: string | undefined
  layout: PageLayout | null
  dirty: boolean
  setDirty: (dirty: boolean) => void
  layoutRef: RefObject<PageLayout | null>
  dirtyRef: RefObject<boolean>
  setLayout: Dispatch<SetStateAction<PageLayout | null>>
  notify: (kind: 'success' | 'error', title: string, detail?: string) => void
}) {
  const {
    saveError,
    setSaveError: setError,
    saveNow,
    conflict,
    clearConflict,
  } = useCanvasAutosave({
    pageId,
    layout,
    dirty,
    setDirty,
    layoutRef,
    dirtyRef,
    notify,
  })
  const { reloadFromDisk, overwriteFromMemory } = useCanvasConflict({
    pageId,
    layoutRef,
    setLayout,
    setDirty,
    setSaveError: setError,
    notify,
  })
  return {
    saveError,
    setSaveError: setError,
    saveNow,
    conflict,
    clearConflict,
    reloadFromDisk,
    overwriteFromMemory,
  }
}
