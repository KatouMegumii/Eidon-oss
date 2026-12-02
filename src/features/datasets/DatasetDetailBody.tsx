import { MoreHorizontal } from 'lucide-react'
import { PreviewHeader, DataVersionPreview } from '../import/index'
import { DwDetailPanel } from '../import/index'
import { FieldsPane } from './DatasetFieldsPane'
import type { useDatasetPreviewState } from './useDatasetPreviewState'
import { Splitter, type SplitterGesture } from '../../components/controls/Splitter'
import { Menu } from '../../components/controls/Menu'
import type { VersionProfile } from '../../lib/fileIngestApi'

/**
 * 数据集详情页的主体（2026-10-22，判据 7：渲染进子组件）。
 *
 * 三栏：字段与类型 | 数据预览 | 数据洞察。"预览那半边的界面状态"整块由 `preview` 传进来
 * （`useDatasetPreviewState` 的返回值 —— 一个对象，不是 24 个 props），
 * 只有"这一屏才有"的三样东西走 `extra`：当前就绪版本、Profile、两条分隔条。
 */
export function DatasetDetailBody({
  preview,
  extra,
}: {
  preview: ReturnType<typeof useDatasetPreviewState>
  extra: {
    readyVersion: string | null
    profile: VersionProfile | null
    fieldsSplitter: SplitterGesture
    dwSplitter: SplitterGesture
  }
}) {
  const {
    activeField,
    clearSignal,
    dwMenu,
    dwVisible,
    dwWidth,
    filters,
    keepMatching,
    previewPageSize,
    profileOn,
    schemaVersion,
    sorts,
    split,
    setActiveField,
    setDwMenu,
    setDwVisible,
    setFilters,
    setKeepMatching,
    setPreviewPageSize,
    setProfileOn,
    setSchemaVersion,
    setSorts,
    readyVersion,
    profile,
    fieldsSplitter,
    dwSplitter,
  } = { ...preview, ...extra }

  return (
    <>
      {/* Body: fields | preview | right Data Wrangler panel */}
      {readyVersion ? (
        <div className="pane-root pane-root--flush">
          <div className="pane-split pane-split--flush">
            <div className="pane pane--fields" style={{ width: `${split}px` }}>
              <div className="pane-title">字段与类型</div>
              <div className="pane-box">
                <FieldsPane
                  versionId={readyVersion}
                  activeField={activeField}
                  onSelectField={(name) => setActiveField(name)}
                  onChanged={() => setSchemaVersion((v) => v + 1)}
                />
              </div>
            </div>
            <Splitter {...fieldsSplitter} label="调整字段栏宽度" title="拖动调整比例" />
            <div className="pane pane--grow">
              <div className="pane-title-row">
                {/* 标题就是「数据预览」：与「字段与类型」「数据洞察」同规格（13px/600/主色），
                    左缘由 .preview-header__title 的 -4px 微调对齐到另外两个标题。 */}
                <PreviewHeader
                  title="数据预览"
                  profile={profile}
                  profileOn={profileOn}
                  onProfileToggle={setProfileOn}
                  pageSize={previewPageSize}
                  onPageSizeChange={setPreviewPageSize}
                />
              </div>
              <div className="pane-box">
                <DataVersionPreview
                  versionId={readyVersion}
                  schemaVersion={schemaVersion}
                  profile={profile}
                  highlightField={activeField}
                  onSelectColumn={(name) => setActiveField((prev) => (prev === name ? null : name))}
                  onClearSelection={() => setActiveField(null)}
                  clearSignal={clearSignal}
                  profileOn={profileOn}
                  pageSize={previewPageSize}
                  sorts={sorts}
                  filters={filters}
                  keepMatching={keepMatching}
                  onSortsChange={setSorts}
                  onFiltersChange={setFilters}
                />
              </div>
            </div>
            <Splitter
              {...dwSplitter}
              label="调整数据洞察栏宽度"
              title="拖动调整 Data Wrangler 宽度"
            />
            {/* 右侧 Data Wrangler 面板：数据摘要/统计信息（选中列）+ 筛选器/排序管理 */}
            <div className="pane pane--dw" style={{ width: `${dwWidth}px` }}>
              <div className="pane-title-row">
                <span className="pane-title">数据洞察</span>
                <button
                  className="dw-titlebtn"
                  title="选择展示的块"
                  onClick={(e) => {
                    e.stopPropagation()
                    const el = e.currentTarget
                    setDwMenu((prev) => (prev ? null : el))
                  }}
                >
                  <MoreHorizontal size={14} />
                </button>
              </div>
              <div className="pane-box">
                <DwDetailPanel
                  field={profile?.fields.find((f) => f.name === activeField) ?? null}
                  rowCount={profile?.row_count ?? 0}
                  sorts={sorts}
                  filters={filters}
                  keepMatching={keepMatching}
                  fieldNames={(profile?.fields ?? []).map((f) => f.name)}
                  fieldDtypes={Object.fromEntries(
                    (profile?.fields ?? []).map((f) => [f.name, f.dtype]),
                  )}
                  onSortsChange={setSorts}
                  onFiltersChange={setFilters}
                  onKeepMatchingChange={setKeepMatching}
                  dwVisible={dwVisible}
                />
              </div>
              {/* 选择展示哪几块（多选：点一项只切换勾选，不关菜单）；右缘对齐 ⋯、往下开 */}
              <Menu
                anchor={dwMenu}
                open={dwMenu !== null}
                onClose={() => setDwMenu(null)}
                className="dw-titlemenu"
                align="end"
                sideOffset={2}
              >
                {(
                  [
                    ['summary', '数据摘要'],
                    ['filters', '筛选器'],
                    ['sorts', '排序'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    className={`dw-titleitem${dwVisible[key] ? '' : ' dw-titleitem--off'}`}
                    onClick={() => setDwVisible((v) => ({ ...v, [key]: !v[key] }))}
                  >
                    <span className="dw-titlecheck">{dwVisible[key] ? '✓' : ''}</span>
                    {label}
                  </button>
                ))}
              </Menu>
            </div>
          </div>
        </div>
      ) : (
        <p className="preview-empty">数据集尚未导入版本，无法预览。</p>
      )}
    </>
  )
}
