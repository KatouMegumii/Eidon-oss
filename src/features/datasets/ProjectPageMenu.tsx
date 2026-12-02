import { Menu } from '../../components/controls/Menu'

/**
 * 项目概览的「新建页面」菜单（2026-10-22，判据 7）。
 *
 * 锚点是**点开它的那个按钮**：顶栏按钮和页面里的空态按钮都要能开它，菜单贴住各自的按钮
 * （之前绝对定位在顶栏按钮里，点空态的按钮菜单会飞到顶栏去）。点外面 / Esc 关在 `Menu` 里。
 *
 * 「创建空白页面」已实现；模板 / AI 两种创建方式如实灰着（后续步骤开放）。
 */
export function ProjectPageMenu({
  anchor,
  creating,
  onCreateBlank,
  onClose,
}: {
  anchor: HTMLElement | null
  creating: boolean
  onCreateBlank: () => void
  onClose: () => void
}) {
  return (
    <Menu
      anchor={anchor}
      open={anchor !== null}
      onClose={onClose}
      className="topbar-menu"
      ariaLabel="新建页面"
    >
      <button
        className="topbar-menu__item"
        role="menuitem"
        onClick={onCreateBlank}
        disabled={creating}
      >
        <span>创建空白页面</span>
      </button>
      <button className="topbar-menu__item" role="menuitem" disabled>
        <span>使用模板</span>
        <span className="topbar-menu__hint">后续步骤开放</span>
      </button>
      <button className="topbar-menu__item" role="menuitem" disabled>
        <span>AI 模式</span>
        <span className="topbar-menu__hint">后续步骤开放</span>
      </button>
    </Menu>
  )
}
