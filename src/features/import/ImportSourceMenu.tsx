import { lazy, Suspense, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '../../components/controls/Button'
import { Menu } from '../../components/controls/Menu'
import { MenuRows, type MenuOption } from '../../components/controls/MenuRows'
import { sourceKindOf } from '../../lib/dataConnectionApi'
import { connectionSource, type ImportSource } from '../../lib/importSources'
import { ConnectionSearch } from './ConnectionSearch'
import { useImportSourceEntries, type ImportEntry } from './useImportSourceEntries'

/** 「添加连接…」用设置里那套先选类型 → 表单（S2）：打开时才加载。 */
// `@__PURE__`：模块顶层的 `lazy()` 调用算副作用，不标的话启动时经 `features/import` 的入口
// 引到这个文件，就会把它连同 Menu / 浮层 / 品牌图标整串留在首屏包里（`pnpm size`）。
const AddConnectionFlow = /* @__PURE__ */ lazy(() =>
  import('../settings/index').then((m) => ({ default: m.AddConnectionFlow })),
)

/**
 * 选导入来源的下拉（新建数据集 / 重新导入共用；先选来源，再打开统一的向导）。
 *
 * S5：已存的连接直接列在菜单里，选一条就进对应的向导并预选它；多了进「更多连接…」（同一个面板里
 * 换成一页可搜索的列表，Esc 回上一页）；「添加连接…」走设置里的先选类型 → 表单，存好后直接进向导。
 */
export function ImportSourceMenu({
  icon = <Plus size={16} />,
  tooltip = '新建数据集',
  ariaLabel = '新建数据集',
  variant = 'topbar',
  onSelect,
}: {
  icon?: React.ReactNode
  tooltip?: string
  ariaLabel?: string
  variant?: 'topbar' | 'row'
  onSelect: (source: ImportSource) => void
}) {
  const [open, setOpen] = useState(false)
  const [pane, setPane] = useState<'main' | 'more'>('main')
  const [adding, setAdding] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const { entries, connections } = useImportSourceEntries()

  const close = () => {
    setOpen(false)
    setPane('main')
  }
  const pick = (entry: ImportEntry) => {
    if (entry.disabled) return
    if (entry.action.kind === 'more') {
      setPane('more')
      return
    }
    close()
    if (entry.action.kind === 'add') setAdding(true)
    else onSelect(entry.action.source)
  }
  const options: MenuOption[] = entries.map(
    ({ value, label, hint, icon: i, disabled, dividerBefore }) => ({
      value,
      label,
      hint,
      icon: i,
      disabled,
      dividerBefore,
    }),
  )

  const trigger =
    variant === 'row' ? (
      <Button
        ref={anchor}
        type="button"
        variant="ghost"
        size="sm"
        data-tooltip={tooltip}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {icon}
      </Button>
    ) : (
      <button
        ref={anchor}
        type="button"
        className="topbar-icon-btn"
        data-tooltip={tooltip}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {icon}
      </button>
    )

  return (
    <div
      className={
        variant === 'row' ? 'import-source-menu import-source-menu--row' : 'import-source-menu'
      }
    >
      {trigger}
      <Menu
        anchor={anchor}
        open={open}
        onClose={close}
        onEscape={() => {
          if (pane === 'more') {
            setPane('main')
            return true
          }
          return false
        }}
        className={
          pane === 'more'
            ? 'import-source-menu__panel import-source-menu__panel--more'
            : 'import-source-menu__panel'
        }
        align="end"
        role={pane === 'more' ? 'group' : 'menu'}
        ariaLabel={pane === 'more' ? '更多连接' : ariaLabel}
      >
        {pane === 'main' ? (
          <MenuRows
            itemRole="menuitem"
            className="sel__list--menu"
            options={options}
            onPick={(o) => {
              const entry = entries.find((e) => e.value === o.value)
              if (entry) pick(entry)
            }}
          />
        ) : (
          <ConnectionSearch
            connections={connections}
            onPick={(source) => {
              close()
              onSelect(source)
            }}
          />
        )}
      </Menu>
      {adding && (
        <Suspense fallback={null}>
          <AddConnectionFlow
            onClose={() => setAdding(false)}
            onSaved={(saved) => {
              setAdding(false)
              onSelect(connectionSource(sourceKindOf(saved.config.kind), saved.id))
            }}
          />
        </Suspense>
      )}
    </div>
  )
}
