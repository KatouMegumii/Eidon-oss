import './httpRequestForm.css'
import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { IconButton } from '../../../components/controls/IconButton'
import { Input } from '../../../components/controls/Input'
import { NumberField } from '../../../components/controls/NumberField'
import { Select } from '../../../components/controls/Select'
import type { HttpPagination, HttpRequestSpec } from '../../../lib/dataConnectionApi'
import { parseHttpRequest } from './httpRequest'

/**
 * HTTP API 导入的第一步（2026-12-04）：不是 SQL 编辑器，而是一张请求表单 ——
 * 方法 · 路径 · 参数 · 请求体（POST）· 记录路径 · 分页。改动即时交回 JSON（向导把它当「查询」存进来源快照）。
 */

const PAGINATION_DEFAULTS: Record<HttpPagination['type'], HttpPagination> = {
  none: { type: 'none' },
  page: { type: 'page', page_param: 'page', size_param: 'size', size: 100, start: 1 },
  offset: { type: 'offset', offset_param: 'offset', limit_param: 'limit', limit: 100 },
  cursor: { type: 'cursor', cursor_path: '', cursor_param: 'cursor' },
}

const PAGINATION_OPTIONS = [
  { value: 'none', label: '不分页' },
  { value: 'page', label: '页码 + 每页条数' },
  { value: 'offset', label: '偏移 + 条数' },
  { value: 'cursor', label: '游标' },
]

function Row({
  label,
  htmlFor,
  children,
}: {
  label: string
  htmlFor?: string
  children: React.ReactNode
}) {
  return (
    <div className="http-form__row">
      {htmlFor ? (
        <label className="http-form__label" htmlFor={htmlFor}>
          {label}
        </label>
      ) : (
        <span className="http-form__label">{label}</span>
      )}
      <div className="http-form__value">{children}</div>
    </div>
  )
}

export function HttpRequestForm({
  value,
  onChange,
}: {
  /** 请求的 JSON（`HttpRequestSpec`） */
  value: string
  onChange: (json: string) => void
}) {
  const spec = parseHttpRequest(value)
  // 请求体是用户正在打的 JSON：打到一半不合法时留着原文，合法了再写回
  const [bodyText, setBodyText] = useState(() =>
    spec.body === undefined ? '' : JSON.stringify(spec.body, null, 2),
  )
  const [bodyError, setBodyError] = useState(false)
  const set = (patch: Partial<HttpRequestSpec>) => onChange(JSON.stringify({ ...spec, ...patch }))
  const setPagination = (patch: Partial<HttpPagination>) =>
    set({ pagination: { ...spec.pagination, ...patch } as HttpPagination })
  const p = spec.pagination

  return (
    <div className="http-form">
      <Row label="请求" htmlFor="http-path">
        <div className="http-form__inline">
          <Select
            size="sm"
            ariaLabel="方法"
            value={spec.method}
            options={[
              { value: 'GET', label: 'GET' },
              { value: 'POST', label: 'POST' },
            ]}
            onChange={(v) => {
              const method = v as HttpRequestSpec['method']
              set(method === 'GET' ? { method, body: undefined } : { method })
            }}
          />
          <Input
            variant="form"
            id="http-path"
            className="http-form__grow"
            value={spec.path}
            placeholder="orders"
            spellCheck={false}
            onChange={(e) => set({ path: e.target.value })}
          />
        </div>
      </Row>

      <Row label="参数">
        <div className="http-form__params">
          {spec.params.map((param, i) => (
            <div className="http-form__inline" key={i}>
              <Input
                variant="form"
                aria-label={`参数 ${i + 1} 名`}
                className="http-form__name"
                value={param.name}
                placeholder="名"
                spellCheck={false}
                onChange={(e) =>
                  set({
                    params: spec.params.map((x, j) =>
                      j === i ? { ...x, name: e.target.value } : x,
                    ),
                  })
                }
              />
              <Input
                variant="form"
                aria-label={`参数 ${i + 1} 值`}
                className="http-form__grow"
                value={param.value}
                placeholder="值"
                spellCheck={false}
                onChange={(e) =>
                  set({
                    params: spec.params.map((x, j) =>
                      j === i ? { ...x, value: e.target.value } : x,
                    ),
                  })
                }
              />
              <IconButton
                label={`删除参数 ${i + 1}`}
                variant="danger"
                hideTitle
                onClick={() => set({ params: spec.params.filter((_, j) => j !== i) })}
              >
                <Trash2 size={14} aria-hidden="true" />
              </IconButton>
            </div>
          ))}
          <IconButton
            label="添加参数"
            hideTitle
            data-tooltip="添加参数"
            onClick={() => set({ params: [...spec.params, { name: '', value: '' }] })}
          >
            <Plus size={14} aria-hidden="true" />
          </IconButton>
        </div>
      </Row>

      {spec.method === 'POST' && (
        <Row label="请求体" htmlFor="http-body">
          <textarea
            id="http-body"
            className="http-form__body"
            value={bodyText}
            spellCheck={false}
            placeholder='{"query": "…"}'
            aria-invalid={bodyError || undefined}
            onChange={(e) => {
              const text = e.target.value
              setBodyText(text)
              if (!text.trim()) {
                setBodyError(false)
                set({ body: undefined })
                return
              }
              try {
                set({ body: JSON.parse(text) })
                setBodyError(false)
              } catch {
                setBodyError(true)
              }
            }}
          />
          {bodyError && <span className="http-form__error">不是合法的 JSON</span>}
        </Row>
      )}

      <Row label="记录路径" htmlFor="http-records">
        <Input
          variant="form"
          id="http-records"
          value={spec.records_path}
          placeholder="data.items"
          spellCheck={false}
          onChange={(e) => set({ records_path: e.target.value })}
        />
      </Row>

      <Row label="分页">
        <div className="http-form__params">
          <Select
            size="sm"
            ariaLabel="分页"
            value={p.type}
            options={PAGINATION_OPTIONS}
            onChange={(v) => set({ pagination: PAGINATION_DEFAULTS[v as HttpPagination['type']] })}
          />
          {p.type === 'page' && (
            <div className="http-form__inline">
              <Input
                variant="form"
                aria-label="页码参数"
                className="http-form__name"
                value={p.page_param}
                onChange={(e) => setPagination({ page_param: e.target.value })}
              />
              <Input
                variant="form"
                aria-label="每页条数参数"
                className="http-form__name"
                value={p.size_param}
                onChange={(e) => setPagination({ size_param: e.target.value })}
              />
              <NumberField
                variant="form"
                ariaLabel="每页条数"
                value={p.size}
                min={1}
                max={10_000}
                onValue={(size) => setPagination({ size })}
              />
            </div>
          )}
          {p.type === 'offset' && (
            <div className="http-form__inline">
              <Input
                variant="form"
                aria-label="偏移参数"
                className="http-form__name"
                value={p.offset_param}
                onChange={(e) => setPagination({ offset_param: e.target.value })}
              />
              <Input
                variant="form"
                aria-label="条数参数"
                className="http-form__name"
                value={p.limit_param}
                onChange={(e) => setPagination({ limit_param: e.target.value })}
              />
              <NumberField
                variant="form"
                ariaLabel="每页条数"
                value={p.limit}
                min={1}
                max={10_000}
                onValue={(limit) => setPagination({ limit })}
              />
            </div>
          )}
          {p.type === 'cursor' && (
            <div className="http-form__inline">
              <Input
                variant="form"
                aria-label="游标路径"
                className="http-form__grow"
                value={p.cursor_path}
                placeholder="meta.next_cursor"
                onChange={(e) => setPagination({ cursor_path: e.target.value })}
              />
              <Input
                variant="form"
                aria-label="游标参数"
                className="http-form__name"
                value={p.cursor_param}
                onChange={(e) => setPagination({ cursor_param: e.target.value })}
              />
            </div>
          )}
          {p.type !== 'none' && (
            <div className="http-form__inline">
              <NumberField
                variant="form"
                ariaLabel="页数上限"
                label="页数上限"
                value={spec.max_pages ?? 100}
                min={1}
                max={1000}
                onValue={(max_pages) => set({ max_pages })}
              />
              <NumberField
                variant="form"
                ariaLabel="行数上限"
                label="行数上限"
                value={spec.max_rows ?? null}
                allowEmpty
                min={1}
                placeholder="不限"
                onValue={(max_rows) => set({ max_rows })}
                onEmpty={() => set({ max_rows: null })}
              />
            </div>
          )}
        </div>
      </Row>
    </div>
  )
}
