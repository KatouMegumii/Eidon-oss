import { usePageActions } from '../../components/layout/usePageActions'
import { usePageContextNode } from '../../components/layout/usePageContext'
import { canvasTopbarNodes } from './canvasTopbarNodes'
import type { CanvasTopbarProps } from './canvasTopbarNodes'

/**
 * 路由模式：把页面编辑器的两块节点注入外壳顶栏（`CanvasTopbar` 本身不画东西）。
 *
 * 四栏那一屏不用它 —— 那边由 `CanvasPageChrome` 把同一份节点摆进编辑器栏头。
 */
export function CanvasTopbar(props: CanvasTopbarProps) {
  const { context, actions } = canvasTopbarNodes(props)
  usePageActions(actions)
  usePageContextNode(context)
  return null
}
