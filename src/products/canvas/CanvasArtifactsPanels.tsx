import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'
import { useArtifactsSlot, useArtifactsNav } from '../../lib/artifactsNav'

/**
 * 把画布的两块面板送进右侧「产物」栏的 navigator（用户 2026-11-09）。
 *
 * **portal，不是第二份实现**：图层面板与组件设置就是编辑器里那两块（`DashLeftPanel` /
 * `DashInspector`），同一份组件、同一份 props，只是画到另一个 DOM 落点上。落点由外壳提供
 * （`ArtifactsPane` 的 `.ws-artifacts__panel.dash`），所以 `.dash` 作用域的样式照样命中。
 *
 * 落点不存在（面板收起 / 页签没切到这一块）就什么都不画 —— 不用 `display:none` 假装。
 */
export function CanvasArtifactsPanels({
  layers,
  component,
}: {
  layers: ReactNode
  component: ReactNode
}) {
  const layersSlot = useArtifactsSlot('layers')
  const componentSlot = useArtifactsSlot('component')
  const { pageOpen } = useArtifactsNav()

  if (!pageOpen) return null
  return (
    <>
      {layersSlot !== null && createPortal(layers, layersSlot)}
      {componentSlot !== null && component !== null && createPortal(component, componentSlot)}
    </>
  )
}
