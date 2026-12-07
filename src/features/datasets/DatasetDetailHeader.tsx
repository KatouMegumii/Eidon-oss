import type { Dispatch, RefObject, SetStateAction } from 'react'
import { ChevronDown, Columns3, Percent, Rows3 } from 'lucide-react'
import { Badge } from '../../components/controls/Badge'
import { Menu } from '../../components/controls/Menu'
import { QualityBadge } from '../../components/quality/QualityBadge'
import { sourceKindLabel } from '../../lib/datasetLabels'
import { relativeTime } from '../../lib/time'
import type { DatasetDetail, DatasetVersion } from '../../lib/datasetApi'
import type { VersionProfile } from '../../lib/fileIngestApi'
import type { QualityNote } from '../../lib/quality'

/**
 * 数据集详情页的页头（2026-10-22，判据 7：渲染进子组件）。
 *
 * 一行 identity：版本切换徽章（下拉可选版本、每项带状态与行数）+ 来源/更新时间；
 * 下面一行汇总：行 / 列 / 空值率 / 数据完整性角标（P5：不完整要显示在数据集本体上）。
 */
export function DatasetDetailHeader({
  detail,
  versions,
  versionLabel,
  readyVersion,
  versionMenuOpen,
  setVersionMenuOpen,
  setSelectedVersionId,
  versionNumLabel,
  versionSwitcherRef,
  profile,
  nullRate,
  qualityNotes,
}: {
  detail: DatasetDetail
  versions: DatasetVersion[]
  versionLabel: string
  readyVersion: string | null
  versionMenuOpen: boolean
  setVersionMenuOpen: Dispatch<SetStateAction<boolean>>
  setSelectedVersionId: (id: string) => void
  versionNumLabel: (v: DatasetVersion) => string
  versionSwitcherRef: RefObject<HTMLDivElement>
  profile: VersionProfile | null
  nullRate: string | null
  qualityNotes: QualityNote[]
}) {
  return (
    <>
      {/* Identity line (no h1 — the name lives in the topbar context) */}
      <div className="dataset-detail-page-head">
        <div className="page-header">
          <div className="page-header__left">
            <div className="dataset-detail-title">
              {/* Version switcher badge — click to switch versions (no import status). */}
              <div className="version-switcher" ref={versionSwitcherRef}>
                <button
                  className={`version-switcher__trigger${versions.length > 1 ? '' : ' version-switcher__trigger--static'}`}
                  onClick={() => versions.length > 1 && setVersionMenuOpen((v) => !v)}
                  disabled={versions.length <= 1}
                  aria-haspopup="listbox"
                  aria-expanded={versionMenuOpen}
                >
                  {versionLabel}
                  {versions.length > 1 && <ChevronDown size={12} />}
                </button>
                <Menu
                  anchor={versionSwitcherRef}
                  open={versionMenuOpen && versions.length > 1}
                  onClose={() => setVersionMenuOpen(false)}
                  className="version-switcher__menu"
                  role="listbox"
                >
                  {versions.map((v) => (
                    <button
                      key={v.id}
                      role="option"
                      aria-selected={v.id === readyVersion}
                      className={`version-switcher__item${v.id === readyVersion ? ' version-switcher__item--active' : ''}`}
                      onClick={() => {
                        setSelectedVersionId(v.id)
                        setVersionMenuOpen(false)
                      }}
                    >
                      <span className="version-switcher__num">{versionNumLabel(v)}</span>
                      <Badge
                        tone={
                          v.status === 'ready' ? 'green' : v.status === 'failed' ? 'red' : 'blue'
                        }
                      >
                        {v.status === 'ready' ? '可用' : v.status === 'failed' ? '失败' : '处理中'}
                      </Badge>
                      <span className="version-switcher__meta">
                        {v.row_count != null ? `${v.row_count.toLocaleString()} 行` : ''}
                        {v.ready_at ? ` · ${relativeTime(v.ready_at)}` : ''}
                      </span>
                    </button>
                  ))}
                </Menu>
              </div>
              <span className="dataset-detail-updated">
                {sourceKindLabel(detail.source_kind)} · 更新于 {relativeTime(detail.updated_at)}
                {detail.archived ? ' · 已归档' : ''}
              </span>
            </div>
          </div>
        </div>
        {(profile || qualityNotes.length > 0) && (
          <div className="ds-summary">
            <span className="ds-summary__item">
              <Rows3 size={12} />
              <b>{profile?.row_count.toLocaleString() ?? '—'}</b> 行
            </span>
            {profile && (
              <>
                <span className="ds-summary__sep" />
                <span className="ds-summary__item">
                  <Columns3 size={12} />
                  <b>{profile.field_count}</b> 字段
                </span>
              </>
            )}
            {nullRate != null && (
              <>
                <span className="ds-summary__sep" />
                <span className="ds-summary__item">
                  <Percent size={12} />
                  <b>{nullRate}%</b> 空值率
                </span>
              </>
            )}
            {/* P5：数据不完整要显示在数据集本体上（源端截断 / Profile 缺字段），
              而不是只在导入弹窗里闪现一次。 */}
            {qualityNotes.length > 0 && (
              <>
                <span className="ds-summary__sep" />
                <QualityBadge notes={qualityNotes} />
              </>
            )}
          </div>
        )}
      </div>
    </>
  )
}
