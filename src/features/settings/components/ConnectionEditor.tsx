import { useState } from 'react'
import { Modal } from '../../../components/modals/Modal'
import { Button } from '../../../components/controls/Button'
import { Input } from '../../../components/controls/Input'
import {
  CONNECTOR_LABEL,
  secretLabel,
  type ConnectorKind,
  type DataConnection,
  type SaveDataConnectionRequest,
} from '../../../lib/dataConnectionApi'
import { iconApi, type IconChoice } from '../../../lib/iconApi'
import { CONNECTOR_BRAND } from '../../../components/icons/autoIcon'
import { HttpFields, McpFields, ServerFields, SqliteFields } from './ConnectionFields'
import { IconPicker } from './IconPicker'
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
 * 类型在进来之前就定了（S2：新增先在类型格子里选；编辑沿用原来的类型），表单里不再换类型，
 * 想换就「返回」重新选。
 *
 * 与端点编辑器同一套写法：密钥只进不出，编辑时输入框是空的，**留空 = 不动已存的**。
 * OAuth 的 token 不在这里填：保存后在列表里点「授权」走浏览器。
 */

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
  kind = 'postgres',
  onBack,
  onClose,
  onSave,
}: {
  /** 不传 = 新建。 */
  connection?: DataConnection
  /** 新建时选好的类型（编辑时用连接自己的） */
  kind?: ConnectorKind
  /** 新建时回到类型格子 */
  onBack?: () => void
  onClose: () => void
  /** 保存并交回存好的那条（图标要用它的 id 再设一次） */
  onSave: (request: SaveDataConnectionRequest) => Promise<DataConnection>
}) {
  const [label, setLabel] = useState(connection?.label ?? '')
  const [draft, setDraft] = useState<ConnectionDraft>(() =>
    connection ? draftFromConfig(connection.config) : emptyDraft(kind),
  )
  const [secret, setSecret] = useState('')
  const [clearSecret, setClearSecret] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 这次要改的图标；`null` = 不改 */
  const [icon, setIcon] = useState<IconChoice | null>(null)

  const patch = (p: Partial<ConnectionDraft>) => {
    setDraft((d) => ({ ...d, ...p }))
    setError(null)
  }

  const config = tryConfig(draft)
  const secretName = config ? secretLabel(config) : null
  const hasStoredSecret = !!connection?.has_secret
  const canSave = label.trim() !== '' && draftComplete(draft) && !saving

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSave) return
    setSaving(true)
    setError(null)
    try {
      const saved = await onSave({
        id: connection?.id ?? null,
        label: label.trim(),
        config: configFromDraft(draft),
        // 输入了 = 换成新的；勾了清除 = 空串（后端删掉）；都没有 = 不动
        secret: secretName && secret ? secret : clearSecret ? '' : null,
      })
      if (icon) await iconApi.set('connection', saved.id, icon)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  return (
    <Modal
      title={
        connection
          ? `编辑 ${CONNECTOR_LABEL[draft.kind]} 连接`
          : `添加 ${CONNECTOR_LABEL[draft.kind]} 连接`
      }
      onClose={onClose}
      closeDisabled={saving}
    >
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
          <span className="modal-form__label">图标</span>
          <IconPicker
            current={connection?.icon}
            name={label}
            autoBrand={CONNECTOR_BRAND[draft.kind]}
            value={icon}
            onChange={(c) => setIcon(c)}
          />
        </div>

        {draft.kind === 'sqlite' ? (
          <SqliteFields draft={draft} patch={patch} />
        ) : draft.kind === 'mcp' ? (
          <McpFields draft={draft} patch={patch} />
        ) : draft.kind === 'http' ? (
          <HttpFields draft={draft} patch={patch} />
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
          {onBack && (
            <Button
              type="button"
              variant="outline"
              className="type-picker__back"
              onClick={onBack}
              disabled={saving}
            >
              返回
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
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
