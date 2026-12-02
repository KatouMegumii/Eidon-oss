import { MessageSquare, PanelRightClose, PanelRightOpen } from 'lucide-react'
import type { MouseEventHandler } from 'react'
import { SessionNameChip, TrajectoryToggleButton, TurnMenuButton } from '../products/agent'
import type { ShellChrome } from '../components/layout/shellChrome'

/** 「显示产物栏」那一枚（四栏里产物栏收起之后，它得有个入口，否则再也打不开）。 */
export function ShowArtifactsButton({ onToggle }: { onToggle: () => void }) {
  return (
    <button
      type="button"
      className="topbar-icon-btn"
      data-tooltip="显示产物栏"
      aria-label="显示产物栏"
      onClick={onToggle}
    >
      <PanelRightOpen size={15} />
    </button>
  )
}

/**
 * 四栏那一屏**对话栏的栏头**（`app/ChatCanvasSplit`）。
 *
 * 用户 2026-11-16："图二我标的那俩还是向内收了"——标题与右侧那枚轨迹按钮。
 * 根因：`expanded` 在动画**起点**就翻，标题立刻按窄栏重排（长标题一下截成省略号）、
 * 轨迹键当场消失，然后整个栏头再跟着栏宽挤一遍。判据与侧栏 `.ws-sidebar__stage` 相同：
 * **容器在动，栏头内容不重排**。
 *
 * 所以动画这一程：`full` 是"对话铺满"那一档的整宽（px），栏头按它排版、超出栏宽的部分
 * 由 `.ws-chat-split__chat` 的 `overflow:hidden` 逐帧裁掉；`expanded` 这时也是**冻结值**
 * （整屏那一套），标题与右缘那枚整趟不动，走完才换回窄栏那套。`full = null` = 静止态，
 * 按栏宽正常排版。
 */
export function ChatSplitHeader({
  sessionId,
  title,
  full,
  expanded,
  panel,
  onTogglePanel,
  chrome,
  onDrag,
  onExpand,
}: {
  sessionId: string | undefined
  title: string
  /** 冻结那一程的整宽（px）；`null` = 静止态、按栏宽排版。 */
  full: number | null
  /** 冻结那一程用哪个形态（true = 整屏：轨迹 / 显示产物栏；false = 窄栏：导航 / 展开）。 */
  expanded: boolean
  panel: 'none' | 'trajectory'
  onTogglePanel: () => void
  chrome: ShellChrome | null
  onDrag: MouseEventHandler<HTMLElement>
  onExpand: () => void
}) {
  /** 冻结 = 按整宽排版：内容不重排，只被裁。 */
  const frozen = full !== null
  return (
    <header
      className="ws-topbar ws-split-head"
      onMouseDown={onDrag}
      style={{
        /* `.ws-topbar` 自己已经有 `--sp-3` 基础内边距；外壳给的是**附加**值
           （全宽页面 0，侧栏收起让红绿灯时 >0）。直接写 `paddingLeft: pad`
           会把基础那一档覆盖掉，于是四栏栏头比外壳顶栏左 12px（用户 2026-11-16）。 */
        ...(chrome ? { paddingLeft: `calc(var(--sp-3) + ${chrome.topbarPadLeft}px)` } : {}),
        ...(frozen ? { width: full } : {}),
      }}
    >
      <MessageSquare size={15} className="ws-split-head__icon" aria-hidden="true" />
      {/* 栏头这一枚标题也是**可点改名**的（用户 2026-11-09）：与整屏对话页顶栏、
          页面名 / 数据集名同一枚 `ContextNameChip`（这一屏没有外壳顶栏，栏头就是 context）。 */}
      <SessionNameChip sessionId={sessionId} title={title} className="ws-split-head__title" />
      {/* 顶栏那一行在这一屏里不画，栏头得自己接拖窗（与编辑器 / 产物栏头同一条规矩）。 */}
      <div className="ws-topbar__drag" onMouseDown={onDrag} />
      <div className="ws-topbar__actions">
        {/* 窄竖栏里轨道是收起的：轮次导航收进这一枚下拉（用户 2026-11-11）。
            宽栏（展开成整屏之后）它自己返回 null —— 那时候导航是右侧那条轨道。
            冻结那一程不画：否则它会跟着正文宽跨过 900 的断点**中途冒出来**，
            把标题再挤窄一次（就是上面说的"向内收"）。 */}
        {!frozen && <TurnMenuButton />}
        {/* 窄竖栏（320）只留向右展开那一枚 —— 放不下，轨迹也用不上（用户 2026-11-06）。
            展开之后这一栏是整屏宽的：轨迹与「显示产物栏」在这里，
            **收起那一枚不画** —— 点右侧产物里的一页就回到四栏，不再给第二条路。 */}
        {expanded && (
          <TrajectoryToggleButton active={panel === 'trajectory'} onToggle={onTogglePanel} />
        )}
        {expanded && chrome && !chrome.artifactsOpen && (
          <ShowArtifactsButton onToggle={chrome.toggleArtifacts} />
        )}
        {!expanded && (
          <button
            type="button"
            className="topbar-icon-btn"
            data-tooltip="展开对话"
            aria-label="展开对话"
            onClick={onExpand}
          >
            <PanelRightClose size={15} />
          </button>
        )}
      </div>
    </header>
  )
}
