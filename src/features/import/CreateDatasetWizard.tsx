import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  FileText,
  FileSpreadsheet,
  FileCode,
  Upload,
  ClipboardPaste,
  CheckCircle,
  XCircle,
} from 'lucide-react'
import {
  fileIngestApi,
  defaultImportConfig,
  type FieldOverride,
  type ImportConfig,
  type ImportFileMetadata,
  type SheetInfo,
  type TablePreview,
} from '../../lib/fileIngestApi'
import { datasetApi } from '../../lib/datasetApi'
import { formatFileSize } from '../../lib/format'
import { formatEpochSeconds } from '../../lib/time'
import { queryClient } from '../../lib/queryClient'
import { queryKeys } from '../../lib/queryKeys'
import { useImportJobActions } from '../../hooks/useImportJobs'
import { AppInvokeError } from '../../lib/invoke'
import { firstNonNullValue } from '../../lib/fieldSample'
import type { ImportJob } from '../../lib/importJobApi'
import { Select } from '../../components/controls/Select'
import { HeaderRowControls } from './ImportFieldConfig'
import { ImportPreviewStep, ImportSummaryRow } from './ImportWizardSteps'
import { type FieldFormatValue } from './FormatEditor'
import { FieldFormatDialog } from './FieldFormatDialog'
import { ImportConfirmDialog } from './ImportConfirmDialog'
import { fieldPatchOf, schemaFieldOf } from '../../lib/fieldFormat'
import { Button } from '../../components/controls/Button'
import { Input } from '../../components/controls/Input'

interface Props {
  /** Present when the wizard was opened from a project entry → auto link on success. */
  projectId?: string | null
  /** Dataset created by a previous attempt (e.g. link failure retry), OR an
   *  existing dataset being re-imported (re-import reuses the same dataset and
   *  creates a new version). */
  existingDatasetId?: string | null
  /** Prefill the dataset name (re-import keeps the existing name). */
  initialName?: string | null
  /** Initial import source (file/paste), selected from the app actions menu. */
  initialSource?: 'file' | 'paste'
  /** Saved import config to prefill (re-import keeps the previous settings
   *  so the user can re-run them as-is or tweak before confirming). */
  initialConfig?: ImportConfig | null
  onClose: () => void
  onImportStarted: (job: ImportJob) => void
}

type Step = 'config' | 'preview' | 'submit'

const DELIMITERS = [
  { label: 'Excel 复制（Tab 分隔）', value: '\t' },
  { label: 'CSV（逗号）', value: ',' },
  { label: '分号（;）', value: ';' },
  { label: '自定义…', value: '__custom__' },
]

/** Text encodings offered for CSV/TSV source files. */
const ENCODINGS = [
  { label: 'UTF-8', value: 'utf-8' },
  { label: 'GBK（简体中文）', value: 'gbk' },
  { label: 'GB18030', value: 'gb18030' },
]

/** Human labels for the file-info card, mirroring Finder / Numbers imports. */
const FILE_TYPE_LABELS: Record<string, string> = {
  csv: 'CSV 文本',
  tsv: 'TSV 文本',
  json: 'JSON 数据',
  xlsx: 'Excel 工作簿',
  xlsm: 'Excel 宏工作簿',
}

/**
 * Unified workspace dataset creation wizard (redesign guide §Step 4):
 *   source → config → preview & field mapping → confirm → background job.
 *
 * The global entry creates a plain workspace dataset; the project entry
 * attaches the optional project link after the dataset exists. Database, MCP and
 * plugin sources open their own wizards from the source picker.
 */
export function CreateDatasetWizard({
  projectId,
  existingDatasetId,
  initialName,
  initialSource,
  initialConfig,
  onClose,
  onImportStarted,
}: Props) {
  const navigate = useNavigate()
  const { upsert: upsertJob } = useImportJobActions()

  const [step, setStep] = useState<Step>('config')
  const [formatOrdinal, setFormatOrdinal] = useState<number | null>(null)
  const [source] = useState<'file' | 'paste'>(initialSource ?? 'file')
  const [name, setName] = useState(initialName ?? '')
  const [nameError, setNameError] = useState<string | null>(null)

  // File source state.
  const [filePath, setFilePath] = useState<string | null>(initialConfig?.file_path ?? null)
  const [fileExt, setFileExt] = useState('')
  const [fileMeta, setFileMeta] = useState<ImportFileMetadata | null>(null)
  const [sheets, setSheets] = useState<SheetInfo[]>([])

  // Paste source state.
  const [text, setText] = useState(initialConfig?.paste_text ?? '')
  const [delimiter, setDelimiter] = useState(initialConfig?.delimiter ?? '\t')
  const [customDelimiter, setCustomDelimiter] = useState(
    initialConfig?.delimiter && !['\t', ',', ';'].includes(initialConfig.delimiter)
      ? initialConfig.delimiter
      : ';',
  )
  // "自定义…" is a mode, not a value — picking it keeps the select on the
  // custom option while the text input drives the real delimiter.
  const [customDelimiterMode, setCustomDelimiterMode] = useState(() => {
    const d = initialConfig?.delimiter
    return d != null && !['\t', ',', ';'].includes(d)
  })
  // 字段格式编辑浮层的"关掉这一层"（Esc + 点遮罩）—— 走共享钩子，不再自己写 onClick。
  const delimiterSelectValue = customDelimiterMode ? '__custom__' : delimiter
  const onDelimiterChange = (v: string) => {
    if (v === '__custom__') {
      setCustomDelimiterMode(true)
      setDelimiter(customDelimiter || ';')
    } else {
      setCustomDelimiterMode(false)
      setDelimiter(v)
    }
  }

  // Shared config + preview.
  const [config, setConfig] = useState<ImportConfig>(initialConfig ?? defaultImportConfig())
  const [preview, setPreview] = useState<TablePreview | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  // Submit state.
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState(false)
  /** 最后一页点「导入」之后的核对卡（名称 / 来源 / 规模）。 */
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [createdDatasetId, setCreatedDatasetId] = useState<string | null>(existingDatasetId ?? null)
  const [linkFailed, setLinkFailed] = useState(false)

  // Race guards: only re-preview when the preview inputs actually change, and
  // never let a stale in-flight response overwrite a newer one (Step 4 §5).
  const lastPreviewed = useRef<{
    kind: 'file' | 'paste'
    path: string
    text: string
    delim: string
    config: ImportConfig
  } | null>(null)
  const previewSeq = useRef(0)
  // The dataset is created once, lazily, right before the first import start.
  const pendingVersionRef = useRef<string | null>(null)
  const createdRef = useRef<string | null>(existingDatasetId ?? null)
  const isXlsx = fileExt === 'xlsx' || fileExt === 'xlsm'

  // ── Preview lifecycle (debounced, seq-guarded) ─────────────────────────

  const refreshPreview = useCallback(async () => {
    if (source === 'file') {
      if (!filePath) return
      const seq = ++previewSeq.current
      setPreviewing(true)
      try {
        const fp = await fileIngestApi.previewFile(filePath, config)
        if (seq !== previewSeq.current) return
        setPreview(fp)
        setErrorMsg(null)
      } catch (err) {
        if (seq !== previewSeq.current) return
        setErrorMsg(err instanceof AppInvokeError ? err.message : String(err))
        setPreview(null)
      } finally {
        if (seq === previewSeq.current) setPreviewing(false)
      }
    } else {
      if (!text.trim()) {
        setPreview(null)
        return
      }
      const seq = ++previewSeq.current
      setPreviewing(true)
      try {
        const fp = await fileIngestApi.previewPaste(text, delimiter, config)
        if (seq !== previewSeq.current) return
        setPreview(fp)
        setErrorMsg(null)
      } catch (err) {
        if (seq !== previewSeq.current) return
        setErrorMsg(err instanceof AppInvokeError ? err.message : String(err))
        setPreview(null)
      } finally {
        if (seq === previewSeq.current) setPreviewing(false)
      }
    }
  }, [source, filePath, text, delimiter, config])

  useEffect(() => {
    if (step !== 'preview') return
    if (source === 'file' && !filePath) return
    const last = lastPreviewed.current
    const key =
      source === 'file'
        ? { kind: 'file' as const, path: filePath ?? '', text: '', delim: '', config }
        : { kind: 'paste' as const, path: '', text, delim: delimiter, config }
    if (
      last &&
      last.kind === key.kind &&
      last.path === key.path &&
      last.text === key.text &&
      last.delim === key.delim &&
      last.config === key.config
    ) {
      return
    }
    lastPreviewed.current = key
    const t = setTimeout(() => void refreshPreview(), 350)
    return () => clearTimeout(t)
  }, [step, source, filePath, text, delimiter, config, refreshPreview])

  // ── File picking ────────────────────────────────────────────────────────

  /** Load filesystem stats (size / modified time) for the file info card. */
  const loadFileMeta = async (path: string) => {
    try {
      const meta = await fileIngestApi.fileMetadata(path)
      setFileMeta(meta)
    } catch {
      setFileMeta(null)
    }
  }

  const handlePick = async () => {
    setErrorMsg(null)
    try {
      const path = await fileIngestApi.pickFile()
      if (!path) return
      setFilePath(path)
      setFileMeta(null)
      void loadFileMeta(path)
      const ext = path.split('.').pop()?.toLowerCase() ?? ''
      setFileExt(ext)
      if (ext === 'xlsx' || ext === 'xlsm') {
        const sheetList = await fileIngestApi.xlsxSheets(path)
        setSheets(sheetList)
        const cfg = { ...defaultImportConfig(), file_path: path }
        if (sheetList.length > 0) cfg.sheet_name = sheetList[0].name
        lastPreviewed.current = null
        setConfig(cfg)
        setStep('config')
        return
      }
      setConfig({ ...defaultImportConfig(), file_path: path })
      lastPreviewed.current = null
      setStep('config')
    } catch (err) {
      setErrorMsg(err instanceof AppInvokeError ? err.message : String(err))
    }
  }

  const changeFile = async () => {
    setPreview(null)
    setFilePath(null)
    setFileMeta(null)
    setSheets([])
    setConfig(defaultImportConfig())
    lastPreviewed.current = null
    await handlePick()
  }

  // ── Config updates ──────────────────────────────────────────────────────

  const updateHeaderRow = (row: number) => {
    setConfig((c) => ({
      ...c,
      header_row: row,
      data_start_row: Math.max(row + 1, c.data_start_row ?? 2),
    }))
  }

  const updateDataStartRow = (row: number) => {
    setConfig((c) => ({ ...c, data_start_row: row }))
  }

  const updateSheet = (name: string) => {
    setConfig((c) => ({ ...c, sheet_name: name }))
  }

  const updateEncoding = (enc: string) => {
    setConfig((c) => ({ ...c, encoding: enc === 'utf-8' ? undefined : enc }))
  }

  // Merge a single field override so rename / dtype / format edits for the
  // same column compose instead of overwriting each other.
  const upsertFieldOverride = (ordinal: number, patch: Partial<FieldOverride>) => {
    setConfig((c) => {
      const existing = (c.fields ?? []).find((f) => f.ordinal === ordinal)
      const rest = (c.fields ?? []).filter((f) => f.ordinal !== ordinal)
      return { ...c, fields: [...rest, { ...existing, ordinal, ...patch }] }
    })
  }

  const updateField = (ordinal: number, v: FieldFormatValue) => {
    upsertFieldOverride(ordinal, {
      ...fieldPatchOf(v),
    })
    // Apply the edit to the CURRENT preview schema immediately (the field
    // list and data preview reflect it right away; the debounced re-preview
    // then reconciles with the backend's own override application).
    setPreview((p) =>
      p
        ? {
            ...p,
            schema: p.schema.map((f, i) =>
              i === ordinal
                ? {
                    ...f,
                    ...schemaFieldOf(f, v),
                  }
                : f,
            ),
          }
        : p,
    )
    setFormatOrdinal(null)
  }

  // ── Submit ──────────────────────────────────────────────────────────────

  const ensureDataset = async (): Promise<string> => {
    const existing = createdRef.current
    if (existing) return existing
    // The workspace dataset is created once, lazily, at submit time — so a
    // cancel before submit never leaves a stray dataset or creating version.
    const ds = projectId
      ? await datasetApi.create(projectId, name.trim(), source === 'file' ? 'file' : 'manual')
      : await datasetApi.createWorkspace(name.trim(), source === 'file' ? 'file' : 'manual')
    createdRef.current = ds.id
    setCreatedDatasetId(ds.id)
    await queryClient.invalidateQueries({ queryKey: queryKeys.workspaceDatasets() })
    return ds.id
  }

  const ensureVersion = async (datasetId: string): Promise<string> => {
    if (pendingVersionRef.current) return pendingVersionRef.current
    const ver = await datasetApi.createVersion(datasetId, projectId ?? '')
    pendingVersionRef.current = ver.id
    return ver.id
  }

  const handleConfirm = async () => {
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const datasetId = await ensureDataset()
      const versionId = await ensureVersion(datasetId)
      let job: ImportJob
      if (source === 'file' && filePath) {
        job = await fileIngestApi.startFileImport(datasetId, versionId, filePath, config)
      } else {
        const cfg = { ...config, paste_text: text, delimiter, file_path: null }
        job = await fileIngestApi.startPasteImport(datasetId, versionId, text, delimiter, cfg)
      }
      upsertJob(job)
      onImportStarted(job)
      setDone(true)
      // 任务已经起在后台了（进度在任务中心），这里**自己关掉**——用户："点击确认后，
      // 自动关闭导入页面"。`done` 先置上：关窗那条清理逻辑（删 creating 版本）认它。
      onClose()
    } catch (err) {
      setErrorMsg(err instanceof AppInvokeError ? err.message : String(err))
      setSubmitting(false)
    }
  }

  const handleLink = async () => {
    if (!projectId || !createdDatasetId) return
    setErrorMsg(null)
    try {
      await datasetApi.addLink(projectId, createdDatasetId)
      setLinkFailed(false)
      await queryClient.invalidateQueries({ queryKey: queryKeys.workspaceDatasets() })
    } catch (err) {
      setLinkFailed(true)
      setErrorMsg(err instanceof AppInvokeError ? err.message : String(err))
    }
  }

  const handleClose = () => {
    // Cancel before the import started → clean up the lazy-created version and
    // dataset so no meaningless `creating` version (or empty dataset) survives.
    const datasetId = createdRef.current
    const versionId = pendingVersionRef.current
    if (versionId && !done && !submitting) {
      void datasetApi.deleteCreatingVersion(versionId).catch(() => {})
    }
    if (datasetId && !done && !submitting) {
      void datasetApi.deleteDatasetWithoutVersions(datasetId).catch(() => {})
    }
    onClose()
  }

  // ── Navigation helpers ──────────────────────────────────────────────────

  const goBack = () => {
    if (step === 'preview') setStep('config')
    else if (step === 'submit') setStep('preview')
  }

  const openDetail = () => {
    if (createdDatasetId) {
      const q = projectId ? `?fromProject=${projectId}` : ''
      navigate(`/datasets/${createdDatasetId}${q}`)
    }
    onClose()
  }

  // ── Render ─────────────────────────────────────────────────────────────

  return (
    <div className="file-import-dialog wizard">
      {/* Row 1 — step header (title replaced by steps) + prominent close */}
      <div className="wizard__header">
        <span className="wizard__head-title">新建数据集</span>
        <div className="wizard__steps">
          {(['config', 'preview', 'submit'] as Step[]).map((s, i) => {
            const labels: Record<Step, string> = {
              config: '配置',
              preview: '预览与字段',
              submit: '确认',
            }
            const idx = ['config', 'preview', 'submit'].indexOf(step)
            return (
              <div
                key={s}
                className={`wizard__step ${idx > i ? 'wizard__step--done' : ''} ${step === s ? 'wizard__step--active' : ''}`}
              >
                <span className="wizard__step-num">{i + 1}</span>
                <span className="wizard__step-label">{labels[s]}</span>
              </div>
            )
          })}
        </div>
        <button className="wizard__close" onClick={handleClose} aria-label="关闭">
          ✕
        </button>
      </div>

      <div className="file-import-dialog__body">
        {/* ── Step: config ── */}
        {step === 'config' && (
          <div className="wizard__config">
            {source === 'file' ? (
              <>
                {!filePath ? (
                  <div className="file-import-dialog__drop-zone">
                    <FileText size={32} strokeWidth={1} className="file-import-dialog__icon" />
                    <p className="file-import-dialog__hint">
                      支持 CSV、TSV、JSON、XLSX（可选择工作表与表头行）
                    </p>
                    <Button
                      variant="primary"
                      disabled={previewing}
                      onClick={() => void handlePick()}
                    >
                      <Upload size={14} className="btn__icon" />
                      选择文件
                    </Button>
                  </div>
                ) : (
                  <div className="file-info">
                    <span className={`file-info__icon file-info__icon--${fileExt || 'file'}`}>
                      {isXlsx ? (
                        <FileSpreadsheet size={22} strokeWidth={1.6} />
                      ) : fileExt === 'json' ? (
                        <FileCode size={22} strokeWidth={1.6} />
                      ) : (
                        <FileText size={22} strokeWidth={1.6} />
                      )}
                    </span>
                    <div className="file-info__body">
                      <span className="file-info__name">{filePath.split('/').pop()}</span>
                      <span className="file-info__meta">
                        {FILE_TYPE_LABELS[fileExt] ??
                          (fileExt ? `${fileExt.toUpperCase()} 文件` : '数据文件')}
                        {fileMeta && <> · {formatFileSize(fileMeta.size_bytes)}</>}
                        {fileMeta?.modified_secs != null && (
                          <> · 修改于 {formatEpochSeconds(fileMeta.modified_secs)}</>
                        )}
                        {isXlsx && sheets.length > 0 && (
                          <>
                            {' '}
                            · {sheets.length} 个工作表
                            {config.sheet_name && <>（当前：{config.sheet_name}）</>}
                          </>
                        )}
                      </span>
                    </div>
                    <Button variant="secondary" size="sm" onClick={() => void changeFile()}>
                      重新选择文件
                    </Button>
                  </div>
                )}
                {isXlsx && sheets.length > 0 && (
                  <div className="import-config__row">
                    <label className="import-config__label">工作表</label>
                    <Select
                      className="import-config__select"
                      value={config.sheet_name ?? ''}
                      options={sheets.map((s) => ({
                        value: s.name,
                        // 与原来原生 option 的文字一致（行/列/合并处数写在一行里）
                        label: `${s.name}（${s.row_count} 行 · ${s.col_count} 列${
                          s.merged_cells > 0 ? ` · 合并 ${s.merged_cells} 处` : ''
                        }）`,
                      }))}
                      onChange={updateSheet}
                      ariaLabel="工作表"
                    />
                  </div>
                )}
                {/* CSV/TSV/TXT: encoding + header controls. No delimiter picker —
                    it is auto-detected (comma / semicolon / tab) for file sources. */}
                <div className="import-config__row">
                  {!isXlsx && (
                    <>
                      <label className="import-config__label">编码</label>
                      <Select
                        className="import-config__select"
                        value={config.encoding ?? 'utf-8'}
                        options={ENCODINGS}
                        onChange={updateEncoding}
                        ariaLabel="编码"
                      />
                    </>
                  )}
                  <HeaderRowControls
                    config={config}
                    onHeaderRowChange={updateHeaderRow}
                    onDataStartRowChange={updateDataStartRow}
                  />
                </div>
              </>
            ) : (
              <>
                <div className="paste-import__hint">
                  <ClipboardPaste size={14} />
                  <span>从 Excel / 表格工具复制区域后粘贴到这里，或直接粘贴 TSV / CSV 文本。</span>
                </div>
                <textarea
                  className="paste-import__textarea"
                  placeholder={'示例：\n月份\t销售额\n2024-01\t12000\n2024-02\t15000'}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  spellCheck={false}
                />
                {/* Paste: delimiter (with custom) + header controls */}
                <div className="import-config__row">
                  <label className="import-config__label">分隔符</label>
                  <Select
                    className="import-config__select"
                    value={delimiterSelectValue}
                    options={DELIMITERS}
                    onChange={onDelimiterChange}
                    ariaLabel="分隔符"
                  />
                  {delimiterSelectValue === '__custom__' && (
                    <Input
                      variant="form"

                      value={customDelimiter}
                      onChange={(e) => {
                        setCustomDelimiter(e.target.value)
                        setDelimiter(e.target.value || ';')
                      }}
                      aria-label="自定义分隔符"
                      maxLength={1}
                      spellCheck={false}
                    />
                  )}
                  <HeaderRowControls
                    config={config}
                    onHeaderRowChange={updateHeaderRow}
                    onDataStartRowChange={updateDataStartRow}
                  />
                </div>
              </>
            )}

            {errorMsg && (
              <p className="file-import-dialog__error-msg">
                <XCircle size={14} /> {errorMsg}
              </p>
            )}
          </div>
        )}

        {/* ── Step: preview ── */}
        {step === 'preview' && (
          <>
            {previewing && <p className="preview-empty">解析中…</p>}
            {!previewing && !preview && !errorMsg && (
              <p className="preview-empty">配置变更后自动预览…</p>
            )}
            {errorMsg && (
              <p className="file-import-dialog__error-msg">
                <XCircle size={14} /> {errorMsg}
              </p>
            )}
            {preview && (
              <ImportPreviewStep
                sourceName={preview.source_name}
                meta={`${preview.total_rows.toLocaleString()} 行 · ${preview.schema.length} 列`}
                schema={preview.schema}
                rows={preview.rows as Record<string, unknown>[]}
                onEditFormat={setFormatOrdinal}
                warnings={preview.warnings}
              />
            )}
          </>
        )}

        {/* Format editor overlay (field-level display format). */}
        {formatOrdinal != null && preview && preview.schema[formatOrdinal] && (
          <FieldFormatDialog
            field={preview.schema[formatOrdinal]}
            sampleValue={firstNonNullValue(
              preview.rows as Record<string, unknown>[],
              preview.schema[formatOrdinal].name,
            )}
            onSave={(v) => updateField(formatOrdinal, v)}
            onCancel={() => setFormatOrdinal(null)}
          />
        )}

        {/* ── Step: submit ── */}
        {step === 'submit' && (
          <>
            {!done ? (
              <>
                <div className="wizard__summary">
                  <ImportSummaryRow label="数据集名称">
                    <Input
                      variant="form"

                      value={name}
                      onChange={(e) => {
                        setName(e.target.value)
                        setNameError(null)
                      }}
                      placeholder="例：销售明细"
                      maxLength={120}
                    />
                  </ImportSummaryRow>
                  <ImportSummaryRow label="来源">
                    <span className="wizard__summary-value">
                      {source === 'file' ? '本地文件' : '粘贴数据'}
                      {source === 'file' && filePath ? ` · ${filePath.split('/').pop()}` : ''}
                    </span>
                  </ImportSummaryRow>
                  {preview && (
                    <ImportSummaryRow label="规模">
                      <span className="wizard__summary-value">
                        {preview.total_rows.toLocaleString()} 行 · {preview.schema.length} 列
                      </span>
                    </ImportSummaryRow>
                  )}
                  {projectId && (
                    <ImportSummaryRow label="导入后">
                      <span className="wizard__summary-value">自动添加到当前项目</span>
                    </ImportSummaryRow>
                  )}
                </div>
                {nameError && <p className="modal-form__error">{nameError}</p>}
                {errorMsg && !confirmOpen && (
                  <p className="file-import-dialog__error-msg">
                    <XCircle size={14} /> {errorMsg}
                  </p>
                )}
              </>
            ) : (
              <div className="file-import-dialog__body--center">
                <CheckCircle size={28} className="file-import-dialog__done-icon" />
                <p className="file-import-dialog__hint">
                  导入任务已提交，可关闭窗口，任务继续运行。
                </p>
                {projectId && createdDatasetId && !linkFailed && (
                  <p className="file-import-dialog__hint">已自动添加到当前项目。</p>
                )}
                {projectId && createdDatasetId && linkFailed && (
                  <>
                    <p className="file-import-dialog__error-msg">
                      数据集已创建，但添加到项目失败。数据集本身不受影响，可稍后重试。
                    </p>
                    <Button variant="secondary" onClick={() => void handleLink()}>
                      重试添加到项目
                    </Button>
                  </>
                )}
                <div className="wizard__done-actions">
                  <Button variant="secondary" onClick={openDetail}>
                    查看数据集详情
                  </Button>
                  <Button variant="primary" onClick={onClose}>
                    关闭
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer */}
      {step !== 'submit' || !done ? (
        <div className="file-import-dialog__footer">
          {(step === 'preview' || step === 'submit') && (
            <Button variant="secondary" onClick={goBack}>
              上一步
            </Button>
          )}
          {step === 'config' && (
            <Button
              variant="primary"
              disabled={source === 'file' ? !filePath : !text.trim()}
              onClick={() => {
                // Force a fresh preview when entering the preview step, even if
                // the inputs haven't changed since the last auto-preview.
                lastPreviewed.current = null
                setStep('preview')
              }}
            >
              下一步
            </Button>
          )}
          {step === 'preview' && (
            <Button
              variant="primary"
              disabled={!preview || previewing}
              onClick={() => setStep('submit')}
            >
              下一步
            </Button>
          )}
          {step === 'submit' && (
            <Button
              variant="primary"
              disabled={submitting || !name.trim()}
              onClick={() => {
                // 不在这一页直接提交：先摊出「名称 / 来源 / 规模」这张核对卡（见
                // ImportConfirmDialog）。上一轮留下的报错先清掉，免得带进新的一次。
                setErrorMsg(null)
                setConfirmOpen(true)
              }}
            >
              导入
            </Button>
          )}
        </div>
      ) : null}

      {/* 最后一页点「导入」→ 先把名称 / 来源 / 规模摊出来核对一遍（五个来源同一张卡） */}
      {confirmOpen && (
        <ImportConfirmDialog
          name={name}
          sources={[
            source === 'file'
              ? `本地文件${filePath ? ` · ${filePath.split('/').pop()}` : ''}`
              : '粘贴数据',
          ]}
          scale={
            preview
              ? `${preview.total_rows.toLocaleString()} 行 · ${preview.schema.length} 列`
              : '还没有预览规模'
          }
          busy={submitting}
          error={errorMsg}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => void handleConfirm()}
        />
      )}
    </div>
  )
}
