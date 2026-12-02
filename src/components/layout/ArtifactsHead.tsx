import { useCallback, useEffect, useRef, useState } from 'react'
import { Ellipsis, Search, StickyNotePlus, X } from 'lucide-react'
import { Input } from '../controls/Input'

/**
 * 「产物」页签那一行头（用户 2026-11-09："产物这里，也跟图层一样"）。
 *
 * 与图层面板那一行**同一套**（`products/canvas/LayerHead.tsx` —— 两份各自活在自己的作用域里：
 * 那一份在 `.dash` 下、这一份在 shell 的 `layout.css`，所以样式不复用、**度量必须一致**）：
 * - 左边一行字「N 个页面」，右边三枚 24 的图标钮：搜索 / 新建页面 / 更多；
 * - 搜索框**叠在同一格里**，点了原地展开（`opacity` + `scaleX` 从右缘起，同两档时长）；
 * - 点外面 / Esc / × 收回，查询一并清掉。
 *
 * 「更多」**先只做视觉**（用户 2026-11-09）：`disabled`，不假装能点 —— 挂上菜单再说。
 * 三枚按钮的盒子走共享的 `.ws-ctrl-btn`（左右两栏的图标钮都是它）。
 */
export function ArtifactsHead({
  count,
  query,
  onQuery,
  onNewPage,
  creating = false,
}: {
  /** 页面数（「N 个页面」那一行字）。 */
  count: number
  /** 受控查询词：过滤下面那份列表。 */
  query: string
  onQuery: (next: string) => void
  /** 新建空白页面（建完直接进它的编辑器）。 */
  onNewPage: () => void
  /** 建页面的请求在飞：那枚按钮先别接第二下。 */
  creating?: boolean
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
    // 用 `pointerdown` 而不是 `click`：拖拽 / 选词起手也算"离开"（与侧栏、图层头同一个理由）。
    const onPointerDown = (e: PointerEvent) => {
      const el = headRef.current
      if (el && !el.contains(e.target as Node)) closeSearch()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [searchOpen, closeSearch])

  return (
    <div
      className="ws-artifacts__head-row"
      data-searching={searchOpen ? 'true' : undefined}
      ref={headRef}
    >
      <div className="ws-artifacts__headline">
        <span className="ws-artifacts__count">{count} 个页面</span>
        <span className="ws-artifacts__actions">
          <button
            type="button"
            className="ws-ctrl-btn"
            data-tooltip="搜索"
            aria-label="搜索"
            onClick={() => setSearchOpen(true)}
          >
            <Search size={14} />
          </button>
          {/* 新建页面：用户点名 `sticky-note-plus`（2026-11-09）。 */}
          <button
            type="button"
            className="ws-ctrl-btn"
            data-tooltip="新建页面"
            aria-label="新建页面"
            disabled={creating}
            onClick={onNewPage}
          >
            <StickyNotePlus size={14} />
          </button>
          {/* 「更多」先只做视觉：`disabled`，等菜单接上再打开。 */}
          <button
            type="button"
            className="ws-ctrl-btn"
            data-tooltip="更多"
            aria-label="更多"
            disabled
          >
            <Ellipsis size={14} />
          </button>
        </span>
      </div>
      <div className="ws-artifacts__search">
        <Search size={13} className="ws-artifacts__search-icon" aria-hidden="true" />
        <Input
          ref={searchRef}
          type="search"
          className="ws-artifacts__search-input"
          aria-label="搜索页面"
          placeholder="搜索页面"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') closeSearch()
          }}
        />
        <button
          type="button"
          className="ws-artifacts__search-clear"
          aria-label="关闭搜索"
          title="关闭搜索"
          onClick={closeSearch}
        >
          <X size={13} />
        </button>
      </div>
    </div>
  )
}
