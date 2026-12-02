import { useCallback } from 'react'
import { registerArtifactsSlot, type ArtifactsPanelName } from '../../lib/artifactsNav'

/**
 * 用例里的「产物」栏落点（外壳 `ArtifactsPane` 里那个 `.ws-artifacts__panel.dash`）。
 *
 * 页面编辑器不再把自己那条左栏画图层了（用户 2026-11-09："把图一这个去掉"），
 * 图层面板只 portal 进右侧「产物」栏。页面级的用例直接渲染 `PageEditorPage`、
 * 不经过外壳，所以要在树里挂一个落点，否则那一栏根本不存在（不是"没画"，是没有落点）。
 */
export function ArtifactsSlot({
  panel,
  testId = `slot-${panel}`,
}: {
  panel: ArtifactsPanelName
  testId?: string
}) {
  const ref = useCallback((el: HTMLDivElement | null) => registerArtifactsSlot(panel, el), [panel])
  return <div ref={ref} className="dash" data-testid={testId} />
}
