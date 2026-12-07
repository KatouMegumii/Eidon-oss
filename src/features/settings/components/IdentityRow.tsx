import '../identityRow.css'
import { useId, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, MoreHorizontal } from 'lucide-react'
import { Button } from '../../../components/controls/Button'
import { IconButton } from '../../../components/controls/IconButton'
import { Menu } from '../../../components/controls/Menu'
import { MenuRows, type MenuOption } from '../../../components/controls/MenuRows'
import type { IdentityRowView, RowAction } from '../../../lib/connectorRegistry'

/**
 * 设置 → 账户 / 模型 / 数据 共用的**身份行**（S1，`docs/ENGINEERING.md` §7）。
 *
 * 一行：图标 · 名字 · 一行说明 · 右侧值 · 状态（点 + 短词）· 一个主要动作 · `⋯`（其余动作）。
 * 有 `detail` 的行可以原地展开：点行或 `⌄`，键盘上 Enter / 空格（行本身是个按钮，`aria-expanded`）。
 * 一次只展开一行由列表管（`./useSingleExpand`）。
 *
 * 动作常驻、不靠悬停才出现：应用的 WebView 对只靠 CSS 藏起来的层会留旧像素（§4.5）。
 */
export function IdentityRow({
  view,
  expanded = false,
  onToggle,
  editor,
  rowKey,
}: {
  view: IdentityRowView
  expanded?: boolean
  onToggle?: () => void
  /** 行内编辑（例如改名）时，替换名字与说明那一格 */
  editor?: ReactNode
  /** 列表里的稳定键：「定位到这一行」（`locateRow`）按它找 */
  rowKey?: string
}) {
  const id = useId()
  const detailId = `${id}-detail`
  const nameId = `${id}-name`
  const descId = `${id}-desc`
  const expandable = view.detail != null && onToggle != null && editor == null

  const body = (
    <>
      <span className="id-row__icon" aria-hidden="true">
        {view.icon}
      </span>
      <span className="id-row__text">
        <span className="id-row__name" id={nameId}>
          {view.name}
        </span>
        {view.description && (
          <span className="id-row__desc" id={`${descId}-text`} title={view.description}>
            {view.description}
          </span>
        )}
      </span>
      {view.aside != null && (
        <span className="id-row__aside" id={`${descId}-aside`}>
          {view.aside}
        </span>
      )}
      {view.status && (
        <span
          className={`id-row__status id-row__status--${view.status.tone}`}
          id={`${descId}-status`}
        >
          <span className="id-row__dot" aria-hidden="true" />
          {view.status.label}
        </span>
      )}
    </>
  )

  return (
    <li className={`id-row${expanded ? ' id-row--open' : ''}`} data-row-key={rowKey}>
      <div className="id-row__head">
        {editor != null ? (
          <div className="id-row__main">
            <span className="id-row__icon" aria-hidden="true">
              {view.icon}
            </span>
            <span className="id-row__text">{editor}</span>
          </div>
        ) : expandable ? (
          <button
            type="button"
            className="id-row__main id-row__main--toggle"
            aria-expanded={expanded}
            aria-controls={detailId}
            // 按钮的名字就是行名；说明、右侧值、状态作描述读出
            aria-labelledby={nameId}
            aria-describedby={
              [
                view.description && `${descId}-text`,
                view.aside != null && `${descId}-aside`,
                view.status && `${descId}-status`,
              ]
                .filter(Boolean)
                .join(' ') || undefined
            }
            onClick={onToggle}
          >
            {body}
          </button>
        ) : (
          <div className="id-row__main">{body}</div>
        )}
        <RowActions name={view.name} primary={view.primary} actions={view.actions ?? []} />
        {/* 展开箭头单独一列、固定在最右：同一个列表里能展开的行，箭头都在同一个位置。
            不能展开的行留一格空位，列才对得齐。键盘走左边那个按钮，这里只接鼠标。 */}
        <span
          className="id-row__chev-slot"
          aria-hidden="true"
          onClick={expandable ? onToggle : undefined}
        >
          {expandable && (
            <ChevronDown
              size={14}
              className={`id-row__chev${expanded ? ' id-row__chev--open' : ''}`}
            />
          )}
        </span>
      </div>
      {expandable && expanded && (
        <div className="id-row__detail" id={detailId} role="region" aria-label={view.name}>
          {view.detail}
        </div>
      )}
    </li>
  )
}

function RowActions({
  name,
  primary,
  actions,
}: {
  name: string
  primary?: RowAction
  actions: RowAction[]
}) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  if (!primary && actions.length === 0) return null
  const options: MenuOption[] = actions.map((a) => ({
    value: a.id,
    label: a.label,
    icon: a.icon,
    disabled: a.disabled,
  }))
  const dangerIds = new Set(actions.filter((a) => a.danger).map((a) => a.id))

  return (
    <div className="id-row__actions">
      {primary && (
        <Button
          variant={primary.danger ? 'danger' : 'outline'}
          disabled={primary.disabled}
          onClick={primary.onSelect}
        >
          {primary.label}
        </Button>
      )}
      {actions.length > 0 && (
        <>
          <IconButton
            ref={anchor}
            className="id-row__more"
            label={`${name} 的更多操作`}
            hideTitle
            data-tooltip="更多"
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <MoreHorizontal size={16} aria-hidden="true" />
          </IconButton>
          <Menu
            anchor={anchor}
            open={open}
            onClose={() => setOpen(false)}
            className="id-row__menu"
            align="end"
            role="menu"
            ariaLabel={`${name} 的更多操作`}
          >
            <MenuRows
              itemRole="menuitem"
              className="sel__list--menu"
              options={options}
              rowClassName={(o) => (dangerIds.has(o.value) ? 'id-row__menu-danger' : undefined)}
              onPick={(o) => {
                setOpen(false)
                actions.find((a) => a.id === o.value)?.onSelect()
              }}
            />
          </Menu>
        </>
      )}
    </div>
  )
}

/** 身份行的列表外壳（一张卡）。 */
export function IdentityList({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul className="id-list" aria-label={label}>
      {children}
    </ul>
  )
}

/** 详情里的一行：左边一个小标签、右边内容。 */
export function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="id-detail__row">
      <span className="id-detail__label">{label}</span>
      <div className="id-detail__value">{children}</div>
    </div>
  )
}
