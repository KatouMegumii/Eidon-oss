import { Suspense, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Loader2, Play, RefreshCw, XCircle } from 'lucide-react'
import { Button } from '../../../components/controls/Button'
import { Input } from '../../../components/controls/Input'
import { Select } from '../../../components/controls/Select'
import { Splitter } from '../../../components/controls/Splitter'
import { TravelingDots } from '../../../components/states/TravelingDots'
import { CONNECTOR_LABEL } from '../../../lib/dataConnectionApi'
import type { ImportWizardProps } from '../../../lib/connectorRegistry'
import { firstNonNullValue } from '../../../lib/fieldSample'
import { DataPreviewTable } from '../DataPreviewTable'
import { FieldFormatDialog } from '../FieldFormatDialog'
import { ImportConfirmDialog } from '../ImportConfirmDialog'
import { ImportPreviewStep, ImportSummaryRow } from '../ImportWizardSteps'
import { LazySqlMonacoEditor } from '../lazySqlMonacoEditor'
import { HttpRequestForm } from './HttpRequestForm'
import { useQueryImport, type QueryFamily } from './useQueryImport'

/**
 * 数据库 / MCP / HTTP API 导入向导（OS-04b；HTTP 2026-12-04：第一步是请求表单，不是 SQL 编辑器）。版式与插件的 SQL 查询向导同一套（`query-import__*`）：
 * 上面是连接 + SQL 编辑器，下面是预览；第二步取完整结果看字段；第三步起名确认。
 */

const STEPS = ['查询', '预览与字段', '确认']
const FAMILY_NAME: Record<QueryFamily, string> = {
  database: '数据库',
  mcp: 'MCP',
  http: 'HTTP API',
}

export function QueryImport({
  family,
  projectId,
  existingDatasetId,
  initialName,
  initialConnectionId,
  onClose,
  onImported,
  onCreated,
}: ImportWizardProps & { family: QueryFamily }) {
  const navigate = useNavigate()
  const q = useQueryImport({
    family,
    projectId,
    existingDatasetId,
    initialName,
    initialConnectionId,
    onClose,
    onImportStarted: onImported,
    onCreated,
  })
  const [formatOrdinal, setFormatOrdinal] = useState<number | null>(null)
  const [previewHeight, setPreviewHeight] = useState(260)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const previewMax = Math.max(120, (contentRef.current?.clientHeight ?? 600) - 200)
  const clampPreview = (h: number) => Math.round(Math.max(120, Math.min(previewMax, h)))
  const activeIdx = q.done ? 2 : q.step - 1

  const noConnections = !q.connections.isPending && q.usable.length === 0

  return (
    <div className="file-import-dialog query-import">
      <div className="wizard__header">
        <span className="wizard__head-title">
          {existingDatasetId && initialName
            ? `重新导入到「${initialName}」`
            : `从${FAMILY_NAME[family]}导入`}
        </span>
        <div className="wizard__steps">
          {STEPS.map((label, i) => (
            <div
              key={label}
              className={`wizard__step ${activeIdx > i ? 'wizard__step--done' : ''} ${activeIdx === i ? 'wizard__step--active' : ''}`}
            >
              <span className="wizard__step-num">{i + 1}</span>
              <span className="wizard__step-label">{label}</span>
            </div>
          ))}
        </div>
        <button className="wizard__close" onClick={q.closeWindow} aria-label="关闭">
          ✕
        </button>
      </div>

      {q.step === 1 ? (
        noConnections ? (
          <div className="file-import-dialog__body">
            <div className="query-import__downloading">
              <Button
                variant="outline"
                onClick={() => {
                  q.closeWindow()
                  navigate('/settings/stats')
                }}
              >
                添加{FAMILY_NAME[family]}连接
              </Button>
            </div>
          </div>
        ) : (
          <div className="query-import__content" ref={contentRef}>
            <div className="query-import__mainpanel">
              <div className="query-import__editorside">
                <div className="query-import__toolbar">
                  <div className="query-import__field">
                    <span className="query-import__field-label">连接</span>
                    <Select
                      className="query-import__field-select"
                      size="sm"
                      ariaLabel="连接"
                      value={q.connection?.id ?? ''}
                      placeholder="选择连接"
                      options={q.usable.map((c) => ({
                        value: c.id,
                        label: c.label,
                        hint: `${CONNECTOR_LABEL[c.config.kind]} · ${c.summary}`,
                      }))}
                      onChange={q.setConnectionId}
                    />
                  </div>
                  <span className="query-import__toolbar-divider" aria-hidden="true" />
                  <Button
                    variant="tool"
                    className="query-import__run"
                    disabled={q.running || !q.sql.trim() || !q.connection}
                    onClick={() => void q.runPreview()}
                    title="运行（Mod+Enter）"
                  >
                    {q.running ? (
                      <Loader2 size={14} className="spin" />
                    ) : (
                      <Play size={14} className="btn__icon" />
                    )}
                    运行
                  </Button>
                </div>
                {family === 'http' ? (
                  <HttpRequestForm value={q.sql} onChange={q.setSql} />
                ) : (
                  <Suspense fallback={<p className="preview-empty">加载编辑器…</p>}>
                    <LazySqlMonacoEditor
                      className="query-import__sql"
                      value={q.sql}
                      onChange={q.setSql}
                      onRun={() => void q.runPreview()}
                    />
                  </Suspense>
                )}
              </div>
            </div>

            <Splitter
              axis="row"
              value={previewHeight}
              onChange={(n) => setPreviewHeight(clampPreview(n))}
              min={120}
              homeValue={260}
              step={24}
              ariaValueMax={previewMax}
              label="调整编辑器与预览区域高度"
              title="拖动调整高度（也可用 ↑ ↓）"
            />

            <div className="query-import__preview" style={{ height: previewHeight }}>
              <div className="query-import__preview-head">
                <span className="query-import__preview-title">预览</span>
                {q.preview && (
                  <span className="query-import__preview-count">
                    {q.preview.columns.length} 列 · 前 {q.preview.rows.length} 行
                  </span>
                )}
              </div>
              <div className="query-import__preview-body">
                {q.runError && (
                  <p className="file-import-dialog__error-msg">
                    <XCircle size={14} /> {q.runError}
                  </p>
                )}
                {q.running && <p className="preview-empty">查询中…</p>}
                {q.preview && (
                  <DataPreviewTable
                    columns={q.preview.columns}
                    rows={q.preview.rows}
                    maxRows={100}
                    emptyText="查询没有返回行"
                    wrapClassName="query-import__table-wrap"
                    tableClassName="query-import__table"
                  />
                )}
              </div>
            </div>
          </div>
        )
      ) : q.step === 2 ? (
        <div className="file-import-dialog__body">
          {q.fetching ? (
            <div className="query-import__downloading">
              <TravelingDots />
              <span className="query-import__downloading-msg">
                {q.fetchRows ? `${q.fetchRows.toLocaleString()} 行` : '取数中…'}
              </span>
            </div>
          ) : q.fetchError ? (
            <div className="query-import__downloading">
              <p className="file-import-dialog__error-msg">
                <XCircle size={14} /> {q.fetchError}
              </p>
              <Button variant="outline" onClick={() => void q.startFetch()}>
                <RefreshCw size={14} className="btn__icon" />
                重试
              </Button>
            </div>
          ) : q.result ? (
            <ImportPreviewStep
              sourceName={q.connection?.label ?? '查询结果'}
              meta={q.scaleText}
              schema={q.schema}
              rows={q.recordRows}
              onEditFormat={setFormatOrdinal}
            />
          ) : null}
        </div>
      ) : (
        <div className="file-import-dialog__body">
          <div className="wizard__summary">
            <ImportSummaryRow label="数据集名称">
              <Input
                variant="form"
                value={q.name}
                onChange={(e) => {
                  q.setName(e.target.value)
                  q.setRunError(null)
                }}
                maxLength={120}
              />
            </ImportSummaryRow>
            <ImportSummaryRow label="来源">
              <span className="wizard__summary-value">{q.sourceText}</span>
            </ImportSummaryRow>
            <ImportSummaryRow label="规模">
              <span className="wizard__summary-value">{q.scaleText}</span>
            </ImportSummaryRow>
            {projectId && (
              <ImportSummaryRow label="导入后">
                <span className="wizard__summary-value">自动添加到当前项目</span>
              </ImportSummaryRow>
            )}
          </div>
          {q.runError && !q.confirmOpen && (
            <p className="file-import-dialog__error-msg">
              <XCircle size={14} /> {q.runError}
            </p>
          )}
        </div>
      )}

      <div className="file-import-dialog__footer">
        {q.step === 1 ? (
          <Button variant="primary" disabled={!q.preview || q.running} onClick={q.goNext}>
            下一步
          </Button>
        ) : q.step === 2 ? (
          <>
            <Button variant="outline" onClick={q.goPrev}>
              上一步
            </Button>
            <Button variant="primary" disabled={!q.result || q.fetching} onClick={q.goNext}>
              下一步
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={q.goPrev}>
              上一步
            </Button>
            <Button
              variant="primary"
              disabled={!q.canImport}
              onClick={() => {
                q.setRunError(null)
                q.setConfirmOpen(true)
              }}
            >
              导入
            </Button>
          </>
        )}
      </div>

      {q.confirmOpen && (
        <ImportConfirmDialog
          name={q.name}
          targetName={existingDatasetId ? (initialName ?? null) : null}
          sources={[q.sourceText]}
          scale={q.scaleText}
          busy={q.submitting}
          error={q.runError}
          onCancel={() => q.setConfirmOpen(false)}
          onConfirm={() => void q.handleImport()}
        />
      )}

      {formatOrdinal != null && q.schema[formatOrdinal] && (
        <FieldFormatDialog
          field={q.schema[formatOrdinal]}
          sampleValue={firstNonNullValue(q.recordRows, q.schema[formatOrdinal].name)}
          onSave={(v) => {
            q.updateField(formatOrdinal, v)
            setFormatOrdinal(null)
          }}
          onCancel={() => setFormatOrdinal(null)}
        />
      )}
    </div>
  )
}
