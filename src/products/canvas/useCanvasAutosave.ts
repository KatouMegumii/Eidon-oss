import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { pageLayoutApi, type PageLayout } from '../../lib/pageLayoutApi'
import { AppInvokeError } from '../../lib/invoke'

/** 自动保存的节流窗口（用户停手 800ms 后落库）。 */
const AUTOSAVE_MS = 800

/**
 * 画布的自动保存（2026-10-22，判据 7：取数/副作用在 hook）。
 *
 * 三件事，各自都要**守住"别丢草稿"**：
 * 1. 停手 800ms 后保存一次（节流：新的改动会清掉上一个定时器）；
 * 2. 离开页面时**补存一次** —— 最后一下改动可能还躺在节流窗口里；
 * 3. `saveNow`（⌘S）立刻存，成功/失败都给 toast。
 *
 * `layoutRef` / `dirtyRef` 由页面持有（别处也要读即时值），这里只读不写。
 */
export function useCanvasAutosave({
  pageId,
  layout,
  dirty,
  setDirty,
  layoutRef,
  dirtyRef,
  notify,
}: {
  pageId: string | undefined
  layout: PageLayout | null
  dirty: boolean
  setDirty: (d: boolean) => void
  layoutRef: RefObject<PageLayout | null>
  dirtyRef: RefObject<boolean>
  notify: (kind: 'success' | 'error', title: string, detail?: string) => void
}) {
  const [saveError, setSaveError] = useState<string | null>(null)
  /** 非空 = 文件被外部改过，保存被拦下；交给页面渲染"重新加载 / 用我的覆盖"。 */
  const [conflict, setConflict] = useState<string | null>(null)
  const pendingSave = useRef<number | null>(null)

  useEffect(() => {
    if (!layout || !dirty || !pageId) return
    if (pendingSave.current) window.clearTimeout(pendingSave.current)
    const snapshot = layout
    pendingSave.current = window.setTimeout(() => {
      pageLayoutApi
        .save(pageId, snapshot.page, snapshot.nodes)
        .then(() => {
          setDirty(false)
          setSaveError(null)
        })
        .catch((err: unknown) => {
          const detail = err instanceof Error ? err.message : '保存失败'
          setSaveError(detail)
          // 外部编辑器改过这个文件：后端拒绝覆盖，必须让用户看见（不只是按钮上一次 tooltip）。
          if (err instanceof AppInvokeError && err.code === 'CONFLICT') {
            setConflict(detail)
            notify('error', '页面文件已在外部修改，保存已停止', detail)
          }
        })
    }, AUTOSAVE_MS)
    return () => {
      if (pendingSave.current) window.clearTimeout(pendingSave.current)
    }
  }, [layout, dirty, pageId, setDirty, notify])

  // 离开页面时补存一次：别把最后一下改动丢在节流窗口里。
  // 这里**故意**在 cleanup 里读 `ref.current` —— 要的就是"卸载那一刻"的最新值，
  // 提前拷到局部变量反而会存下旧快照（eslint 那条规则针对的是"把 ref 当 DOM 节点"的用法）。
  useEffect(() => {
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps
      const l = layoutRef.current
      // eslint-disable-next-line react-hooks/exhaustive-deps
      if (l && dirtyRef.current && pageId) void pageLayoutApi.save(pageId, l.page, l.nodes)
    }
  }, [pageId, layoutRef, dirtyRef])

  const saveNow = useCallback(async () => {
    const l = layoutRef.current
    if (!l || !pageId) return
    try {
      await pageLayoutApi.save(pageId, l.page, l.nodes)
      setDirty(false)
      setSaveError(null)
      notify('success', '已保存')
    } catch (err) {
      const detail = err instanceof Error ? err.message : '保存失败'
      setSaveError(detail)
      const isConflict = err instanceof AppInvokeError && err.code === 'CONFLICT'
      if (isConflict) setConflict(detail)
      notify('error', isConflict ? '页面文件已在外部修改，保存已停止' : '保存失败', detail)
    }
  }, [notify, pageId, setDirty, layoutRef])

  return {
    saveError,
    setSaveError,
    saveNow,
    conflict,
    clearConflict: () => setConflict(null),
  }
}
