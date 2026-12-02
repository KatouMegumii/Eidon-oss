import { useState } from 'react'
import { Modal } from '../../../components/modals/Modal'
import { Button } from '../../../components/controls/Button'
import { Input } from '../../../components/controls/Input'
import { Select } from '../../../components/controls/Select'
import type {
  AiEndpoint,
  EndpointProtocol,
  SaveAiEndpointRequest,
} from '../../../lib/aiEndpointApi'

/**
 * 添加 / 编辑一个 AI 端点（设置 → 模型 API，OS-04）。
 *
 * token 只进不出：编辑时输入框是空的，**留空 = 不动已存的**；要清掉 key（本地服务不要）
 * 点「清除已存的 Key」。base URL 的合法性以后端为准（scheme / 无 userinfo / 无查询串），
 * 这里只把后端的报错原样摆出来。
 */

const PROTOCOL_OPTIONS = [
  { value: 'openai', label: 'OpenAI 兼容' },
  { value: 'anthropic', label: 'Anthropic' },
]

/** 地址框的提示：两种协议的 base URL 习惯不同（OpenAI 兼容带 /v1，Anthropic 不带）。 */
const URL_PLACEHOLDER: Record<EndpointProtocol, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
}

/** 新端点的 id：只给机器看，用时间戳就够（后端只许字母、数字、- 与 _）。 */
function newEndpointId(): string {
  return `ep-${Date.now().toString(36)}`
}

export function EndpointEditor({
  endpoint,
  onClose,
  onSave,
}: {
  /** 不传 = 新建。 */
  endpoint?: AiEndpoint
  onClose: () => void
  onSave: (request: SaveAiEndpointRequest) => Promise<unknown>
}) {
  const [label, setLabel] = useState(endpoint?.label ?? '')
  const [protocol, setProtocol] = useState<EndpointProtocol>(endpoint?.protocol ?? 'openai')
  const [baseUrl, setBaseUrl] = useState(endpoint?.base_url ?? '')
  const [model, setModel] = useState(endpoint?.default_model ?? '')
  const [token, setToken] = useState('')
  const [clearToken, setClearToken] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const canSave = label.trim() !== '' && baseUrl.trim() !== '' && !saving

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSave) return
    setSaving(true)
    setError(null)
    try {
      await onSave({
        id: endpoint?.id ?? newEndpointId(),
        label: label.trim(),
        base_url: baseUrl.trim(),
        protocol,
        default_model: model.trim() || null,
        // 输入了 = 换成新的；勾了清除 = 空串（后端删掉）；都没有 = 不动
        token: token.trim() ? token.trim() : clearToken ? '' : null,
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  return (
    <Modal title={endpoint ? '编辑端点' : '添加端点'} onClose={onClose} closeDisabled={saving}>
      <form onSubmit={handleSubmit} className="modal-form">
        <div className="modal-form__field">
          <label className="modal-form__label" htmlFor="ep-label">
            名称
          </label>
          <Input
            variant="form"
            id="ep-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={60}
            autoFocus
          />
        </div>
        <div className="modal-form__field">
          <span className="modal-form__label">协议</span>
          <Select
            ariaLabel="协议"
            value={protocol}
            options={PROTOCOL_OPTIONS}
            onChange={(v) => setProtocol(v as EndpointProtocol)}
          />
        </div>
        <div className="modal-form__field">
          <label className="modal-form__label" htmlFor="ep-url">
            Base URL
          </label>
          <Input
            variant="form"
            id="ep-url"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder={URL_PLACEHOLDER[protocol]}
            spellCheck={false}
          />
        </div>
        <div className="modal-form__field">
          <label className="modal-form__label" htmlFor="ep-key">
            API Key
          </label>
          <Input
            variant="form"
            id="ep-key"
            type="password"
            value={token}
            onChange={(e) => {
              setToken(e.target.value)
              if (e.target.value) setClearToken(false)
            }}
            placeholder={endpoint?.has_token ? (clearToken ? '保存后清除' : '已保存') : undefined}
            autoComplete="off"
          />
          {endpoint?.has_token && !token ? (
            <button
              type="button"
              className="settings-toggle"
              onClick={() => setClearToken((v) => !v)}
            >
              {clearToken ? '保留已存的 Key' : '清除已存的 Key'}
            </button>
          ) : null}
        </div>
        <div className="modal-form__field">
          <label className="modal-form__label" htmlFor="ep-model">
            默认模型
          </label>
          <Input
            variant="form"
            id="ep-model"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            maxLength={120}
            spellCheck={false}
          />
        </div>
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
