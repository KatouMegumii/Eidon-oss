import { useCallback, useEffect, useRef, useState } from 'react'
import { Input } from '../../components/controls/Input'
import { DbIcon } from './dbIcons'

/**
 * 「图层」页签那一行头（用户 2026-11-09："把左边这个头（项目 xxx）也 sync 到右边"）。
 *
 * 与左侧栏 `.ws-sidebar__project-header` **同一套**：
 * - 左边一行字（这里是「N 个图层」），右边三枚 24 的图标钮（搜索 / 全部收起 / 全部展开）；
 * - 搜索框**叠在同一格里**（`position: absolute`），点了整行原地换成输入框 ——
 *   `opacity` + `scaleX(.9)` 从右缘起，时长与侧栏那一条同为 `--t-fast` / `--t-normal`；
 * - 点外面 / Esc / × 收回，查询一并清掉。
 *
 * 单独成文件：`DashLeftPanel` 已经贴着 `structure.test.ts` 的 400 行上限，这块又是
 * 一整块自成体系的头（状态 + 动画 + 三个入口），独立出来两边都更好读。
 */
export function LayerHead({
  count,
  query,
  onQuery,
  canExpand,
  canCollapse,
  onExpandAll,
  onCollapseAll,
}: {
  /** 图层数（「N 个图层」那一行字）。 */
  count: number
  /** 受控查询词：过滤那棵树（组合命中时它的成员一并留着，由 `layerRows` 管）。 */
  query: string
  onQuery: (next: string) => void
  canExpand: boolean
  canCollapse: boolean
  onExpandAll: () => void
  onCollapseAll: () => void
}) {
  const [searchOpen, setSearchOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (searchOpen) searchRef.current?.focus()
  }, [searchOpen])
  const closeSearch = useCallback(() => {
    setSearchOpen(false)
    onQuery('')
  }, [onQuery])
  useEffect(() => {
    if (!searchOpen) return
    // 用 `pointerdown` 而不是 `click`：拖拽 / 选词起手也算"离开"（与侧栏那条同一个理由）。
    const onPointerDown = (e: PointerEvent) => {
      const el = headRef.current
      if (el && !el.contains(e.target as Node)) closeSearch()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [searchOpen, closeSearch])

  return (
    <div className="layer-head" data-searching={searchOpen ? 'true' : undefined} ref={headRef}>
      <div className="layer-head__headline">
        <span className="layer-head__title">{count} 个图层</span>
        <span className="layer-head__actions">
          {/* 三枚**常在**（用户 2026-11-09）；盒子与侧栏那三枚同一个类 `.ws-ctrl-btn`（24 / 14 图标）。 */}
          <button
            type="button"
            className="ws-ctrl-btn"
            data-tooltip="搜索"
            aria-label="搜索"
            onClick={() => setSearchOpen(true)}
          >
            <DbIcon name="search" size={14} />
          </button>
          <button
            type="button"
            className="ws-ctrl-btn"
            data-tooltip="全部收起"
            aria-label="全部收起"
            /* 没得收的那一枚灰掉，不做成"看着能点" */
            disabled={!canCollapse}
            onClick={onCollapseAll}
          >
            <DbIcon name="list-chevrons-down-up" size={14} />
          </button>
          <button
            type="button"
            className="ws-ctrl-btn"
            data-tooltip="全部展开"
            aria-label="全部展开"
            disabled={!canExpand}
            onClick={onExpandAll}
          >
            <DbIcon name="list-chevrons-up-down" size={14} />
          </button>
        </span>
      </div>
      <div className="layer-head__search">
        <DbIcon name="search" size={13} className="layer-head__search-icon" />
        <Input
          ref={searchRef}
          type="search"
          className="layer-head__input"
          aria-label="搜索图层"
          placeholder="搜索图层"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') closeSearch()
          }}
        />
        <button
          type="button"
          className="layer-head__clear"
          aria-label="关闭搜索"
          title="关闭搜索"
          onClick={closeSearch}
        >
          <DbIcon name="close" size={13} />
        </button>
      </div>
    </div>
  )
}
