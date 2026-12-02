import { open } from '@tauri-apps/plugin-dialog'
import { FolderOpen } from 'lucide-react'
import { Input } from '../../../components/controls/Input'
import { Select } from '../../../components/controls/Select'
import { IconButton } from '../../../components/controls/IconButton'
import type { McpAuth, TlsMode } from '../../../lib/dataConnectionApi'
import { DEFAULT_PORT, type ConnectionDraft } from './connectionDraft'

/**
 * 连接编辑器里按类型变化的那几组字段（OS-04b）。外观全用 `modal-form` 一套，不另起样式。
 */

type Patch = (p: Partial<ConnectionDraft>) => void

const TLS_OPTIONS: { value: TlsMode; label: string }[] = [
  { value: 'prefer', label: '能加密就加密' },
  { value: 'require', label: '必须加密' },
  { value: 'disable', label: '不加密' },
]

const AUTH_OPTIONS: { value: McpAuth; label: string }[] = [
  { value: 'none', label: '无' },
  { value: 'bearer', label: 'Bearer Token' },
  { value: 'oauth', label: 'OAuth' },
]

function Field({ id, label, children }: { id?: string; label: string; children: React.ReactNode }) {
  return (
    <div className="modal-form__field">
      {id ? (
        <label className="modal-form__label" htmlFor={id}>
          {label}
        </label>
      ) : (
        <span className="modal-form__label">{label}</span>
      )}
      {children}
    </div>
  )
}

function Text({
  id,
  value,
  onChange,
  placeholder,
  type,
}: {
  id: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  type?: string
}) {
  return (
    <Input
      variant="form"
      id={id}
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      spellCheck={false}
      autoComplete="off"
    />
  )
}

export function ServerFields({ draft, patch }: { draft: ConnectionDraft; patch: Patch }) {
  const defaultPort = draft.kind === 'mysql' ? DEFAULT_PORT.mysql : DEFAULT_PORT.postgres
  return (
    <>
      <div className="conn-editor__pair conn-editor__pair--host">
        <Field id="conn-host" label="主机">
          <Text id="conn-host" value={draft.host} onChange={(host) => patch({ host })} />
        </Field>
        <Field id="conn-port" label="端口">
          <Text
            id="conn-port"
            value={draft.port}
            onChange={(port) => patch({ port })}
            placeholder={String(defaultPort)}
          />
        </Field>
      </div>
      <Field id="conn-db" label="数据库">
        <Text id="conn-db" value={draft.database} onChange={(database) => patch({ database })} />
      </Field>
      <Field id="conn-user" label="用户名">
        <Text id="conn-user" value={draft.user} onChange={(user) => patch({ user })} />
      </Field>
      <Field label="加密">
        <Select
          ariaLabel="加密"
          value={draft.tls}
          options={TLS_OPTIONS}
          onChange={(v) => patch({ tls: v as TlsMode })}
        />
      </Field>
    </>
  )
}

export function SqliteFields({ draft, patch }: { draft: ConnectionDraft; patch: Patch }) {
  const pick = async () => {
    const picked = await open({
      multiple: false,
      directory: false,
      filters: [{ name: 'SQLite', extensions: ['db', 'sqlite', 'sqlite3', 'db3'] }],
    })
    if (typeof picked === 'string') patch({ path: picked })
  }
  return (
    <Field id="conn-path" label="数据库文件">
      <div className="conn-editor__file">
        <Text id="conn-path" value={draft.path} onChange={(path) => patch({ path })} />
        <IconButton label="选择文件" onClick={() => void pick()}>
          <FolderOpen size={16} aria-hidden="true" />
        </IconButton>
      </div>
    </Field>
  )
}

export function McpFields({ draft, patch }: { draft: ConnectionDraft; patch: Patch }) {
  return (
    <>
      <Field id="conn-url" label="MCP 地址">
        <Text
          id="conn-url"
          value={draft.url}
          onChange={(url) => patch({ url })}
          placeholder="https://mcp.example.com/mcp"
        />
      </Field>
      <div className="conn-editor__pair">
        <Field id="conn-tool" label="查询工具">
          <Text
            id="conn-tool"
            value={draft.tool}
            onChange={(tool) => patch({ tool })}
            placeholder="run_sql"
          />
        </Field>
        <Field id="conn-arg" label="SQL 参数名">
          <Text
            id="conn-arg"
            value={draft.sqlArg}
            onChange={(sqlArg) => patch({ sqlArg })}
            placeholder="sql"
          />
        </Field>
      </div>
      <Field id="conn-extra" label="固定参数">
        <Text
          id="conn-extra"
          value={draft.extraArgs}
          onChange={(extraArgs) => patch({ extraArgs })}
          placeholder='{"engine": "trino"}'
        />
      </Field>
      <Field label="认证">
        <Select
          ariaLabel="认证"
          value={draft.auth}
          options={AUTH_OPTIONS}
          onChange={(v) => patch({ auth: v as McpAuth })}
        />
      </Field>
      {draft.auth === 'oauth' && (
        <>
          <Field id="conn-authz" label="授权地址">
            <Text
              id="conn-authz"
              value={draft.authorizeUrl}
              onChange={(authorizeUrl) => patch({ authorizeUrl })}
            />
          </Field>
          <Field id="conn-token-url" label="Token 地址">
            <Text
              id="conn-token-url"
              value={draft.tokenUrl}
              onChange={(tokenUrl) => patch({ tokenUrl })}
            />
          </Field>
          <div className="conn-editor__pair">
            <Field id="conn-register" label="注册地址">
              <Text
                id="conn-register"
                value={draft.registerUrl}
                onChange={(registerUrl) => patch({ registerUrl })}
              />
            </Field>
            <Field id="conn-client" label="Client ID">
              <Text
                id="conn-client"
                value={draft.clientId}
                onChange={(clientId) => patch({ clientId })}
              />
            </Field>
          </div>
          <Field id="conn-scope" label="Scope">
            <Text id="conn-scope" value={draft.scope} onChange={(scope) => patch({ scope })} />
          </Field>
        </>
      )}
    </>
  )
}
