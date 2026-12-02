import { useEffect, useState } from 'react'
import { Check, Pencil, X } from 'lucide-react'

/**
 * 顶栏 context 里那枚**可点击改名的当前名**（One Context, One Title 的那一半）。
 *
 * 原来是 `DatasetDetailPage` 里的私有组件；页面编辑器要的是同一件东西
 * （点名字就地改 → 确认），所以提到共享控件里，两处都用它，不再各写一份。
 * 样式复用既有的 `.ws-context-name*`，没有新增任何规则。
 *
 * 行为边界：这一层只负责"输入"——按 enter / 点勾调 `onSubmitRename(value)`，
 * **落库与二次确认由宿主负责**（名字是不是合法、要不要再问一次，都是宿主的事）。
 */
export function ContextNameChip({
  name,
  renaming,
  ariaLabel,
  onStartRename,
  onCancelRename,
  onSubmitRename,
  className,
}: {
  name: string
  renaming: boolean
  /** 输入框的无障碍名，例如「页面名称」。 */
  ariaLabel: string
  /** 追加类名（例如四栏屏的栏头标题 `.ws-split-head__title`）。 */
  className?: string
  onStartRename: () => void
  onCancelRename: () => void
  onSubmitRename: (name: string) => void
}) {
  const [value, setValue] = useState(name)
  useEffect(() => {
    if (renaming) setValue(name)
  }, [renaming, name])

  if (!renaming) {
    return (
      <button
        className={`ws-context-name${className ? ` ${className}` : ''}`}
        title="点击重命名"
        onClick={onStartRename}
      >
        {/* 名字包一层：窄栏（四栏里那条 320 的对话栏）要把长标题省略掉，
            而 `text-overflow` 只认块级里的文字 —— 直接放在 flex 容器上不生效。 */}
        <span className="ws-context-name__text">{name}</span>
        <Pencil size={12} className="ws-context-name__icon" />
      </button>
    )
  }

  return (
    <span className="ws-context-name-edit">
      <input
        className="ws-context-name-edit__input"
        value={value}
        autoFocus
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onSubmitRename(value)
          else if (e.key === 'Escape') onCancelRename()
        }}
        aria-label={ariaLabel}
      />
      <button
        className="topbar-icon-btn"
        data-tooltip="保存"
        aria-label="保存"
        onClick={() => onSubmitRename(value)}
      >
        <Check size={14} />
      </button>
      {/* 取消走**危险档**（`--danger` 那套：红字 + hover 红底红字）——
          用户 2026-11-09："这个取消也改成红色的那个设计语言"。 */}
      <button
        className="topbar-icon-btn topbar-icon-btn--danger"
        data-tooltip="取消"
        aria-label="取消"
        onClick={onCancelRename}
      >
        <X size={14} />
      </button>
    </span>
  )
}
