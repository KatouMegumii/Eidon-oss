import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ChevronDown, Pencil, Trash2, Zap } from 'lucide-react'
import { IconButton } from '../../../components/controls/IconButton'
import { useToast } from '../../../components/notifications/useToast'
import { aiEndpointApi, modelsForEndpoint, type AiEndpoint } from '../../../lib/aiEndpointApi'
import { DEFAULT_ENDPOINT_ID } from '../../../lib/ai/rustFetch'
import { parseModelDisplay } from '../../../lib/modelDisplay'
import { queryKeys } from '../../../lib/queryKeys'

/**
 * 设置 → 模型 · 一个端点一张卡（OS-04c）：
 *
 * 1. 名字 + 地址，右侧 测试 / 编辑 / 删除；
 * 2. 额度 —— 只有模型提供方给得出才有这一行（内部版的 Coding Plan）；
 * 3. 模型 —— 数量，点开是完整清单（默认模型排第一）。
 *
 * 模型清单与助手里的模型选择是同一份（`ai_endpoint_models`），名字一致。
 */

function fmtAmount(n: number, unit: string): string {
  if (unit === 'USD') return `$${n.toFixed(n >= 100 ? 0 : 2)}`
  return `${n.toLocaleString()} ${unit}`
}

function QuotaRow({ endpoint }: { endpoint: AiEndpoint }) {
  const quota = useQuery({
    queryKey: queryKeys.aiEndpointQuota(endpoint.id),
    queryFn: () => aiEndpointApi.quota(endpoint.id),
    enabled: !!endpoint.provider,
    retry: false,
  })
  const q = quota.data
  if (!endpoint.provider || !q) return null
  const total = q.used + q.remaining
  const pct = total > 0 ? Math.min(100, (q.used / total) * 100) : 0
  const tone = pct < 50 ? 'ok' : pct < 90 ? 'warn' : 'full'
  return (
    <div className="ap-row">
      <span className="ap-row__label">额度{q.plan ? ` · ${q.plan}` : ''}</span>
      <div className="quota-bar">
        <div
          className="quota-bar__bar"
          role="meter"
          aria-label="已用额度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
        >
          <span
            className={`quota-bar__fill quota-bar__fill--${tone}`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="quota-bar__meta">
          <span>
            已用 <b>{Math.round(pct)}%</b>
          </span>
          <span>
            剩 <b>{fmtAmount(q.remaining, q.unit)}</b>
          </span>
        </div>
      </div>
    </div>
  )
}

export function EndpointCard({
  endpoint,
  onEdit,
  onDelete,
}: {
  endpoint: AiEndpoint
  onEdit: () => void
  onDelete: () => void
}) {
  const { notify } = useToast()
  const [open, setOpen] = useState(false)
  const models = useQuery({
    queryKey: queryKeys.aiEndpointModels(endpoint.id),
    queryFn: () => modelsForEndpoint(endpoint, (id) => aiEndpointApi.models(id)),
    retry: false,
  })
  const test = useMutation({
    mutationFn: () => {
      const model = endpoint.default_model ?? models.data?.[0]?.id ?? ''
      return aiEndpointApi.test(endpoint.id, model)
    },
    // 连得上但不调工具 = 助手用不了，按失败报（toast 只有成功 / 失败两种）。
    onSuccess: (r) =>
      notify(r.tool_call ? 'success' : 'error', `${endpoint.label} · ${r.model}`, r.message),
    onError: (err) =>
      notify(
        'error',
        `${endpoint.label} 测试失败`,
        err instanceof Error ? err.message : String(err),
      ),
  })
  const managed = endpoint.id === DEFAULT_ENDPOINT_ID
  // `modelsForEndpoint` 已经把手填的默认模型排在第一个。
  const list = models.data ?? []

  return (
    <div className="ap-rows">
      <div className="ap-row endpoint-row">
        <div className="ap-row__labels">
          <span className="ap-row__label">{endpoint.label}</span>
          <span className="ap-row__desc" title={endpoint.base_url}>
            {endpoint.base_url}
          </span>
        </div>
        <div className="ap-actions">
          <IconButton
            label="测试"
            hideTitle
            data-tooltip="测试（发一次带工具的调用）"
            disabled={test.isPending || (!endpoint.default_model && !models.data?.length)}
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
            data-tooltip={managed ? '托管端点不能删除' : '删除'}
            variant="danger"
            className="ap-danger"
            disabled={managed}
            onClick={onDelete}
          >
            <Trash2 size={16} aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      <QuotaRow endpoint={endpoint} />

      <div className="ap-row">
        <span className="ap-row__label">模型</span>
        {models.error ? (
          <span className="settings-state">读不到模型列表</span>
        ) : (
          <button
            type="button"
            className={`settings-toggle${open ? ' settings-toggle--open' : ''}`}
            onClick={() => setOpen((v) => !v)}
            disabled={!list.length}
            aria-expanded={open}
          >
            <span>{models.isPending ? '…' : `${list.length} 个`}</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        )}
      </div>
      {open && list.length > 0 && (
        <div className="ap-row settings-subpanel-row">
          <div className="settings-subpanel">
            {list.map((m) => {
              const d = parseModelDisplay(m.name || m.id)
              const tag = m.id === endpoint.default_model ? '默认' : d.level
              return (
                <div className="model-line" key={m.id}>
                  <span className="model-line__name" title={m.name || m.id}>
                    {d.name || m.id}
                  </span>
                  <span className={tag ? 'model-line__level' : undefined}>{tag}</span>
                  <span className="model-line__price">{d.input ? `输入 ${d.input}` : ''}</span>
                  <span className="model-line__price">{d.output ? `输出 ${d.output}` : ''}</span>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
