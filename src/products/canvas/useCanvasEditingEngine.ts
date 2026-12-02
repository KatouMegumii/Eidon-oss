import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import {
  pageLayoutApi,
  type PageLayout,
  type PageNode,
  type PageSettings,
} from '../../lib/pageLayoutApi'
import { normalizeGroups } from '../../lib/pageEditor/groups'
import { crossFadePage } from '../../lib/viewTransition'

/** 一份"整页快照"，与落库的形状一致（撤销/重做的单位）。 */
export type Snapshot = { settings: PageSettings; nodes: PageNode[] }

/**
 * 画布的**编辑内核**（2026-10-22，判据 7 最后一刀）。
 *
 * 这里是"所有改动都必经的那一条路"：
 *
 * | 成员 | 作用 |
 * | --- | --- |
 * | `undoStack` / `redoStack` | 双栈，每项是整页快照（上限 80） |
 * | `gestureRef` | 一次手势（拖动 / 连续输入）只压一次快照 |
 * | `pushSnapshot` / `writeLayout` | 压快照 / 写 layout + 置脏 + 清保存错误 |
 * | `commitEdit` | **离散改动的唯一入口**（也供 AI 的 `applyNodes` 用） |
 * | `liveEdit` / `endEdit` | 手势中的每一帧 / 松手收尾 |
 * | `undo` / `redo` | ⌘Z / ⇧⌘Z；参考线随页面设置一起退 |
 * | 读页 effect | 读回来先 `normalizeGroups`（**不置脏**），图片读成 data URL |
 *
 * `layout` 本身仍由页面持有（渲染要用），这里只通过 `layoutRef` 读即时值 ——
 * 于是"编辑内核"和"界面状态"没有互相持有。
 */
export function useCanvasEditingEngine({
  pageId,
  layoutRef,
  setLayout,
  setDirty,
  setSaveError,
  setImageUrls,
  setLoadError,
  setSelection,
}: {
  pageId: string | undefined
  layoutRef: { current: PageLayout | null }
  setLayout: Dispatch<SetStateAction<PageLayout | null>>
  setDirty: (v: boolean) => void
  setSaveError: (v: string | null) => void
  setImageUrls: Dispatch<SetStateAction<Record<string, string>>>
  setLoadError: (v: string | null) => void
  setSelection: Dispatch<SetStateAction<string[]>>
}) {
  const undoStack = useRef<Snapshot[]>([])
  const redoStack = useRef<Snapshot[]>([])
  const [, forceRender] = useState(0)
  /** 当前这次"手势"（拖动 / 连续输入）的 key；换 key 时才压快照 */
  const gestureRef = useRef<string | null>(null)

  const pushSnapshot = useCallback(() => {
    const cur = layoutRef.current
    if (!cur) return
    undoStack.current.push({
      // 整页设置（含 `userGuides`）—— 撤销一步能把参考线一起退回去
      settings: { ...cur.page },
      nodes: cur.nodes.map((n) => ({ ...n })),
    })
    if (undoStack.current.length > 80) undoStack.current.shift()
    redoStack.current = []
  }, [layoutRef])

  const writeLayout = useCallback(
    (next: PageNode[], settings?: Partial<PageSettings>) => {
      // **每一次写回都过一遍组合归一化**（2026-10-13 加组合）：把成员的归属理自洽
      // （父指针悬挂 → 顶层、防环）、把同一组合的后代收成连续一段、并按后代重算组合矩形。
      // 放在这里而不是各个编辑入口，是因为"改版面"的入口太多了（拖动 / 对齐 / 加删 /
      // 撤销…），漏一个就会出现"组合框跟成员对不上"。没改动时它返回**同一个引用**，
      // 不会白白触发重渲染。
      const normalized = normalizeGroups(next)
      setLayout((cur) =>
        cur ? { page: { ...cur.page, ...(settings ?? {}) }, nodes: normalized } : cur,
      )
      setDirty(true)
      setSaveError(null)
    },
    [setDirty, setLayout, setSaveError],
  )

  const commitEdit = useCallback(
    (next: PageNode[], settings?: Partial<PageSettings>) => {
      pushSnapshot()
      writeLayout(next, settings)
    },
    [pushSnapshot, writeLayout],
  )

  const liveEdit = useCallback(
    (key: string, next: PageNode[], settings?: Partial<PageSettings>) => {
      if (gestureRef.current !== key) {
        gestureRef.current = key
        pushSnapshot()
      }
      writeLayout(next, settings)
    },
    [pushSnapshot, writeLayout],
  )

  const endEdit = useCallback(() => {
    gestureRef.current = null
  }, [])

  const undo = useCallback(() => {
    const cur = layoutRef.current
    const prev = undoStack.current.pop()
    if (!prev || !cur) return
    redoStack.current.push({
      settings: { ...cur.page },
      nodes: cur.nodes.map((n) => ({ ...n })),
    })
    // `prev.settings` 是整页设置（含 `userGuides`）→ 参考线跟着一起退回去
    setLayout({ page: { ...cur.page, ...prev.settings }, nodes: prev.nodes })
    setSelection((sel) => sel.filter((id) => prev.nodes.some((n) => n.id === id)))
    setDirty(true)
    forceRender((n) => n + 1)
  }, [layoutRef, setDirty, setLayout, setSelection])

  const redo = useCallback(() => {
    const cur = layoutRef.current
    const next = redoStack.current.pop()
    if (!next || !cur) return
    undoStack.current.push({
      settings: { ...cur.page },
      nodes: cur.nodes.map((n) => ({ ...n })),
    })
    setLayout({ page: { ...cur.page, ...next.settings }, nodes: next.nodes })
    setDirty(true)
    forceRender((n) => n + 1)
  }, [layoutRef, setDirty, setLayout])

  // ── 读一整页（板 + 组件），并把用到的图片读成 data URL ──
  useEffect(() => {
    let alive = true
    if (!pageId) return
    setLoadError(null)
    pageLayoutApi
      .get(pageId)
      .then((l) => {
        if (!alive) return
        // 读回来先过一遍组合归一化（**不置脏** —— 这是"修"不是"编辑"，跟网格页读回来的
        // `snapGridAll` 同一个口径）：把早期版本存丢 `group_id` 留下的空组合清掉、把组合
        // 矩形按后代重算。没改动时它返回同一个引用。
        const apply = () => {
          setLayout({ ...l, nodes: normalizeGroups(l.nodes) })
          undoStack.current = []
          redoStack.current = []
          setDirty(false)
          setSaveError(null)
        }
        /**
         * 换页（不是首次加载）：旧页 → 新页的交替换成**交叉淡入** ——
         * 直接 `setLayout` 是硬切，舞台上那条 160ms 淡入只是从空白里淡出来，
         * 看着像闪一下（用户 2026-11-16："切换的效果还是很僵硬"）。
         * 不支持 View Transitions 时 `crossFadePage` 直接执行 `apply`，行为不变。
         */
        if (layoutRef.current && layoutRef.current.page.id !== l.page.id) {
          crossFadePage(apply)
        } else {
          apply()
        }
        const paths = new Set(
          l.nodes
            .filter((n) => n.kind === 'image')
            .map((n) => (n.props as { src: string }).src)
            .filter(Boolean),
        )
        for (const path of paths) {
          pageLayoutApi
            .readAsset(l.page.project_id, path)
            .then((url) => {
              if (alive) setImageUrls((prev) => ({ ...prev, [path]: url }))
            })
            .catch(() => undefined) // 图片读不出来就是空框，不打断整页
        }
      })
      .catch((err: unknown) => {
        if (alive) setLoadError(err instanceof Error ? err.message : '读取页面失败')
      })
    return () => {
      alive = false
    }
  }, [pageId, layoutRef, setSaveError, setDirty, setImageUrls, setLayout, setLoadError])

  return {
    commitEdit,
    liveEdit,
    endEdit,
    pushSnapshot,
    undo,
    redo,
    canUndo: undoStack.current.length > 0,
    canRedo: redoStack.current.length > 0,
  }
}
