import { PanelRightOpen } from 'lucide-react'
import { PageActionsSlot } from './PageActions'

/**
 * 顶栏右端那一簇：**产物开关** + 当前页面的动作（用户 2026-11-06）。
 *
 * `inset` 由外壳按内容列算出来，写在这一层 —— 原来挂在 `.ws-topbar__actions` 自己身上，
 * 开关一插进去动作区就被顶开、跟 context 的右缘对不齐了。现在两者共用同一根右缘。
 *
 * 单独一个文件是因为 `WorkspaceShell` 那口巨函数有 `functionSize.test.ts` 的 cap（只许变小）。
 */
export function TopbarTrailing({
  inset,
  open,
  available,
  onToggle,
}: {
  /** 右缘到顶栏内容原点的距离（px），由外壳按当前内容列算。 */
  inset: number
  /** 产物栏是否**真的**显示着（窄窗口下会是 false，但用户的偏好还留着）。 */
  open: boolean
  /** 这一页有没有产物栏（不在项目里就没有）—— 没有的时候连"显示产物栏"也不该画。 */
  available: boolean
  onToggle: () => void
}) {
  return (
    <div className="ws-topbar__trailing" style={{ marginRight: `${inset}px` }}>
      <PageActionsSlot alignRight={0} />
      {/* 只在**收起时**出现，排在页面动作（含对话页的「轨迹」）右侧（用户 2026-11-06）；
          展开时的收起键在产物栏自己的右上角，所以这里不画、也没有选中态。 */}
      {available && !open && (
        <button
          type="button"
          className="topbar-icon-btn"
          data-tooltip="显示页面栏"
          aria-label="显示页面栏"
          onClick={onToggle}
        >
          <PanelRightOpen size={15} />
        </button>
      )}
    </div>
  )
}
