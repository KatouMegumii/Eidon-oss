import { lazy, Suspense, useState } from 'react'
import { Modal } from '../../components/modals/Modal'
import { sourceKindOf } from '../../lib/dataConnectionApi'
import { connectionSource, type ImportSource } from '../../lib/importSources'
import { ConnectionSearch } from './ConnectionSearch'
import { useImportSourceEntries } from './useImportSourceEntries'

// `@__PURE__`：模块顶层的 `lazy()` 调用算副作用，不标的话启动时经 `features/import` 的入口
// 引到这个文件，就会把它连同 Menu / 浮层 / 品牌图标整串留在首屏包里（`pnpm size`）。
const AddConnectionFlow = /* @__PURE__ */ lazy(() =>
  import('../settings/index').then((m) => ({ default: m.AddConnectionFlow })),
)

/**
 * 空态里的来源格子：与新建数据集的下拉同一份内容（`useImportSourceEntries`，S5 起含已存的连接），
 * 只是摊成一组卡片，新用户在空页面上就地选。「更多连接…」换成可搜索的列表，「添加连接…」走设置里的
 * 先选类型 → 表单，存好后直接进向导。
 */
export function ImportSourcePicker({
  onSelect,
  onClose,
}: {
  onSelect: (source: ImportSource) => void
  onClose: () => void
}) {
  const { entries, connections } = useImportSourceEntries()
  const [view, setView] = useState<'grid' | 'more' | 'add'>('grid')
  const choose = (source: ImportSource) => {
    onClose()
    onSelect(source)
  }

  if (view === 'add') {
    return (
      <Suspense fallback={null}>
        <AddConnectionFlow
          onClose={onClose}
          onSaved={(saved) => choose(connectionSource(sourceKindOf(saved.config.kind), saved.id))}
        />
      </Suspense>
    )
  }
  if (view === 'more') {
    return (
      <Modal title="选择连接" className="modal--source-picker" onClose={onClose}>
        <ConnectionSearch connections={connections} onPick={choose} />
      </Modal>
    )
  }
  return (
    <Modal title="选择数据来源" className="modal--source-picker" onClose={onClose}>
      <div className="source-picker__grid">
        {entries.map((e) => (
          <button
            key={e.value}
            type="button"
            className="source-picker__card"
            disabled={!!e.disabled}
            aria-describedby={e.hint ? `source-hint-${e.value}` : undefined}
            onClick={() => {
              if (e.disabled) return
              if (e.action.kind === 'more') setView('more')
              else if (e.action.kind === 'add') setView('add')
              else choose(e.action.source)
            }}
          >
            <span className="source-picker__icon" aria-hidden="true">
              {e.icon}
            </span>
            <span className="source-picker__label">{e.label}</span>
            {e.hint && (
              <span className="source-picker__hint" id={`source-hint-${e.value}`}>
                {e.hint}
              </span>
            )}
            {e.disabled && <span className="source-picker__gate">后续开放</span>}
          </button>
        ))}
      </div>
    </Modal>
  )
}
