import { useMemo, useRef, useState } from 'react'
import { Database, FileText, Folder, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react'
import { DatasetLineage, type LineageGraphHandle, type LineageProject } from './DatasetLineage'
import { getSourceRenderer } from '../../../lib/connectorRegistry'
import type { DatasetDetail, DatasetSourceDetail, DatasetUsage } from '../../../lib/datasetApi'
import { formatEpochSeconds, formatSqlUtc } from '../../../lib/time'
import { Modal } from '../../../components/modals/Modal'
import { Tabs } from '../../../components/controls/Tabs'

interface Props {
  detail: DatasetDetail
  usage: DatasetUsage
  sourceDetail: DatasetSourceDetail | null
  onClose: () => void
  onOpenProject: (projectId: string) => void
}

type View = 'lineage' | 'list'

/**
 * 使用情况 — 只读血缘查看器（Inspector）：
 *   Header（标题 + 关闭）→ Toolbar（血缘图/列表视图 + 缩放控件）
 *   → Content（LineageView | ListView）→ Footer（图例 + Summary）
 */
export function DatasetUsageModal({ detail, usage, sourceDetail, onClose, onOpenProject }: Props) {
  const [view, setView] = useState<View>('lineage')
  const [zoomPct, setZoomPct] = useState(100)
  const graphRef = useRef<LineageGraphHandle>(null)

  // memo：引用稳定，避免每次渲染触发血缘图重建（闪烁）
  const projects: LineageProject[] = useMemo(
    () =>
      usage.referenced_by_projects.map((id, i) => ({
        id,
        name: usage.referenced_by_project_names[i] ?? id,
      })),
    [usage.referenced_by_projects, usage.referenced_by_project_names],
  )

  const nodeCount = 1 + 1 + projects.length
  const edgeCount = 1 + projects.length

  /* 来源节点名：每种来源用它自己的身份（连接器来源查注册表），别都叫成「粘贴数据」。 */
  const connector = getSourceRenderer(detail.source_kind)
  const sourceName = connector
    ? connector.usageLabel(sourceDetail)
    : (sourceDetail?.file_name ?? (detail.source_kind === 'file' ? '本地文件' : '粘贴数据'))

  return (
    <Modal
      bare
      title="来源与引用"
      ariaLabel="来源与引用"
      onClose={onClose}
      className="modal--lineage"
    >
      {/* Header — 只保留标题与关闭 */}
      <div className="modal__header">
        <span className="modal__title">来源与引用</span>
        <button className="modal__close" onClick={onClose} aria-label="关闭">
          <X size={13} aria-hidden="true" />
        </button>
      </div>

      {/* Toolbar — 视图切换 + 图控制 */}
      <div className="usage-toolbar">
        <Tabs
          className="usage-seg"
          itemClassName="usage-seg__btn"
          activeClassName="usage-seg__btn--on"
          value={view}
          onChange={setView}
          items={[
            {
              id: 'lineage',
              label: '血缘图',
              icon: (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <circle cx="5" cy="6" r="2" />
                  <circle cx="19" cy="6" r="2" />
                  <circle cx="12" cy="18" r="2" />
                  <path d="M7 6h10M12 16V8" />
                </svg>
              ),
            },
            {
              id: 'list',
              label: '列表视图',
              icon: (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M8 6h12M8 12h12M8 18h12" />
                  <circle cx="4" cy="6" r="1" />
                  <circle cx="4" cy="12" r="1" />
                  <circle cx="4" cy="18" r="1" />
                </svg>
              ),
            },
          ]}
        />
        {view === 'lineage' && (
          <div className="usage-toolbar__right">
            <button
              className="ctl-usage"
              title="缩小"
              aria-label="缩小"
              onClick={() => graphRef.current?.zoomOut()}
            >
              <ZoomOut size={13} />
            </button>
            <span className="usage-zoom-label">{zoomPct}%</span>
            <button
              className="ctl-usage"
              title="放大"
              aria-label="放大"
              onClick={() => graphRef.current?.zoomIn()}
            >
              <ZoomIn size={13} />
            </button>
            <button className="ctl-usage ctl-usage--text" onClick={() => graphRef.current?.fit()}>
              <RotateCcw size={12} />
              适应窗口
            </button>
          </div>
        )}
      </div>

      {/* Content */}
      <div className="modal__body usage-body">
        {view === 'lineage' ? (
          <DatasetLineage
            ref={graphRef}
            sourceKind={detail.source_kind}
            sourceDetail={sourceDetail}
            datasetName={detail.name}
            versionNum={detail.latest_version_num}
            projects={projects}
            onOpenProject={onOpenProject}
            onZoomChange={setZoomPct}
          />
        ) : (
          <div className="usage-table-wrap">
            <table className="usage-table">
              <thead>
                <tr>
                  <th>类型</th>
                  <th>名称</th>
                  <th>关系</th>
                  <th>关联对象</th>
                  <th>更新时间</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {/* Source */}
                <tr>
                  <td>
                    <span className="usage-cell-type">
                      <FileText size={13} className="usage-icon--source" /> 数据源
                    </span>
                  </td>
                  <td>{sourceName}</td>
                  <td className="usage-cell-meta">来源</td>
                  <td className="usage-cell-meta">{detail.name}</td>
                  <td className="usage-cell-time">
                    {formatEpochSeconds(sourceDetail?.file_modified_at ?? null)}
                  </td>
                  <td />
                </tr>
                {/* Dataset */}
                <tr>
                  <td>
                    <span className="usage-cell-type">
                      <Database size={13} className="usage-icon--dataset" /> 数据集
                    </span>
                  </td>
                  <td>
                    {detail.name}
                    {detail.latest_version_num != null ? ` · v${detail.latest_version_num}` : ''}
                  </td>
                  <td className="usage-cell-meta">当前数据集</td>
                  <td className="usage-cell-meta">{sourceName}</td>
                  <td className="usage-cell-time">{formatSqlUtc(detail.updated_at)}</td>
                  <td />
                </tr>
                {/* Projects */}
                {projects.map((p) => (
                  <tr
                    key={p.id}
                    className="usage-row-clickable"
                    onClick={() => onOpenProject(p.id)}
                  >
                    <td>
                      <span className="usage-cell-type">
                        <Folder size={13} className="usage-icon--project" /> 项目
                      </span>
                    </td>
                    <td>{p.name}</td>
                    <td className="usage-cell-meta">引用</td>
                    <td className="usage-cell-meta">{detail.name}</td>
                    <td className="usage-cell-time">—</td>
                    <td className="usage-cell-nav">›</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {projects.length === 0 && <p className="usage-table-empty">暂无项目引用此数据集。</p>}
          </div>
        )}
      </div>

      {/* Footer — 图例 + Summary（只读，无操作按钮） */}
      <div className="usage-footer">
        <div className="usage-legend">
          <span className="usage-legend__item">
            <FileText size={11} className="usage-icon--source" /> 数据源
          </span>
          <span className="usage-legend__item">
            <Database size={11} className="usage-icon--dataset" /> 数据集
          </span>
          <span className="usage-legend__item">
            <Folder size={11} className="usage-icon--project" /> 项目
          </span>
          <span className="usage-legend__rel">
            <span className="usage-legend__line" /> 引用关系
          </span>
        </div>
        <span className="usage-summary">
          共 {nodeCount} 个节点 · {edgeCount} 条引用关系
        </span>
      </div>
    </Modal>
  )
}
