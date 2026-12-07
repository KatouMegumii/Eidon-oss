import { useMutation, useQuery } from '@tanstack/react-query'
import { Boxes, Pencil, Trash2, Zap } from 'lucide-react'
import { useToast } from '../../../components/notifications/useToast'
import {
  aiEndpointApi,
  modelsForEndpoint,
  type AiEndpoint,
  type EndpointQuota,
} from '../../../lib/aiEndpointApi'
import { DEFAULT_ENDPOINT_ID } from '../../../lib/ai/rustFetch'
import {
  getEndpointExtension,
  type EndpointExtensionView,
  type IdentityRowView,
  type RowAction,
} from '../../../lib/connectorRegistry'
import { parseModelDisplay } from '../../../lib/modelDisplay'
import { queryKeys } from '../../../lib/queryKeys'
import { PROTOCOL_LABEL } from './endpointPresets'
import { endpointBrand } from '../../../components/icons/autoIcon'
import { DetailRow, IdentityRow } from './IdentityRow'
import { BrandIcon, RowIcon } from '../../../components/icons/RowIcon'

/**
 * 设置 → 模型 · 一个端点一行（S1）。说明是「协议 · 主机」，右侧是剩余额度（有提供方时）或默认模型。
 * 展开：额度（有提供方才有）、模型清单、凭据；托管端点的插件（`registerEndpointExtension`）
 * 往状态、`⋯` 和详情里补自己的那部分（例如 Coding Plan 的凭据）。
 *
 * 模型清单与助手里的模型选择是同一份（`ai_endpoint_models`），名字一致。
 */

function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

function fmtAmount(n: number, unit: string): string {
  if (unit === 'USD') return `$${n.toFixed(n >= 100 ? 0 : 2)}`
  return `${n.toLocaleString()} ${unit}`
}

function QuotaMeter({ quota }: { quota: EndpointQuota }) {
  const total = quota.used + quota.remaining
  const pct = total > 0 ? Math.min(100, (quota.used / total) * 100) : 0
  const tone = pct < 50 ? 'ok' : pct < 90 ? 'warn' : 'full'
  return (
    <div className="quota-bar">
      <div
        className="quota-bar__bar"
        role="meter"
        aria-label="已用额度"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
      >
        <span className={`quota-bar__fill quota-bar__fill--${tone}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="quota-bar__meta">
        <span>
          已用 <b>{Math.round(pct)}%</b>
        </span>
        <span>
          剩 <b>{fmtAmount(quota.remaining, quota.unit)}</b>
        </span>
      </div>
    </div>
  )
}

export function EndpointRow({
  endpoint,
  expanded,
  onToggle,
  onEdit,
  onDelete,
}: {
  endpoint: AiEndpoint
  expanded: boolean
  onToggle: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const extension = endpoint.provider ? getEndpointExtension(endpoint.provider) : undefined
  const base = useEndpointView(endpoint, onEdit, onDelete)

  if (extension) {
    const { Extend } = extension
    return (
      <Extend endpointId={endpoint.id}>
        {(ext) => (
          <IdentityRow
            view={merge(base, ext)}
            expanded={expanded}
            onToggle={onToggle}
            rowKey={endpoint.id}
          />
        )}
      </Extend>
    )
  }
  const view: IdentityRowView = endpoint.provider
    ? { ...base, status: { label: '未装插件', tone: 'off' } }
    : base
  return <IdentityRow view={view} expanded={expanded} onToggle={onToggle} rowKey={endpoint.id} />
}

/** 插件补的状态盖过内核的，动作排在内核的「编辑 / 删除」前面，详情接在内核的后面。 */
function merge(base: IdentityRowView, ext: EndpointExtensionView): IdentityRowView {
  return {
    ...base,
    status: ext.status ?? base.status,
    actions: [...(ext.actions ?? []), ...(base.actions ?? [])],
    detail: (
      <>
        {base.detail}
        {ext.detail}
      </>
    ),
  }
}

function useEndpointView(
  endpoint: AiEndpoint,
  onEdit: () => void,
  onDelete: () => void,
): IdentityRowView {
  const { notify } = useToast()
  const models = useQuery({
    queryKey: queryKeys.aiEndpointModels(endpoint.id),
    queryFn: () => modelsForEndpoint(endpoint, (id) => aiEndpointApi.models(id)),
    retry: false,
  })
  const quota = useQuery({
    queryKey: queryKeys.aiEndpointQuota(endpoint.id),
    queryFn: () => aiEndpointApi.quota(endpoint.id),
    enabled: !!endpoint.provider,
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
  const defaultModel = endpoint.default_model ?? list[0]?.id ?? null
  const q = endpoint.provider ? quota.data : undefined

  const edit: RowAction = {
    id: 'edit',
    label: '编辑',
    icon: <Pencil size={14} />,
    onSelect: onEdit,
  }
  const remove: RowAction = {
    id: 'delete',
    label: '删除',
    icon: <Trash2 size={14} />,
    danger: true,
    disabled: managed,
    onSelect: onDelete,
  }

  return {
    icon: (
      <RowIcon
        icon={endpoint.icon}
        auto={endpointBrand(endpoint.base_url)}
        name={endpoint.label}
        // 认不出的服务：按协议给
        fallback={
          endpoint.protocol === 'anthropic' ? (
            <BrandIcon brand="anthropic" />
          ) : (
            <Boxes size={16} aria-hidden="true" />
          )
        }
      />
    ),
    name: endpoint.label,
    description: `${PROTOCOL_LABEL[endpoint.protocol]} · ${hostOf(endpoint.base_url)}`,
    aside: q
      ? `剩 ${fmtAmount(q.remaining, q.unit)}`
      : defaultModel
        ? parseModelDisplay(defaultModel).name || defaultModel
        : undefined,
    status: models.error ? { label: '读不到模型', tone: 'warn' } : undefined,
    primary: {
      id: 'test',
      label: '测试',
      icon: <Zap size={14} />,
      disabled: test.isPending || (!endpoint.default_model && !list.length),
      onSelect: () => test.mutate(),
    },
    actions: [edit, remove],
    detail: (
      <>
        {q && (
          <DetailRow label={q.plan ? `额度 · ${q.plan}` : '额度'}>
            <QuotaMeter quota={q} />
          </DetailRow>
        )}
        <DetailRow label="模型">
          {models.error ? (
            <span className="settings-state">读不到模型列表</span>
          ) : models.isPending ? (
            <span className="settings-state">…</span>
          ) : list.length === 0 ? (
            <span className="settings-state">没有模型</span>
          ) : (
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
          )}
        </DetailRow>
        {!endpoint.provider && (
          <DetailRow label="凭据">
            <span className="settings-state">
              {endpoint.has_token ? 'API Key 已保存' : '未设置 API Key'}
            </span>
          </DetailRow>
        )}
      </>
    ),
  }
}
