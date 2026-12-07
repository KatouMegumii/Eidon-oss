import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, LogIn, LogOut, Pencil, Trash2, X, Zap } from 'lucide-react'
import { ConfirmDialog } from '../../../components/modals/ConfirmDialog'
import { useToast } from '../../../components/notifications/useToast'
import {
  listConnectionRows,
  type RowAction,
  type IdentityRowView,
} from '../../../lib/connectorRegistry'
import {
  CONNECTOR_LABEL,
  dataConnectionApi,
  usesOAuth,
  type ConnectionConfig,
  type DataConnection,
  type SaveDataConnectionRequest,
} from '../../../lib/dataConnectionApi'
import { queryKeys, queryScopes } from '../../../lib/queryKeys'
import { CONNECTOR_BRAND } from '../../../components/icons/autoIcon'
import { ConnectionEditor } from './ConnectionEditor'
import { refusesCookieHeader } from './connectionDraft'
import { RowIcon } from '../../../components/icons/RowIcon'
import { DetailRow, IdentityList, IdentityRow } from './IdentityRow'
import { AddConnectionFlow } from './AddConnectionFlow'
import { locateRow, useSingleExpand } from './useSingleExpand'
import { AddButton, EmptyAddRow, SettingsSection } from './SettingsSection'

/**
 * 设置 → 数据（OS-04b；S1 起是身份行）：内核的连接（增 / 测 / 改 / 删；MCP 的 OAuth 在这里授权）
 * 与插件注册的连接（`registerConnectionRow`）在**同一个列表**里，内核的在前。
 * 文件 / 粘贴 / 复合不用配，不在这里出现。
 */

/** 连接的配置，展开后逐项列出（密钥不在里面：`DataConnection` 本来就不带）。 */
function configLines(cfg: ConnectionConfig): [string, string][] {
  switch (cfg.kind) {
    case 'sqlite':
      return [['文件', cfg.path]]
    case 'mcp':
      return [
        ['地址', cfg.url],
        ['工具', cfg.tool],
        ['认证', cfg.auth === 'oauth' ? 'OAuth' : cfg.auth === 'bearer' ? 'Bearer Token' : '无'],
      ]
    case 'http':
      return [
        ['根地址', cfg.base_url],
        [
          '认证',
          {
            none: '无',
            bearer: 'Bearer Token',
            header: `请求头 ${cfg.header_name ?? ''}`,
            basic: `Basic · ${cfg.basic_user ?? ''}`,
            oauth: 'OAuth',
            browser: '浏览器登录',
          }[cfg.auth],
        ],
        ...(cfg.auth === 'browser'
          ? ([
              ['登录地址', cfg.login_url ?? cfg.base_url],
              ['检测路径', cfg.check_path ?? ''],
              ...(cfg.csrf_cookie && cfg.csrf_header
                ? [['CSRF', `${cfg.csrf_cookie} → ${cfg.csrf_header}`] as [string, string]]
                : []),
            ] as [string, string][])
          : []),
      ]
    default:
      return [
        ['主机', `${cfg.host}:${cfg.port}`],
        ['数据库', cfg.database],
        ['用户', cfg.user],
      ]
  }
}

function ConnectionRow({
  connection,
  expanded,
  onToggle,
  onEdit,
  onDelete,
}: {
  connection: DataConnection
  expanded: boolean
  onToggle: () => void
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
  const login = useMutation({
    mutationFn: () => dataConnectionApi.login(connection.id),
    onSuccess: async () => {
      notify('success', connection.label, '已登录')
      await queryClient.invalidateQueries({ queryKey: queryScopes.dataConnections })
    },
    onError: (err) => {
      const message = err instanceof Error ? err.message : String(err)
      // 用户自己取消的不再弹错
      if (message !== '登录已取消') notify('error', `${connection.label} 登录失败`, message)
    },
  })
  const logout = useMutation({
    mutationFn: () => dataConnectionApi.logout(connection.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryScopes.dataConnections }),
    onError: (err) =>
      notify(
        'error',
        `${connection.label} 断开失败`,
        err instanceof Error ? err.message : String(err),
      ),
  })
  const cfg = connection.config
  const oauth = usesOAuth(cfg)
  const needsAuthorize = oauth && !connection.has_secret
  const browser = cfg.kind === 'http' && cfg.auth === 'browser'
  const session = connection.session ?? 'needs_login'
  const badHeader = refusesCookieHeader(cfg)

  const testAction = {
    id: 'test',
    label: '测试',
    icon: <Zap size={14} />,
    disabled: test.isPending,
    onSelect: () => test.mutate(),
  }
  const authorizeAction = {
    id: 'authorize',
    label: connection.has_secret ? '重新授权' : '授权',
    icon: <KeyRound size={14} />,
    disabled: authorize.isPending,
    onSelect: () => authorize.mutate(),
  }

  const editAction = { id: 'edit', label: '编辑', icon: <Pencil size={14} />, onSelect: onEdit }
  const loginAction: RowAction = {
    id: 'login',
    label: session === 'needs_login' ? '登录' : '重新登录',
    icon: <LogIn size={14} />,
    disabled: login.isPending || session === 'restoring',
    onSelect: () => login.mutate(),
  }
  const cancelLoginAction: RowAction = {
    id: 'cancel-login',
    label: '取消',
    icon: <X size={14} />,
    onSelect: () => void dataConnectionApi.cancelLogin(connection.id),
  }
  const logoutAction: RowAction = {
    id: 'logout',
    label: '断开',
    icon: <LogOut size={14} />,
    disabled: logout.isPending,
    onSelect: () => logout.mutate(),
  }

  // 浏览器登录（S6）：已登录 / 需登录 / 需重新登录；登录窗口开着时是「等待登录」，可以取消。
  const browserState = (): Pick<IdentityRowView, 'status' | 'primary'> & {
    extra: RowAction[]
  } => {
    if (login.isPending) {
      return {
        status: { label: '等待登录', tone: 'busy' },
        primary: cancelLoginAction,
        extra: [],
      }
    }
    switch (session) {
      case 'logged_in':
        return {
          status: { label: '已登录', tone: 'ok' },
          primary: testAction,
          extra: [{ ...loginAction, label: '重新登录' }, logoutAction],
        }
      case 'restoring':
        return { status: { label: '恢复中', tone: 'busy' }, primary: loginAction, extra: [] }
      case 'expired':
        return {
          status: { label: '需重新登录', tone: 'warn' },
          primary: loginAction,
          extra: [logoutAction],
        }
      default:
        return { status: { label: '需登录', tone: 'warn' }, primary: loginAction, extra: [] }
    }
  }
  const b = browser ? browserState() : null

  // 行上只说要处理的事：OAuth 连接授没授权、浏览器登录登没登录。其余连接测了才知道通不通，
  // 不先写「已连接」。
  const view: IdentityRowView = {
    icon: (
      <RowIcon icon={connection.icon} auto={CONNECTOR_BRAND[cfg.kind]} name={connection.label} />
    ),
    name: connection.label,
    description: `${CONNECTOR_LABEL[cfg.kind]} · ${connection.summary}`,
    status: badHeader
      ? { label: '需重新配置', tone: 'warn' }
      : b
        ? b.status
        : oauth
          ? needsAuthorize
            ? { label: '需授权', tone: 'warn' }
            : { label: '已授权', tone: 'ok' }
          : undefined,
    primary: badHeader ? editAction : b ? b.primary : needsAuthorize ? authorizeAction : testAction,
    actions: [
      ...(badHeader
        ? []
        : b
          ? [...(b.primary === testAction ? [] : [testAction]), ...b.extra]
          : needsAuthorize
            ? [testAction]
            : oauth
              ? [authorizeAction]
              : []),
      ...(badHeader ? [] : [editAction]),
      {
        id: 'delete',
        label: '删除',
        icon: <Trash2 size={14} />,
        danger: true,
        onSelect: onDelete,
      },
    ],
    detail: (
      <>
        {configLines(cfg).map(([label, value]) => (
          <DetailRow key={label} label={label}>
            <span className="id-detail__text">{value}</span>
          </DetailRow>
        ))}
      </>
    ),
  }
  return <IdentityRow view={view} expanded={expanded} onToggle={onToggle} rowKey={connection.id} />
}

export function DataConnectionsSection() {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<DataConnection | null>(null)
  /** 新增：先选类型（`pick`），选了内核类型再进表单 */
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<DataConnection | null>(null)
  const expand = useSingleExpand()
  const pluginRows = listConnectionRows()
  const connections = useQuery({
    queryKey: queryKeys.dataConnections(),
    queryFn: dataConnectionApi.list,
  })

  const refresh = () => queryClient.invalidateQueries({ queryKey: queryScopes.dataConnections })
  // 浏览器登录的会话在后端变了（登录、失效、断开、启动时恢复完）：刷新列表上的状态
  useEffect(() => {
    let unlisten: (() => void) | undefined
    let gone = false
    void dataConnectionApi
      .onSessionChanged(() => {
        void queryClient.invalidateQueries({ queryKey: queryScopes.dataConnections })
      })
      .then((u) => {
        if (gone) u()
        else unlisten = u
      })
      .catch(() => {})
    return () => {
      gone = true
      unlisten?.()
    }
  }, [queryClient])
  const save = async (request: SaveDataConnectionRequest) => {
    const saved = await dataConnectionApi.save(request)
    await refresh()
    return saved
  }
  const list = connections.data ?? []

  return (
    <SettingsSection
      title="数据"
      action={
        list.length > 0 || pluginRows.length > 0 ? (
          <AddButton label="添加连接" onClick={() => setAdding(true)} />
        ) : null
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
      ) : list.length === 0 && pluginRows.length === 0 ? (
        <EmptyAddRow label="添加连接" onClick={() => setAdding(true)} />
      ) : (
        <IdentityList label="数据连接">
          {list.map((c) => (
            <ConnectionRow
              key={c.id}
              connection={c}
              expanded={expand.isOpen(c.id)}
              onToggle={() => expand.toggle(c.id)}
              onEdit={() => setEditing(c)}
              onDelete={() => setDeleting(c)}
            />
          ))}
          {pluginRows.map(({ id, Row }) => (
            <Row key={id}>
              {(view) => (
                <IdentityRow
                  view={view}
                  expanded={expand.isOpen(`plugin:${id}`)}
                  onToggle={() => expand.toggle(`plugin:${id}`)}
                  rowKey={`plugin:${id}`}
                />
              )}
            </Row>
          ))}
        </IdentityList>
      )}

      {adding && (
        <AddConnectionFlow
          withPlugins
          onClose={() => setAdding(false)}
          onSaved={() => setAdding(false)}
          onLocatePlugin={(rowId) => {
            expand.open(`plugin:${rowId}`)
            locateRow(`plugin:${rowId}`)
          }}
        />
      )}
      {editing && (
        <ConnectionEditor connection={editing} onClose={() => setEditing(null)} onSave={save} />
      )}
      {deleting && (
        <ConfirmDialog
          title="删除连接"
          message={
            <>
              确认删除连接 <strong>{deleting.label}</strong> 吗？
            </>
          }
          warning="它存的密码 / Token / 授权 / 登录会话会一起删掉。已经导入的数据集不受影响。"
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
