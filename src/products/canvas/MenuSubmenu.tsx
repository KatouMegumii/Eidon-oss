import type { CSSProperties, ReactNode } from 'react'
import { useSubmenuPlacement } from './useSubmenuPlacement'

/**
 * 二级菜单（side menu）的**框**：绝对定位到父行右缘外、翻边 / 上移由 `useSubmenuPlacement` 决定，
 * 外观是 `.dash .dropdown.context-submenu`（与主菜单同一个面板口径）。
 *
 * 三个落点共用这一份：右键菜单的子菜单、「工具栏 → 新增组件」两个分组、状态栏「网格步长」的档位菜单。
 * 只出框、不管行为（悬停展开、点选中、键盘）—— 那些各由宿主按自己的数据模型决定，
 * 但**框与落位只有一份**（2026-11-10）。
 */
export function MenuSubmenu({
  label,
  onKeyDown,
  style,
  children,
}: {
  /** 无障碍名（`aria-label`）：这一层菜单是"什么" */
  label: string
  onKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>) => void
  style?: CSSProperties
  children: ReactNode
}) {
  const { ref, flipLeft, shiftY } = useSubmenuPlacement()
  return (
    <div
      ref={ref}
      className={`dropdown context-submenu${flipLeft ? ' context-submenu--left' : ''}`}
      role="menu"
      aria-label={label}
      style={{ ...style, ...(shiftY ? { marginTop: shiftY } : null) }}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  )
}
