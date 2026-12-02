/**
 * 启动时读一次工作区自检（2026-11-17，Step 02）。
 *
 * 为什么在 App 层：自检结果既要在「设置 → 工作区」里显示，也要在启动后
 * 用一条 toast 告诉用户"有 N 个问题"。结果写进 TanStack 缓存，设置页直接复用；
 * 不阻断启动，也不在设置页打开前反复检查（模块级 `probed` 只放行一次）。
 */
import { useEffect } from 'react'
import { useToast } from '../components/notifications/useToast'
import { queryClient } from '../lib/queryClient'
import { queryKeys } from '../lib/queryKeys'
import { workspaceApi } from '../lib/workspaceApi'

/** 一次进程只探一次（StrictMode 的双挂载、HMR 重挂都不重复弹提示）。 */
let probed = false

export function WorkspaceHealthProbe() {
  const { notify } = useToast()

  useEffect(() => {
    if (probed) return
    probed = true
    void workspaceApi
      .health()
      .then((health) => {
        queryClient.setQueryData(queryKeys.workspaceHealth(), health)
        if (health.issues.length > 0) {
          notify('error', '工作区自检发现问题', `${health.issues.length} 项，去 设置 → 工作区 查看`)
        }
      })
      .catch(() => {
        // 自检失败不打扰启动：设置页点「重新检查」时会把错误说出来。
      })
  }, [notify])

  return null
}
