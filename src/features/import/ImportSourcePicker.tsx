import { lazy, Suspense, useState } from 'react'
import { ChevronLeft } from 'lucide-react'
import { Button } from '../../components/controls/Button'
import { Modal } from '../../components/modals/Modal'
import { sourceKindOf } from '../../lib/dataConnectionApi'
import { connectionSource, type ImportSource } from '../../lib/importSources'
import { useImportSourceEntries, type ImportEntrySource } from './useImportSourceEntries'

// `@__PURE__`：模块顶层的 `lazy()` 调用算副作用，不标的话启动时经 `features/import` 的入口
// 引到这个文件，就会把它连同 Menu / 浮层 / 品牌图标整串留在首屏包里（`pnpm size`）。
const AddConnectionFlow = /* @__PURE__ */ lazy(() =>
  import('../settings/index').then((m) => ({ default: m.AddConnectionFlow })),
)

/**
 * 空态里的来源格子：与新建数据集的下拉同一份内容（`useImportSourceEntries`）。
 * 一级是方式；SQL / HTTP 有多个来源时，在同一个弹窗里换一页选。
 */
export function ImportSourcePicker({
  onSelect,
  onClose,
}: {
  onSelect: (source: ImportSource) => void
  onClose: () => void
}) {
  const { entries } = useImportSourceEntries()
  const [view, setView] = useState<'grid' | 'add'>('grid')
  const [pane, setPane] = useState<{ label: string; sources: ImportEntrySource[] } | null>(null)
  const choose = (source: ImportSource) => {
    onClose()
    onSelect(source)
  }

  if (view === 'add') {
    return (
      <Suspense fallback={null}>
        <AddConnectionFlow
          onClose={onClose}
          onSaved={(saved) => {
            const sourceId = sourceKindOf(saved.config.kind)
            choose(connectionSource(sourceId, saved.id))
          }}
        />
      </Suspense>
    )
  }
  const card = (
    key: string,
    label: string,
    icon: React.ReactNode,
    onPick: () => void,
    disabled = false,
  ) => (
    <button
      key={key}
      type="button"
      className="source-picker__card"
      disabled={disabled}
      onClick={onPick}
    >
      <span className="source-picker__icon" aria-hidden="true">
        {icon}
      </span>
      <span className="source-picker__label">{label}</span>
    </button>
  )

  return (
    <Modal title={pane?.label ?? '选择数据来源'} className="modal--source-picker" onClose={onClose}>
      {pane && (
        <div className="source-picker__back">
          <Button variant="ghost" size="sm" onClick={() => setPane(null)}>
            <ChevronLeft size={14} className="btn__icon" />
            返回
          </Button>
        </div>
      )}
      <div className="source-picker__grid">
        {pane
          ? pane.sources.map((s) => card(s.id, s.label, s.icon, () => choose(s.id)))
          : entries.map((e) =>
              card(
                e.value,
                e.label,
                e.icon,
                () => {
                  if (e.disabled) return
                  if (e.action.kind === 'sources') {
                    setPane({ label: e.label, sources: e.action.sources })
                    return
                  }
                  if (e.action.kind === 'add') {
                    setView('add')
                    return
                  }
                  choose(e.action.source)
                },
                e.disabled,
              ),
            )}
      </div>
    </Modal>
  )
}
