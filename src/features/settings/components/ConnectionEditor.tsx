import { useState } from 'react'
import { Modal } from '../../../components/modals/Modal'
import { Button } from '../../../components/controls/Button'
import { Input } from '../../../components/controls/Input'
import { Select } from '../../../components/controls/Select'
import {
  secretLabel,
  type ConnectorKind,
  type DataConnection,
  type SaveDataConnectionRequest,
} from '../../../lib/dataConnectionApi'
import { McpFields, ServerFields, SqliteFields } from './ConnectionFields'
import {
  configFromDraft,
  draftComplete,
  draftFromConfig,
  emptyDraft,
  type ConnectionDraft,
} from './connectionDraft'

/**
 * 添加 / 编辑一条数据连接（设置 → 数据接入，OS-04b）。
 *
 * 与端点编辑器同一套写法：密钥只进不出，编辑时输入框是空的，**留空 = 不动已存的**。
 * OAuth 的 token 不在这里填：保存后在列表里点「授权」走浏览器。
 */

const KIND_OPTIONS: { value: ConnectorKind; label: string }[] = [
  { value: 'postgres', label: 'PostgreSQL' },
  { value: 'mysql', label: 'MySQL / StarRocks / Doris' },
  { value: 'sqlite', label: 'SQLite' },
  { value: 'mcp', label: 'MCP' },
]

/** 草稿还没填对时没有配置（只用来决定显示哪个密钥框；保存时再严格转换并报错）。 */
function tryConfig(draft: ConnectionDraft) {
  try {
    return configFromDraft(draft)
  } catch {
    return null
  }
}

export function ConnectionEditor({
  connection,
  onClose,
  onSave,
}: {
  /** 不传 = 新建。 */
  connection?: DataConnection
  onClose: () => void
  onSave: (request: SaveDataConnectionRequest) => Promise<unknown>
}) {
  const [label, setLabel] = useState(connection?.label ?? '')
  const [draft, setDraft] = useState<ConnectionDraft>(() =>
    connection ? draftFromConfig(connection.config) : emptyDraft(),
  )
  const [secret, setSecret] = useState('')
  const [clearSecret, setClearSecret] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const patch = (p: Partial<ConnectionDraft>) => {
    setDraft((d) => ({ ...d, ...p }))
    setError(null)
  }

  const config = tryConfig(draft)
  const secretName = config ? secretLabel(config) : null
  const sameKind = connection?.config.kind === draft.kind
  const hasStoredSecret = !!connection?.has_secret && sameKind
  const canSave = label.trim() !== '' && draftComplete(draft) && !saving

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSave) return
    setSaving(true)
    setError(null)
    try {
      await onSave({
        id: connection?.id ?? null,
        label: label.trim(),
        config: configFromDraft(draft),
        // 输入了 = 换成新的；勾了清除 = 空串（后端删掉）；都没有 = 不动
        secret: secretName && secret ? secret : clearSecret ? '' : null,
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  return (
    <Modal title={connection ? '编辑连接' : '添加连接'} onClose={onClose} closeDisabled={saving}>
      <form onSubmit={handleSubmit} className="modal-form">
        <div className="modal-form__field">
          <label className="modal-form__label" htmlFor="conn-label">
            名称
          </label>
          <Input
            variant="form"
            id="conn-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={60}
            autoFocus
          />
        </div>
        <div className="modal-form__field">
          <span className="modal-form__label">类型</span>
          <Select
            ariaLabel="连接类型"
            value={draft.kind}
            options={KIND_OPTIONS}
            onChange={(v) => patch({ kind: v as ConnectorKind })}
          />
        </div>

        {draft.kind === 'sqlite' ? (
          <SqliteFields draft={draft} patch={patch} />
        ) : draft.kind === 'mcp' ? (
          <McpFields draft={draft} patch={patch} />
        ) : (
          <ServerFields draft={draft} patch={patch} />
        )}

        {secretName && (
          <div className="modal-form__field">
            <label className="modal-form__label" htmlFor="conn-secret">
              {secretName}
            </label>
            <Input
              variant="form"
              id="conn-secret"
              type="password"
              value={secret}
              onChange={(e) => {
                setSecret(e.target.value)
                if (e.target.value) setClearSecret(false)
              }}
              placeholder={hasStoredSecret ? (clearSecret ? '保存后清除' : '已保存') : undefined}
              autoComplete="off"
            />
            {hasStoredSecret && !secret ? (
              <button
                type="button"
                className="settings-toggle"
                onClick={() => setClearSecret((v) => !v)}
              >
                {clearSecret ? `保留已存的${secretName}` : `清除已存的${secretName}`}
              </button>
            ) : null}
          </div>
        )}

        {error && <p className="modal-form__error">{error}</p>}
        <div className="modal-form__actions">
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button type="submit" variant="primary" disabled={!canSave}>
            {saving ? '保存中…' : '保存'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
