import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  CONNECTOR_LABEL,
  dataConnectionApi,
  sourceKindOf,
  type DataConnection,
  type QuerySourceKind,
  type QueryTable,
} from '../../../lib/dataConnectionApi'
import { DEFAULT_HTTP_REQUEST } from './httpRequest'
import { datasetApi } from '../../../lib/datasetApi'
import { defaultImportConfig, fileIngestApi, type SchemaField } from '../../../lib/fileIngestApi'
import { cellText } from '../../../lib/displayFormat'
import { schemaFieldOf } from '../../../lib/fieldFormat'
import { AppInvokeError } from '../../../lib/invoke'
import { queryClient } from '../../../lib/queryClient'
import { queryKeys } from '../../../lib/queryKeys'
import type { ImportJob } from '../../../lib/importJobApi'
import { useImportJobActions } from '../../../hooks/useImportJobs'
import { fieldOverridesFromSchema } from '../importFieldOverrides'
import type { FieldFormatValue } from '../FormatEditor'

/**
 * 数据库 / MCP / HTTP API 导入向导的状态（OS-04b）：三步 —— 查询预览 → 取完整结果 + 字段 → 确认。
 * HTTP API 的「查询」是请求的 JSON 描述（`HttpRequestSpec`，由请求表单填）。
 *
 * 与插件的 SQL 查询向导同一条路：完整结果在后端写成临时 CSV，前端只拿预览；导入复用文件流水线，
 * 来源快照记「哪条连接、哪句查询」（`origin`），以后刷新就是同一句再跑一遍。
 */

export type QueryFamily = QuerySourceKind

const errText = (err: unknown) => (err instanceof AppInvokeError ? err.message : String(err))
const cell = (v: unknown): string | null => (v == null ? null : cellText(v))

interface FileResult {
  columns: string[]
  rows: (string | null)[][]
  totalRows: number
}

export function useQueryImport({
  family,
  projectId,
  existingDatasetId,
  initialName,
  initialConnectionId,
  onClose,
  onImportStarted,
  onCreated,
}: {
  family: QueryFamily
  projectId?: string
  existingDatasetId?: string
  initialName?: string
  /** 从导入菜单里选的那条连接（S5）；重新导入时它压过来源快照里记的那条 */
  initialConnectionId?: string
  onClose: () => void
  onImportStarted: (job: ImportJob) => void
  /** 数据集 / 版本已建、任务已起：宿主关窗并带用户去详情。 */
  onCreated: (datasetId: string) => void
}) {
  const { upsert: upsertJob } = useImportJobActions()
  const connections = useQuery({
    queryKey: queryKeys.dataConnections(),
    queryFn: dataConnectionApi.list,
  })
  const usable = useMemo(
    () => (connections.data ?? []).filter((c) => sourceKindOf(c.config.kind) === family),
    [connections.data, family],
  )

  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [connectionId, setConnectionId] = useState<string | null>(initialConnectionId ?? null)
  const [sql, setSql] = useState(() =>
    family === 'http' ? JSON.stringify(DEFAULT_HTTP_REQUEST) : '',
  )
  const [running, setRunning] = useState(false)
  const [runError, setRunError] = useState<string | null>(null)
  const [preview, setPreview] = useState<QueryTable | null>(null)
  const [fetchRows, setFetchRows] = useState<number | null>(null)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [result, setResult] = useState<FileResult | null>(null)
  const [schema, setSchema] = useState<SchemaField[]>([])
  const [name, setName] = useState(initialName ?? '')
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const tempPathRef = useRef<string | null>(null)
  const fetchIdRef = useRef<string | null>(null)
  const createdRef = useRef<string | null>(existingDatasetId ?? null)
  const pendingVersionRef = useRef<string | null>(null)

  // 重新导入：沿用上次的连接与查询（来源快照里存着）。
  useEffect(() => {
    if (!existingDatasetId) return
    let alive = true
    void datasetApi
      .getSourceDetail(existingDatasetId)
      .then((d) => {
        if (!alive || !d?.mcp_query) return
        setSql(d.mcp_query)
        try {
          const ref = JSON.parse(d.mcp_connection ?? '{}') as { id?: string }
          // 菜单里明确选了别的连接：以用户这次选的为准
          if (ref.id && !initialConnectionId) setConnectionId(ref.id)
        } catch {
          /* 老快照没有连接引用：让用户自己选 */
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [existingDatasetId, initialConnectionId])

  const connection: DataConnection | undefined =
    usable.find((c) => c.id === connectionId) ?? (connectionId ? undefined : usable[0])

  const resetResults = () => {
    setPreview(null)
    setResult(null)
    setSchema([])
    setFetchError(null)
    tempPathRef.current = null
  }

  const runPreview = async () => {
    if (!connection || !sql.trim()) return
    setRunning(true)
    setRunError(null)
    resetResults()
    try {
      setPreview(await dataConnectionApi.preview(connection.id, sql))
    } catch (err) {
      setRunError(errText(err))
    } finally {
      setRunning(false)
    }
  }

  const cancelFetch = () => {
    const id = fetchIdRef.current
    if (id) void dataConnectionApi.cancelFetch(id).catch(() => {})
    fetchIdRef.current = null
    setFetchRows(null)
  }

  /** 第二步：取完整结果落临时 CSV，再用文件预览拿字段（与落库的推断是同一份）。 */
  const startFetch = async () => {
    if (!connection) return
    cancelFetch()
    const id = crypto.randomUUID()
    fetchIdRef.current = id
    setFetchError(null)
    setResult(null)
    setFetchRows(0)
    const unlisten = await dataConnectionApi
      .onFetchProgress((p) => {
        if (p.fetch_id === id) setFetchRows(p.rows)
      })
      .catch(() => null)
    try {
      const fetched = await dataConnectionApi.fetch(connection.id, sql, id)
      if (fetchIdRef.current !== id) return
      tempPathRef.current = fetched.temp_path
      const fp = await fileIngestApi.previewFile(fetched.temp_path, defaultImportConfig())
      if (fetchIdRef.current !== id) return
      const columns = fp.schema.map((f) => f.name)
      setResult({
        columns,
        rows: fp.rows.map((obj) => columns.map((c) => cell(obj[c]))),
        totalRows: fp.total_rows,
      })
      setSchema(fp.schema)
      setFetchRows(null)
    } catch (err) {
      const msg = errText(err)
      setFetchRows(null)
      fetchIdRef.current = null
      if (!/cancelled/i.test(msg)) setFetchError(msg)
    } finally {
      unlisten?.()
    }
  }

  const fetching = fetchRows != null

  const recordRows = useMemo(() => {
    if (!result) return []
    return result.rows.map((r) => {
      const obj: Record<string, unknown> = {}
      schema.forEach((f, i) => (obj[f.name] = r[i]))
      return obj
    })
  }, [result, schema])

  const updateField = (ordinal: number, v: FieldFormatValue) =>
    setSchema((s) => s.map((f, i) => (i === ordinal ? { ...f, ...schemaFieldOf(f, v) } : f)))

  const sourceText = connection
    ? `${CONNECTOR_LABEL[connection.config.kind]} · ${connection.label}`
    : '未选择连接'
  const scaleText = result
    ? `${result.totalRows.toLocaleString()} 行 · ${result.columns.length} 列`
    : '还没有取数'

  const ensureDataset = async (kind: string): Promise<string> => {
    if (createdRef.current) return createdRef.current
    const ds = projectId
      ? await datasetApi.create(projectId, name.trim(), kind)
      : await datasetApi.createWorkspace(name.trim(), kind)
    createdRef.current = ds.id
    await queryClient.invalidateQueries({ queryKey: queryKeys.workspaceDatasets() })
    return ds.id
  }

  const ensureVersion = async (datasetId: string): Promise<string> => {
    if (pendingVersionRef.current) return pendingVersionRef.current
    const ver = await datasetApi.createVersion(datasetId, projectId ?? '')
    pendingVersionRef.current = ver.id
    return ver.id
  }

  const handleImport = async () => {
    const path = tempPathRef.current
    if (!connection || !path || !name.trim()) return
    setSubmitting(true)
    setRunError(null)
    try {
      const kind = sourceKindOf(connection.config.kind)
      const datasetId = await ensureDataset(kind)
      const versionId = await ensureVersion(datasetId)
      const config = {
        ...defaultImportConfig(),
        file_path: path,
        fields: fieldOverridesFromSchema(schema),
      }
      const job = await fileIngestApi.startFileImport(datasetId, versionId, path, config, {
        source_kind: kind,
        detail: {
          connection_id: connection.id,
          connection_label: connection.label,
          connector: connection.config.kind,
          query: sql,
        },
      })
      upsertJob(job)
      onImportStarted(job)
      setDone(true)
      // 宿主负责关窗 + 跳详情；`done` 先置上，关窗清理逻辑认它。
      onCreated(datasetId)
    } catch (err) {
      setRunError(errText(err))
      setSubmitting(false)
    }
  }

  /** 离开：停掉取数；版本建了但任务没起来的，清掉（只删 creating 版本 / 空数据集）。 */
  const closeWindow = () => {
    cancelFetch()
    if (!done && !submitting) {
      const versionId = pendingVersionRef.current
      if (versionId) void datasetApi.deleteCreatingVersion(versionId).catch(() => {})
      const datasetId = existingDatasetId ? null : createdRef.current
      if (datasetId) void datasetApi.deleteDatasetWithoutVersions(datasetId).catch(() => {})
    }
    onClose()
  }

  const goNext = () => {
    if (step === 1) {
      if (!preview || running) return
      setStep(2)
      void startFetch()
      return
    }
    if (step === 2 && (!result || fetching)) return
    setStep(3)
  }
  const goPrev = () => {
    if (step === 2) cancelFetch()
    setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3) : s))
  }

  return {
    connections,
    usable,
    connection,
    setConnectionId: (id: string) => {
      setConnectionId(id)
      resetResults()
    },
    sql,
    setSql,
    step,
    running,
    runError,
    setRunError,
    preview,
    runPreview,
    fetching,
    fetchRows,
    fetchError,
    startFetch,
    result,
    schema,
    recordRows,
    updateField,
    name,
    setName,
    submitting,
    done,
    confirmOpen,
    setConfirmOpen,
    sourceText,
    scaleText,
    handleImport,
    closeWindow,
    goNext,
    goPrev,
    canImport: !!result && !!name.trim() && !submitting,
  }
}
