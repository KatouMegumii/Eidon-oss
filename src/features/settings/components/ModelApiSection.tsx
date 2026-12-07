import { useState } from 'react'
import { Boxes } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ConfirmDialog } from '../../../components/modals/ConfirmDialog'
import { listEndpointPresets } from '../../../lib/connectorRegistry'
import {
  aiEndpointApi,
  type AiEndpoint,
  type SaveAiEndpointRequest,
} from '../../../lib/aiEndpointApi'
import { queryKeys, queryScopes } from '../../../lib/queryKeys'
import { useAgentStore } from '../../../store/agentStore'
import { EndpointRow } from './EndpointRow'
import { IdentityList } from './IdentityRow'
import { locateRow, useSingleExpand } from './useSingleExpand'
import { EndpointEditor } from './EndpointEditor'
import { PROTOCOL_LABEL, SERVICE_PRESETS, type EndpointPreset } from './endpointPresets'
import { endpointBrand } from '../../../components/icons/autoIcon'
import { BrandIcon } from '../../../components/icons/RowIcon'
import { PluginTypeOptions, TypePicker, type TypeOption } from './TypePicker'
import { AddButton, EmptyAddRow, SettingsSection } from './SettingsSection'

/**
 * 设置 → 模型（OS-04；S1 起每个端点一行）：AI 端点列表（增 / 改 / 测 / 删）。用量另起一块（`UsageSection`）。
 *
 * 内核自己的一块，**不靠插件**：公开版第一次打开时列表是空的，这里就是唯一能让助手
 * 跑起来的地方。插件注册的托管端点（内部版的 Coding Plan）和用户自建的端点在同一个列表里；
 * 托管端点的额外内容（状态、凭据）由插件经 `registerEndpointExtension` 补进它那一行。
 *
 * 改完端点同时刷新助手面板的端点表（`agentStore.loadEndpoints`）—— 两边看的是同一份后端数据。
 */

export function ModelApiSection() {
  const queryClient = useQueryClient()
  const loadAgentEndpoints = useAgentStore((s) => s.loadEndpoints)
  const [editing, setEditing] = useState<AiEndpoint | null>(null)
  /** 新增：先选协议或预设（`pick`），选了再进表单 */
  const [adding, setAdding] = useState<'pick' | EndpointPreset | null>(null)
  const [deleting, setDeleting] = useState<AiEndpoint | null>(null)
  const expand = useSingleExpand()

  const endpoints = useQuery({ queryKey: queryKeys.aiEndpoints(), queryFn: aiEndpointApi.list })

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: queryScopes.aiEndpoints })
    void loadAgentEndpoints()
  }
  const save = async (request: SaveAiEndpointRequest) => {
    const saved = await aiEndpointApi.save(request)
    await refresh()
    return saved
  }

  const list = endpoints.data ?? []

  return (
    <SettingsSection
      title="模型"
      action={
        list.length > 0 ? <AddButton label="添加端点" onClick={() => setAdding('pick')} /> : null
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
        <EmptyAddRow label="添加端点" onClick={() => setAdding('pick')} />
      ) : (
        <IdentityList label="模型端点">
          {list.map((ep) => (
            <EndpointRow
              key={ep.id}
              endpoint={ep}
              expanded={expand.isOpen(ep.id)}
              onToggle={() => expand.toggle(ep.id)}
              onEdit={() => setEditing(ep)}
              onDelete={() => setDeleting(ep)}
            />
          ))}
        </IdentityList>
      )}

      {adding === 'pick' && (
        <PluginTypeOptions
          types={listEndpointPresets()}
          onPicked={() => setAdding(null)}
          onLocate={(rowId) => {
            setAdding(null)
            expand.open(rowId)
            locateRow(rowId)
          }}
        >
          {(pluginOptions) => (
            <TypePicker
              title="添加端点"
              onClose={() => setAdding(null)}
              options={[
                ...(['openai', 'anthropic'] as const).map((protocol): TypeOption => ({
                  id: protocol,
                  label: PROTOCOL_LABEL[protocol],
                  icon:
                    protocol === 'openai' ? (
                      <Boxes size={20} aria-hidden="true" />
                    ) : (
                      <BrandIcon brand="anthropic" size={20} />
                    ),
                  onPick: () => setAdding({ protocol }),
                })),
                ...SERVICE_PRESETS.map((preset): TypeOption => ({
                  id: preset.id,
                  label: preset.label,
                  icon: <BrandIcon brand={endpointBrand(preset.base_url) ?? 'openai'} size={20} />,
                  onPick: () => setAdding(preset),
                })),
                ...pluginOptions,
              ]}
            />
          )}
        </PluginTypeOptions>
      )}
      {adding && adding !== 'pick' && (
        <EndpointEditor
          preset={adding}
          onBack={() => setAdding('pick')}
          onClose={() => setAdding(null)}
          onSave={save}
        />
      )}
      {editing && (
        <EndpointEditor endpoint={editing} onClose={() => setEditing(null)} onSave={save} />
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
