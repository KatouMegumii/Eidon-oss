import { Navigate, useParams } from 'react-router-dom'
import { ROUTES } from '../lib/routeUtils'

/**
 * `/projects/:projectId/canvas`（没带页面 id）→ 项目概览。
 *
 * 这个地址以前是编辑器本身（那时画布还是占位）。现在编辑器是"某一张页面"的编辑器，
 * 光有项目 id 就无从知道进哪一页；**不挑一个页面替用户决定**，直接回概览，
 * 让用户从「页面」区块里点开要的那一页。
 *
 * 单独一个文件是为了 `router/index.tsx` 只导出 router（react-refresh 的
 * only-export-components 规则：一个文件里同时导出组件和非组件会破坏热更新）。
 */
export function CanvasIndexRedirect() {
  const { projectId } = useParams<{ projectId: string }>()
  return <Navigate to={ROUTES.project(projectId ?? '')} replace />
}
