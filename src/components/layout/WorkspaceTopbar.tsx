import { usePageContextNodeValue } from './usePageContext'
import { TopbarTrailing } from './TopbarTrailing'

/**
 * 外壳顶栏那一行（`WorkspaceShell` 里原来内联的那段）。
 *
 * 抽出来有两个原因：外壳那口巨函数有 cap（只许变小）；而且这一行现在有三种形态 ——
 * **整条** / **一条透明拖拽带**（发起面）/ **不画**（四栏那一屏，顶栏让给各栏的栏头）。
 */
export type WorkspaceTopbarMode = 'full' | 'ghost' | 'none'

/** The current-title segment of the topbar context. A page can replace the
 *  plain text with an interactive node (e.g. a clickable dataset name). */
function CurrentTitle({ current }: { current: string }) {
  const override = usePageContextNodeValue()
  return <>{override ?? current}</>
}

export function WorkspaceTopbar({
  mode,
  onDrag,
  contextPad,
  contextParent,
  contextCurrent,
  actionsRight,
  artifactsOpen,
  artifactsAvailable,
  onToggleArtifacts,
}: {
  mode: WorkspaceTopbarMode
  /** 窗口拖动（macOS 靠这一行拖窗）。 */
  onDrag: (event: React.MouseEvent) => void
  /** context / 栏头左缘要让开的距离（px）。 */
  contextPad: number
  contextParent: string | null
  contextCurrent: string
  /** 动作区右缘到内容列右缘的距离（px）。 */
  actionsRight: number
  artifactsOpen: boolean
  /** 这一页有没有产物栏（不在项目里就没有：连开关也不画）。 */
  artifactsAvailable: boolean
  onToggleArtifacts: () => void
}) {
  // 四栏那一屏：三栏各自有栏头，这一行整条不画（连拖拽带也不留，栏头就是最上面那行）。
  if (mode === 'none') return null
  if (mode === 'ghost') {
    return <div className="ws-topbar ws-topbar--ghost" onMouseDown={onDrag} aria-hidden="true" />
  }
  return (
    <header className="ws-topbar" onMouseDown={onDrag}>
      {/* The macOS chrome is pinned on .ws itself (see the shell), not rendered
          inside the topbar — so this row is context + drag + actions only. */}
      <div className="ws-topbar__context" style={{ paddingLeft: `${contextPad}px` }}>
        {contextParent && (
          <>
            <span className="ws-topbar__context-parent">{contextParent}</span>
            <span className="ws-topbar__context-sep">/</span>
          </>
        )}
        <CurrentTitle current={contextCurrent} />
      </div>
      {/* Flexible drag region between context and actions — the ONLY draggable
          slot in the toolbar. Neighbouring elements are interactive buttons so
          drag never leaks into them. */}
      <div className="ws-topbar__drag" onMouseDown={onDrag} />
      {/* 右端那一簇（产物开关 + 页面动作）共用同一根右缘，见 `TopbarTrailing`。 */}
      <TopbarTrailing
        inset={actionsRight}
        open={artifactsOpen}
        available={artifactsAvailable}
        onToggle={onToggleArtifacts}
      />
    </header>
  )
}
