/**
 * 输入卡的「模型 / 推理等级」选择器（用户 2026-10-19 点名，交互照 DSH）。
 *
 * DSH 是**两段式**（`dsh-client-ui-model-selection` 的 ModelSelect）：
 *   - 打开是根菜单：两行「模型 / 推理等级」，行右是当前值 + ›；
 *   - 点哪一行，**整个浮层换成那一项的列表**（两行消失），不是把列表插在两行之间；
 *   - Esc / Shift+Tab 先从列表退回根菜单，再按才关；鼠标点外面直接关；
 *   - 目录超过 4 个模型时列表顶部给搜索框（不连续子序列匹配、可清除）；
 *   - 选完**立即关闭**并把焦点还给触发器。
 *
 * 与 DSH 的两处有意不同（都是本仓既有的决定）：
 *   ① 选中态整行用强调色（用户 2026-10-21："勾选的样式跟 eidon 的 token 对齐"）；
 *   ② 目录里没有 provider，所以列表是平铺的，没有分组吸顶标题。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Astroid, ChevronRight, ChevronUp } from 'lucide-react'
import { shortModelName } from '../../lib/modelDisplay'
import { MENU_SEARCH_THRESHOLD, matchNameRank } from '../../lib/menuSearch'
import { THINKING_LEVELS, type ThinkingLevelValue } from '../../store/agentStore'
import { MenuRows } from '../../components/controls/MenuRows'
import { Menu } from '../../components/controls/Menu'

const THINKING_LABEL: Record<ThinkingLevelValue, string> = {
  off: '关',
  low: '低',
  medium: '中',
  high: '高',
  max: '最高',
}

type Pane = 'root' | 'model' | 'thinking'

export type ModelOption = { id: string; name: string }

export interface ModelPickerProps {
  models: ModelOption[]
  model: string
  level: ThinkingLevelValue
  loading: boolean
  onModel: (id: string) => void
  onLevel: (level: ThinkingLevelValue) => void
  /** 窄对话里只留一枚 `Astroid`（名字 / 档位进 tooltip 与无障碍名）；菜单不变。 */
  compact?: boolean
}

export function ModelPicker(props: ModelPickerProps) {
  const { models, model, level, loading, onModel, onLevel, compact = false } = props
  const [open, setOpen] = useState(false)
  const [pane, setPane] = useState<Pane>('root')
  const [query, setQuery] = useState('')
  /** 搜索时的**高亮**下标（焦点留在搜索框里，照 DSH 的 highlightedIndex）。 */
  const [active, setActive] = useState(0)

  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const modelCellRef = useRef<HTMLButtonElement>(null)
  const thinkingCellRef = useRef<HTMLButtonElement>(null)

  const showSearch = models.length > MENU_SEARCH_THRESHOLD
  const filtered = useMemo(() => {
    if (pane !== 'model') return []
    return models
      .map((m) => ({ model: m, rank: matchNameRank(m.name || m.id, query) }))
      .filter((row): row is { model: ModelOption; rank: number } => row.rank !== null)
      .sort((a, b) => a.rank - b.rank)
      .map((row) => row.model)
  }, [models, pane, query])

  const activeIndex = filtered.length === 0 ? -1 : Math.min(active, filtered.length - 1)

  const current = models.find((m) => m.id === model)
  const fullName = current ? current.name || current.id : ''
  // 触发器上只放能读的名字；全名留在 title 里（hover 才看）
  const modelLabel = current
    ? shortModelName(current.name || current.id)
    : loading
      ? '加载模型…'
      : '无可用模型'
  const levelLabel = THINKING_LABEL[level]

  const focusTrigger = () => queueMicrotask(() => triggerRef.current?.focus())

  const close = (restoreFocus = false) => {
    setOpen(false)
    setPane('root')
    setQuery('')
    if (restoreFocus) focusTrigger()
  }

  /** 当前面板里可聚焦的行（搜索框另算）：靠 DOM 查，省一堆 ref。 */
  const rowEls = () =>
    Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[data-row]') ?? [])

  const moveRowFocus = (delta: number) => {
    const rows = rowEls()
    if (rows.length === 0) return
    const at = rows.indexOf(document.activeElement as HTMLButtonElement)
    const next =
      at === -1 ? (delta > 0 ? 0 : rows.length - 1) : (at + delta + rows.length) % rows.length
    rows[next]?.focus()
  }

  const drill = (next: Exclude<Pane, 'root'>) => {
    setQuery('')
    setActive(
      next === 'model'
        ? Math.max(
            0,
            models.findIndex((m) => m.id === model),
          )
        : Math.max(0, THINKING_LEVELS.indexOf(level)),
    )
    setPane(next)
    // 焦点照 DSH：有搜索框就进搜索框，否则落在当前选中项（没有就第一行）。
    queueMicrotask(() => {
      if (next === 'model' && showSearch) {
        searchRef.current?.focus()
        return
      }
      const checked = menuRef.current?.querySelector<HTMLButtonElement>(
        '[role="menuitemradio"][aria-checked="true"]',
      )
      const target = checked ?? rowEls()[0]
      target?.focus()
    })
  }

  /** 从列表退回根菜单，焦点落回打开它的那一行（照 DSH 的 back）。 */
  const back = (from: Pane) => {
    setPane('root')
    setQuery('')
    queueMicrotask(() => (from === 'thinking' ? thinkingCellRef : modelCellRef).current?.focus())
  }

  const chooseModel = (id: string) => {
    onModel(id)
    close(true)
  }

  const chooseLevel = (next: ThinkingLevelValue) => {
    onLevel(next)
    close(true)
  }

  // Esc 先退一层再关（照 DSH：列表 → 根菜单 → 关）；点外面直接关、焦点不动（在 `Menu` 里）。
  const onEscape = () => {
    if (pane === 'root') close(true)
    else back(pane)
    return true
  }

  // 搜索时把高亮项滚进视野（jsdom 没有 scrollIntoView，所以要可选调用）。
  useEffect(() => {
    if (!open || pane !== 'model' || activeIndex < 0) return
    const el = document.getElementById(`agent-model-options-opt-${activeIndex}`)
    el?.scrollIntoView?.({ block: 'nearest' })
  }, [open, pane, activeIndex, filtered.length])

  /** 菜单里的键盘：↑/↓、Enter/Tab、Tab 反向退层（照 DSH 的 onRootKeyDown）。 */
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    const atSearch = e.target === searchRef.current
    const listing = pane === 'model' && showSearch

    if (e.key === 'Tab') {
      if (e.shiftKey) {
        e.preventDefault()
        if (pane === 'root') close(true)
        else back(pane)
        return
      }
      // 搜索框里 Tab = 选中高亮项
      if (listing && atSearch) {
        if (filtered.length > 0) {
          e.preventDefault()
          chooseModel(filtered[activeIndex].id)
        }
        return
      }
      // 行上 Tab = 选中这一行
      if (e.target instanceof HTMLElement && e.target.hasAttribute('data-row')) {
        e.preventDefault()
        ;(e.target as HTMLButtonElement).click()
        return
      }
      // 触发器上 Tab = 进菜单
      if (e.target === triggerRef.current) {
        e.preventDefault()
        if (listing) {
          setActive(activeIndex < 0 ? 0 : activeIndex)
          searchRef.current?.focus()
        } else {
          moveRowFocus(1)
        }
      }
      return
    }

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const delta = e.key === 'ArrowDown' ? 1 : -1
      if (listing) {
        if (filtered.length === 0) return
        e.preventDefault()
        setActive(
          (i) => (Math.min(i, filtered.length - 1) + delta + filtered.length) % filtered.length,
        )
        searchRef.current?.focus()
        return
      }
      e.preventDefault()
      moveRowFocus(delta)
      return
    }

    if (e.key === 'Enter' && listing && atSearch && filtered.length > 0) {
      e.preventDefault()
      chooseModel(filtered[activeIndex].id)
    }
  }

  // 焦点跑出菜单/触发器就收（照 DSH 的 onBlur）；菜单内部换焦点不算。
  // 菜单 portal 在外面，所以按键 / 失焦挂在触发器与面板**各自**身上，不挂外层 div
  // （面板里的事件对 portal 外面的祖先会派发两次，见 `AnchoredLayer` 的 `onKeyDown`）
  const onBlur = (e: React.FocusEvent) => {
    const to = e.relatedTarget
    if (to === null) return
    if (to instanceof Node && (rootRef.current?.contains(to) || menuRef.current?.contains(to))) {
      return
    }
    close()
  }

  return (
    <div className="agent__picker agent__model-picker" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`agent__picker-trigger${compact ? ' agent__picker-trigger--icon' : ''}`}
        title={compact ? undefined : fullName || undefined}
        aria-label={compact ? `模型：${modelLabel}，推理等级：${levelLabel}` : undefined}
        data-tooltip={compact ? `${modelLabel} · ${levelLabel}` : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        onClick={() => {
          if (open) {
            close()
            return
          }
          setPane('root')
          setQuery('')
          setActive(0)
          setOpen(true)
          triggerRef.current?.focus()
        }}
      >
        {/* 常态：模型 + 推理等级都在触发器上（少写文字）；窄对话只留一枚符号。 */}
        {compact ? (
          <Astroid size={16} aria-hidden="true" />
        ) : (
          <>
            <span className="agent__picker-model">{modelLabel}</span>
            <span className="agent__picker-level">{levelLabel}</span>
            <ChevronUp size={13} className="agent__picker-caret" aria-hidden="true" />
          </>
        )}
      </button>

      {/* 触发器在输入卡右半边：菜单右缘对齐、往上开 */}
      <Menu
        anchor={rootRef}
        open={open}
        onClose={() => close()}
        onEscape={onEscape}
        className="agent__picker-menu agent__model-menu"
        side="above"
        align="end"
        sideOffset={8}
        role={pane === 'model' ? 'group' : 'menu'}
        ariaLabel="模型与推理等级"
        popupRef={menuRef}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
      >
        {pane === 'root' && (
          <>
            <button
              ref={modelCellRef}
              type="button"
              role="menuitem"
              data-row
              className="agent__picker-row"
              onClick={() => drill('model')}
            >
              <span className="agent__picker-row-label">模型</span>
              <span className="agent__picker-row-value">{modelLabel}</span>
              <ChevronRight size={12} className="agent__picker-chev" aria-hidden="true" />
            </button>
            <button
              ref={thinkingCellRef}
              type="button"
              role="menuitem"
              data-row
              className="agent__picker-row"
              onClick={() => drill('thinking')}
            >
              <span className="agent__picker-row-label">推理等级</span>
              <span className="agent__picker-row-value">{levelLabel}</span>
              <ChevronRight size={12} className="agent__picker-chev" aria-hidden="true" />
            </button>
          </>
        )}

        {pane === 'model' && (
          <>
            {showSearch && (
              <div className="agent__picker-search">
                <input
                  ref={searchRef}
                  type="text"
                  role="searchbox"
                  aria-label="搜索模型"
                  placeholder="搜索模型…"
                  aria-controls="agent-model-options"
                  aria-activedescendant={
                    activeIndex >= 0 ? `agent-model-options-opt-${activeIndex}` : undefined
                  }
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setActive(0)
                  }}
                />
                {query !== '' && (
                  <button
                    type="button"
                    className="agent__picker-search-clear"
                    aria-label="清除搜索"
                    onClick={() => {
                      setQuery('')
                      setActive(0)
                      searchRef.current?.focus()
                    }}
                  >
                    ✕
                  </button>
                )}
              </div>
            )}
            <MenuRows
              id="agent-model-options"
              role="menu"
              ariaLabel="模型"
              className="sel__list--menu"
              options={filtered.map((m) => ({
                value: m.id,
                label: shortModelName(m.name || m.id),
                title: m.name || m.id,
              }))}
              value={model}
              activeIndex={activeIndex}
              itemRole="menuitemradio"
              showCheck
              tabIndex={showSearch ? -1 : 0}
              empty={
                models.length === 0 ? (loading ? '加载模型…' : '没有可用模型') : '没有匹配的模型。'
              }
              onHighlight={(index) => {
                if (showSearch && index !== activeIndex) setActive(index)
              }}
              onPick={(option) => chooseModel(option.value)}
            />
          </>
        )}

        {pane === 'thinking' && (
          <MenuRows
            role="menu"
            ariaLabel="推理等级"
            className="sel__list--menu"
            options={THINKING_LEVELS.map((lv) => ({
              value: lv,
              label: THINKING_LABEL[lv],
            }))}
            value={level}
            itemRole="menuitemradio"
            showCheck
            onPick={(option) => chooseLevel(option.value as ThinkingLevelValue)}
          />
        )}
      </Menu>
    </div>
  )
}
