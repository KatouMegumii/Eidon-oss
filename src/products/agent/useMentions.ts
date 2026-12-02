/**
 * `@` 提及的**接线**：数据从哪来、选中之后往哪儿放。
 *
 * 纯规则在 `mentions.ts`；这一层只做三件事：
 * 1. 数据：数据集取工作区缓存、页面取**当前项目**的缓存（都是现成的 query，
 *    没打开输入卡时不请求 —— `enabled` 跟着 `@` 走）；
 * 2. 选中之后：把文字换成 `@名字 `，并把 id 记进 store 的待发引用；
 * 3. 键盘：上下选、回车 / Tab 落、Esc 收。焦点始终留在 textarea（本仓浮层不抢焦点）。
 */
import { useCallback, useMemo, useState, type KeyboardEvent, type RefObject } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { DatasetSummary } from '../../lib/datasetApi'
import { datasetApi } from '../../lib/datasetApi'
import type { CanvasPage } from '../../lib/pageApi'
import { queryKeys } from '../../lib/queryKeys'
import { projectPagesQuery } from '../../lib/workspaceNav'
import { currentProjectId } from '../../lib/ai/currentView'
import { useAgentStore } from '../../store/agentStore'
import {
  applyMention,
  filterMentions,
  mentionQueryAt,
  type MentionCandidate,
  type MentionQuery,
} from './mentions'

/** 数据集 / 页面 → 候选。页面按当前项目取；数据集是工作区全量。 */
function candidatesOf(
  datasets: readonly DatasetSummary[] | undefined,
  pages: readonly CanvasPage[] | undefined,
  projectId: string | null,
): MentionCandidate[] {
  const out: MentionCandidate[] = []
  for (const dataset of datasets ?? []) {
    out.push({
      kind: 'dataset',
      id: dataset.id,
      name: dataset.name,
      versionId: dataset.latest_version_id,
    })
  }
  for (const page of pages ?? []) {
    out.push({ kind: 'page', id: page.id, name: page.name, projectId })
  }
  return out
}

export function useMentions({
  text,
  setText,
  inputRef,
}: {
  text: string
  setText: (next: string) => void
  inputRef: RefObject<HTMLTextAreaElement | null>
}) {
  const addRef = useAgentStore((s) => s.addRef)
  const [range, setRange] = useState<MentionQuery | null>(null)
  const [active, setActive] = useState(0)

  // 打开那一刻读一次：项目 id 来自路由（非组件代码拿不到 `useParams`）。
  // `@` 是用户动作触发的，所以"现在在哪个项目"在这一刻是准的；只解析路由，不读画布。
  const projectId = currentProjectId()
  const datasetsQuery = useQuery({
    queryKey: queryKeys.workspaceDatasets(),
    queryFn: () => datasetApi.listAll(),
    enabled: range !== null,
  })
  const pagesQuery = useQuery({
    ...projectPagesQuery(projectId ?? ''),
    enabled: range !== null && projectId !== null,
  })

  const items = useMemo(
    () => candidatesOf(datasetsQuery.data, projectId ? pagesQuery.data : [], projectId),
    [datasetsQuery.data, pagesQuery.data, projectId],
  )
  const matches = useMemo(() => (range ? filterMentions(items, range.query) : []), [items, range])
  /** 菜单开着 = 光标在一个 `@` 里；没有候选时界面不画（不占一行"没有结果"）。 */
  const open = range !== null && matches.length > 0

  /** 文字 / 光标变了：重新判一次。**有就更新、没有就收**（同一条路，不会卡在半开）。 */
  const sync = useCallback((next: string, caret: number | null) => {
    setRange(mentionQueryAt(next, caret ?? next.length))
    setActive(0)
  }, [])

  const close = useCallback(() => setRange(null), [])

  const pick = useCallback(
    (item: MentionCandidate) => {
      if (!range) return
      // 光标可能已经动过（用户点了别处再点回来）：替换到"现在"的位置，而不是
      // 上一次 change 事件里记的。夹在 [start, text.length] 内，越界就退回原区间。
      const liveEnd = inputRef.current?.selectionStart
      const end = liveEnd != null && liveEnd >= range.start ? liveEnd : range.end
      const next = applyMention(
        text,
        { ...range, end, query: text.slice(range.start + 1, end) },
        item,
      )
      setText(next.text)
      setRange(null)
      addRef(
        item.kind === 'dataset'
          ? { kind: 'dataset', id: item.id, name: item.name, versionId: item.versionId ?? null }
          : { kind: 'page', id: item.id, name: item.name, projectId: item.projectId ?? null },
      )
      // 等 React 把新文字写进 textarea 再落光标。
      requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.setSelectionRange(next.caret, next.caret)
      })
    },
    [range, text, setText, addRef, inputRef],
  )

  /**
   * 菜单开着时接管这几个键。返回 `true` = 已处理，调用方不要再走"发送"。
   * IME 组合中的回车不算选（与输入卡的发送判定同一条）。
   */
  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!open) return false
      if (e.nativeEvent.isComposing || e.keyCode === 229) return false

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const step = e.key === 'ArrowDown' ? 1 : -1
        setActive((i) => (i + step + matches.length) % matches.length)
        return true
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        pick(matches[Math.min(active, matches.length - 1)])
        return true
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setRange(null)
        return true
      }
      return false
    },
    [open, matches, active, pick],
  )

  return { open, matches, active, setActive, sync, pick, close, onKeyDown, range }
}
