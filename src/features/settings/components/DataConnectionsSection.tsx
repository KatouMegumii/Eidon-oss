import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, Pencil, Trash2, Zap } from 'lucide-react'
import { IconButton } from '../../../components/controls/IconButton'
import { ConfirmDialog } from '../../../components/modals/ConfirmDialog'
import { useToast } from '../../../components/notifications/useToast'
import {
  CONNECTOR_LABEL,
  dataConnectionApi,
  type DataConnection,
  type SaveDataConnectionRequest,
} from '../../../lib/dataConnectionApi'
import { queryKeys, queryScopes } from '../../../lib/queryKeys'
import { ConnectionEditor } from './ConnectionEditor'
import { AddButton, EmptyAddRow, SettingsSection } from './SettingsSection'

/**
 * 设置 → 数据（OS-04b）：内核的连接列表（增 / 测 / 改 / 删；MCP 的 OAuth 在这里授权）。
 *
 * 与「模型」同一套行：名字 + 类型 · 地址，右侧图标动作。插件的卡
 * 画在列表下面。文件 / 粘贴 / 复合不用配，不在这里出现。
 */

/** 行里只说一件要处理的事：OAuth 连接还没授权。其余状态（存没存密码）不铺在列表上。 */
function needsAuthorize(c: DataConnection): boolean {
  return c.config.kind === 'mcp' && c.config.auth === 'oauth' && !c.has_secret
}

function ConnectionRow({
  connection,
  onEdit,
  onDelete,
}: {
  connection: DataConnection
  onEdit: () => void
  onDelete: () => void
}) {
  const { notify } = useToast()
  const queryClient = useQueryClient()
  const test = useMutation({
    mutationFn: () => dataConnectionApi.test(connection.id),
    onSuccess: (r) => notify(r.ok ? 'success' : 'error', connection.label, r.message),
    onError: (err) =>
      notify(
        'error',
        `${connection.label} 测试失败`,
        err instanceof Error ? err.message : String(err),
      ),
  })
  const authorize = useMutation({
    mutationFn: () => dataConnectionApi.authorize(connection.id),
    onSuccess: async () => {
      notify('success', connection.label, '授权完成')
      await queryClient.invalidateQueries({ queryKey: queryScopes.dataConnections })
    },
    onError: (err) =>
      notify(
        'error',
        `${connection.label} 授权失败`,
        err instanceof Error ? err.message : String(err),
      ),
  })
  const cfg = connection.config
  const needsOAuth = cfg.kind === 'mcp' && cfg.auth === 'oauth'

  return (
    <div className="ap-row endpoint-row">
      <div className="ap-row__labels">
        <span className="ap-row__label">{connection.label}</span>
        <span className="ap-row__desc" title={connection.summary}>
          {CONNECTOR_LABEL[cfg.kind]} · {connection.summary}
          {needsAuthorize(connection) ? ' · 未授权' : ''}
        </span>
      </div>
      <div className="ap-actions">
        {needsOAuth && (
          <IconButton
            label={connection.has_secret ? '重新授权' : '授权'}
            hideTitle
            data-tooltip={connection.has_secret ? '重新授权（打开浏览器）' : '授权（打开浏览器）'}
            disabled={authorize.isPending}
            onClick={() => authorize.mutate()}
          >
            <KeyRound size={16} aria-hidden="true" />
          </IconButton>
        )}
        <IconButton
          label="测试"
          hideTitle
          data-tooltip="测试连接"
          disabled={test.isPending}
          onClick={() => test.mutate()}
        >
          <Zap size={16} aria-hidden="true" />
        </IconButton>
        <IconButton label="编辑" hideTitle data-tooltip="编辑" onClick={onEdit}>
          <Pencil size={16} aria-hidden="true" />
        </IconButton>
        <IconButton
          label="删除"
          hideTitle
          data-tooltip="删除"
          variant="danger"
          className="ap-danger"
          onClick={onDelete}
        >
          <Trash2 size={16} aria-hidden="true" />
        </IconButton>
      </div>
    </div>
  )
}

export function DataConnectionsSection({ children }: { children?: React.ReactNode }) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<DataConnection | 'new' | null>(null)
  const [deleting, setDeleting] = useState<DataConnection | null>(null)
  const connections = useQuery({
    queryKey: queryKeys.dataConnections(),
    queryFn: dataConnectionApi.list,
  })

  const refresh = () => queryClient.invalidateQueries({ queryKey: queryScopes.dataConnections })
  const save = async (request: SaveDataConnectionRequest) => {
    await dataConnectionApi.save(request)
    await refresh()
  }
  const list = connections.data ?? []

  return (
    <SettingsSection
      title="数据"
      action={
        list.length > 0 ? <AddButton label="添加连接" onClick={() => setEditing('new')} /> : null
      }
    >
      {connections.isPending ? null : connections.error ? (
        <div className="ap-rows">
          <div className="ap-row">
            <span className="settings-state">
              读取连接失败：
              {connections.error instanceof Error
                ? connections.error.message
                : String(connections.error)}
            </span>
          </div>
        </div>
      ) : list.length === 0 ? (
        <EmptyAddRow label="添加连接" onClick={() => setEditing('new')} />
      ) : (
        <div className="ap-rows">
          {list.map((c) => (
            <ConnectionRow
              key={c.id}
              connection={c}
              onEdit={() => setEditing(c)}
              onDelete={() => setDeleting(c)}
            />
          ))}
        </div>
      )}

      {/* 插件注册进「数据」这一块的卡 */}
      {children}

      {editing && (
        <ConnectionEditor
          connection={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSave={save}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="删除连接"
          message={
            <>
              确认删除连接 <strong>{deleting.label}</strong> 吗？
            </>
          }
          warning="它存的密码 / Token / 授权会一起删掉。已经导入的数据集不受影响。"
          confirmLabel="删除"
          danger
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await dataConnectionApi.remove(deleting.id)
            setDeleting(null)
            await refresh()
          }}
        />
      )}
    </SettingsSection>
  )
}
