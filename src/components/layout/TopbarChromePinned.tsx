import { ArrowLeft, ArrowRight, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { COMMANDS, runCommand } from '../../lib/commands'

/**
 * macOS 上钉在窗口左上角的原生窗口控件那一排（侧栏开合 / 后退 / 前进）。
 *
 * 为什么单独一个文件：它是 `position:absolute` 挂在 `.ws` 上的**固定屏坐标**一排，
 * 跟顶栏的流内布局没有关系；留在 `WorkspaceShell` 里只会把那口"巨函数"继续撑大
 * （`functionSize.test.ts` 对它有 696 行的 cap，只许变小）。抽出来也顺手把
 * "这排按钮只发出三条命令"这件事写明白了。
 */
export function TopbarChromePinned({
  collapsed,
  canBack,
  canForward,
  onDrag,
}: {
  collapsed: boolean
  canBack: boolean
  canForward: boolean
  /** 这一排也是窗口拖动带（macOS 的标题栏被让出来了）。 */
  onDrag: (e: React.MouseEvent) => void
}) {
  return (
    <div className="ws-topbar__chrome ws-topbar__chrome--pinned" onMouseDown={onDrag}>
      <button
        className="topbar-icon-btn"
        data-tooltip={collapsed ? '展开侧边栏' : '收起侧边栏'}
        aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
        onClick={() => runCommand(COMMANDS.toggleSidebar)}
      >
        {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
      </button>
      <button
        className="topbar-icon-btn"
        data-tooltip="后退"
        aria-label="后退"
        disabled={!canBack}
        onClick={() => runCommand(COMMANDS.back)}
      >
        <ArrowLeft size={15} />
      </button>
      <button
        className="topbar-icon-btn"
        data-tooltip="前进"
        aria-label="前进"
        disabled={!canForward}
        onClick={() => runCommand(COMMANDS.forward)}
      >
        <ArrowRight size={15} />
      </button>
    </div>
  )
}
