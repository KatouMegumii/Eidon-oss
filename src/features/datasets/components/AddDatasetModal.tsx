import { useMemo, useRef, useState } from 'react'
import { CheckCircle2, Database, Link2, Search, Undo2 } from 'lucide-react'
import { Modal } from '../../../components/modals/Modal'
import { DataVersionPreview, PreviewHeader } from '../../import/index'
import type { DatasetSummary } from '../../../lib/datasetApi'
import { useWorkspaceDatasets } from '../useWorkspaceDatasets'
import { AppInvokeError } from '../../../lib/invoke'
import { formatRowCount } from '../../../lib/datasetLabels'
import { LoadingState } from '../../../components/states/LoadingState'
import { ErrorState } from '../../../components/states/ErrorState'
import { Button } from '../../../components/controls/Button'

interface Props {
  /** dataset_ids already referenced by this project (excluded from picker). */
  excluded: string[]
  onClose: () => void
  onAdd: (datasetId: string) => Promise<void>
  /** Undo a reference added in THIS picker session (only for addedIds). */
  onRemove: (datasetId: string) => Promise<void>
  /** Optional "create a new dataset" action — e.g. open the global wizard. */
  onAddNew?: () => void
}

/**
 * Pick an existing workspace dataset to *reference* from the current project.
 * Adding a reference only creates a ProjectDatasetLink — never copies
 * parquet, never creates versions, never starts import jobs.
 */
export function AddDatasetModal({ excluded, onClose, onAdd, onRemove, onAddNew }: Props) {
  // 列表数据走 TanStack Query（与列表页同一份缓存：打开弹窗命中缓存，不重取）
  const workspaceQuery = useWorkspaceDatasets(false)
  const workspace = useMemo(() => workspaceQuery.data ?? [], [workspaceQuery.data])
  const workspaceLoading = workspaceQuery.isPending
  const workspaceError = workspaceQuery.error
    ? workspaceQuery.error instanceof AppInvokeError
      ? workspaceQuery.error.message
      : '加载数据集失败'
    : null
  const [addingId, setAddingId] = useState<string | null>(null)
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [previewTarget, setPreviewTarget] = useState<DatasetSummary | null>(null)
  // 预览控件状态（modal 内使用）。
  const [previewProfileOn, setPreviewProfileOn] = useState(true)
  const [previewPageSize, setPreviewPageSize] = useState(100)

  // Snapshot the exclusion list at open time so a dataset added in THIS
  // session stays visible with its check mark even after the parent refreshes
  // the referenced list (which would otherwise remove it from the pool).
  const initialExcluded = useRef<Set<string>>(new Set(excluded))
  const available = useMemo(
    () => workspace.filter((ds) => !initialExcluded.current.has(ds.id)),
    [workspace],
  )
  const query = search.trim().toLowerCase()
  const candidates = query
    ? available.filter((ds) => ds.name.toLowerCase().includes(query))
    : available

  // Persistent multi-add: stay open, mark the row as added, allow more adds.
  const handleAdd = async (datasetId: string) => {
    setAddingId(datasetId)
    setError(null)
    try {
      await onAdd(datasetId)
      setAddedIds((prev) => new Set(prev).add(datasetId))
    } catch (err) {
      setError(err instanceof Error ? err.message : '添加失败')
    } finally {
      setAddingId(null)
    }
  }

  const handleUndo = async (datasetId: string) => {
    setAddingId(datasetId)
    setError(null)
    try {
      await onRemove(datasetId)
      setAddedIds((prev) => {
        const next = new Set(prev)
        next.delete(datasetId)
        return next
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : '撤销失败')
    } finally {
      setAddingId(null)
    }
  }

  return (
    <Modal
      title="引用数据集"
      onClose={onClose}
      className="add-dataset-modal"
      /* 预览层开着时 Esc 归它：这里关掉外层的 Esc，免得一次按键两层一起关 */
      closeOnEsc={previewTarget === null}
    >
      <div className="add-dataset-modal__search-row">
        <div className="add-dataset-modal__search">
          <Search size={14} className="add-dataset-modal__search-icon" aria-hidden="true" />
          <input
            className="add-dataset-modal__search-input"
            type="search"
            placeholder="搜索数据集"
            aria-label="搜索数据集"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {onAddNew && (
          <Button variant="primary" onClick={onAddNew}>
            新增数据集
          </Button>
        )}
      </div>

      {workspaceLoading && <LoadingState message="加载数据集…" />}

      {!workspaceLoading && workspaceError && (
        <ErrorState message={workspaceError} onRetry={() => void workspaceQuery.refetch()} />
      )}

      {!workspaceLoading && !workspaceError && (
        <div className="add-dataset-modal__list">
          {available.length === 0 ? (
            <p className="card-meta">没有可添加的数据集（工作区中的数据集都已被本项目引用）。</p>
          ) : candidates.length === 0 ? (
            <p className="card-meta">未找到匹配的数据集。</p>
          ) : (
            <div className="overview-datasets">
              {candidates.map((ds) => (
                <div
                  key={ds.id}
                  className={`overview-dataset${addedIds.has(ds.id) ? ' overview-dataset--added' : ''}`}
                  onClick={() => setPreviewTarget(ds)}
                >
                  <div className="overview-dataset__body">
                    <div className="overview-dataset__row">
                      {addedIds.has(ds.id) ? (
                        <CheckCircle2
                          size={14}
                          className="overview-dataset__icon overview-dataset__icon--added"
                        />
                      ) : (
                        <Database size={14} className="overview-dataset__icon" />
                      )}
                      <span className="overview-dataset__name">{ds.name}</span>
                      <span className="overview-dataset__meta">
                        {ds.field_count != null ? `${ds.field_count} 字段` : '—'} ·{' '}
                        {formatRowCount(ds.latest_row_count)}
                      </span>
                    </div>
                  </div>
                  {addedIds.has(ds.id) ? (
                    <button
                      className="add-dataset-modal__icon-btn add-dataset-modal__icon-btn--undo"
                      aria-label={`撤销引用 ${ds.name}`}
                      title="撤销本次引用"
                      disabled={addingId === ds.id}
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleUndo(ds.id)
                      }}
                    >
                      {addingId === ds.id ? '…' : <Undo2 size={20} />}
                    </button>
                  ) : (
                    <button
                      className="add-dataset-modal__icon-btn add-dataset-modal__icon-btn--add"
                      aria-label={`引用 ${ds.name}`}
                      title="引用"
                      disabled={addingId === ds.id}
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleAdd(ds.id)
                      }}
                    >
                      {addingId === ds.id ? '…' : <Link2 size={20} />}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {error && <p className="modal-form__error">{error}</p>}

      {/* Dataset preview overlay — opens on row click; 确认导入 references
          the dataset, ✕ just returns to the picker. */}
      {previewTarget && (
        <Modal
          title={`预览：${previewTarget.name}`}
          className="add-dataset-preview-modal"
          bodyClassName="add-dataset-preview-modal__body"
          onClose={() => setPreviewTarget(null)}
        >
          {previewTarget.latest_version_id ? (
            <div className="add-dataset-preview-modal__box">
              <div className="add-dataset-preview-modal__header">
                <PreviewHeader
                  profile={null}
                  profileOn={previewProfileOn}
                  onProfileToggle={setPreviewProfileOn}
                  pageSize={previewPageSize}
                  onPageSizeChange={setPreviewPageSize}
                />
              </div>
              <DataVersionPreview
                versionId={previewTarget.latest_version_id}
                profileOn={previewProfileOn}
                pageSize={previewPageSize}
              />
            </div>
          ) : (
            <p className="preview-empty">暂无数据预览</p>
          )}
          <div className="modal-form__actions">
            {addedIds.has(previewTarget.id) ? (
              <Button
                variant="danger"
                onClick={() => {
                  const ds = previewTarget
                  setPreviewTarget(null)
                  void handleUndo(ds.id)
                }}
              >
                取消引用
              </Button>
            ) : (
              <Button
                variant="primary"
                onClick={() => {
                  const ds = previewTarget
                  setPreviewTarget(null)
                  void handleAdd(ds.id)
                }}
              >
                确认引用
              </Button>
            )}
          </div>
        </Modal>
      )}
    </Modal>
  )
}
