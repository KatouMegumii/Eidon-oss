/**
 * `@` 提及的浮层（2026-11-13）。
 *
 * 只画列表；开合 / 查询 / 键盘都在 `useMentions`。锚点是 textarea 本身（往上开），
 * 焦点**不抢** —— 用户继续打字，方向键与回车由 `useMentions.onKeyDown` 接管。
 *
 * 行上给"名字 + 类型"：两个数据集同名是可能的，只写名字等于让用户猜（本仓"少写文字"
 * 不等于"少给事实"）。
 */
import { Database, FileText } from 'lucide-react'
import type { RefObject } from 'react'
import { Menu } from '../../components/controls/Menu'
import type { MentionCandidate } from './mentions'

const KIND_LABEL: Record<MentionCandidate['kind'], string> = {
  dataset: '数据集',
  page: '页面',
}

export function MentionPicker({
  anchor,
  open,
  items,
  active,
  onPick,
  onHover,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  open: boolean
  items: readonly MentionCandidate[]
  active: number
  onPick: (item: MentionCandidate) => void
  onHover: (index: number) => void
  onClose: () => void
}) {
  return (
    <Menu
      anchor={anchor}
      open={open}
      onClose={onClose}
      side="above"
      sideOffset={6}
      className="agent__picker-menu agent__picker-menu--mentions"
      role="listbox"
      ariaLabel="引用数据集或页面"
    >
      {items.map((item, index) => {
        const Icon = item.kind === 'dataset' ? Database : FileText
        return (
          <button
            key={`${item.kind}:${item.id}`}
            type="button"
            role="option"
            aria-selected={index === active}
            className={`agent__picker-row agent__mention-row${
              index === active ? ' is-active' : ''
            }`}
            // 按下时别把焦点从 textarea 拿走（拿走 = 光标位置丢了）。
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => onHover(index)}
            onClick={() => onPick(item)}
          >
            <Icon size={14} className="agent__mention-row__icon" aria-hidden="true" />
            <span className="agent__mention-row__name">{item.name}</span>
            <span className="agent__mention-row__kind">{KIND_LABEL[item.kind]}</span>
          </button>
        )
      })}
    </Menu>
  )
}
