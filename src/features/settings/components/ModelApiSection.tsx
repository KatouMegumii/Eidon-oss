import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ConfirmDialog } from '../../../components/modals/ConfirmDialog'
import {
  aiEndpointApi,
  type AiEndpoint,
  type SaveAiEndpointRequest,
} from '../../../lib/aiEndpointApi'
import { queryKeys, queryScopes } from '../../../lib/queryKeys'
import { useAgentStore } from '../../../store/agentStore'
import { EndpointCard } from './EndpointCard'
import { EndpointEditor } from './EndpointEditor'
import { AddButton, EmptyAddRow, SettingsSection } from './SettingsSection'

/**
 * 设置 → 模型（OS-04）：AI 端点列表（增 / 改 / 测 / 删）。用量另起一块（`UsageSection`）。
 *
 * 内核自己的一块，**不靠插件**：公开版第一次打开时列表是空的，这里就是唯一能让助手
 * 跑起来的地方。插件注册的托管端点（内部版的 Coding Plan）和用户自建的端点并列在同一张表里；
 * 托管端点自己的那张卡（套餐 / 凭据）由插件注册进这一块，画在列表下面。
 *
 * 改完端点同时刷新助手面板的端点表（`agentStore.loadEndpoints`）—— 两边看的是同一份后端数据。
 */

export function ModelApiSection({ children }: { children?: React.ReactNode }) {
  const queryClient = useQueryClient()
  const loadAgentEndpoints = useAgentStore((s) => s.loadEndpoints)
  const [editing, setEditing] = useState<AiEndpoint | 'new' | null>(null)
  const [deleting, setDeleting] = useState<AiEndpoint | null>(null)

  const endpoints = useQuery({ queryKey: queryKeys.aiEndpoints(), queryFn: aiEndpointApi.list })

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: queryScopes.aiEndpoints })
    void loadAgentEndpoints()
  }
  const save = async (request: SaveAiEndpointRequest) => {
    await aiEndpointApi.save(request)
    await refresh()
  }

  const list = endpoints.data ?? []

  return (
    <SettingsSection
      title="模型"
      action={
        list.length > 0 ? <AddButton label="添加端点" onClick={() => setEditing('new')} /> : null
      }
    >
      {endpoints.isPending ? null : endpoints.error ? (
        <div className="ap-rows">
          <div className="ap-row">
            <span className="settings-state">
              读取端点失败：
              {endpoints.error instanceof Error ? endpoints.error.message : String(endpoints.error)}
            </span>
          </div>
        </div>
      ) : list.length === 0 ? (
        <EmptyAddRow label="添加端点" onClick={() => setEditing('new')} />
      ) : (
        list.map((ep) => (
          <EndpointCard
            key={ep.id}
            endpoint={ep}
            onEdit={() => setEditing(ep)}
            onDelete={() => setDeleting(ep)}
          />
        ))
      )}

      {/* 插件注册进「模型」这一块的卡（托管端点的套餐 / 凭据） */}
      {children}

      {editing && (
        <EndpointEditor
          endpoint={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSave={save}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="删除端点"
          message={
            <>
              确认删除端点 <strong>{deleting.label}</strong> 吗？
            </>
          }
          warning="它的 API Key 会一起从钥匙串里删掉。正在用它的对话会退回到第一个端点。"
          confirmLabel="删除"
          danger
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await aiEndpointApi.remove(deleting.id)
            setDeleting(null)
            await refresh()
          }}
        />
      )}
    </SettingsSection>
  )
}
