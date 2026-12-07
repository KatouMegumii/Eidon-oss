import { lazy, Suspense, useRef, useState } from 'react'
import { ChevronLeft, Plus } from 'lucide-react'
import { Button } from '../../components/controls/Button'
import { Menu } from '../../components/controls/Menu'
import { MenuRows, type MenuOption } from '../../components/controls/MenuRows'
import { sourceKindOf } from '../../lib/dataConnectionApi'
import { connectionSource, type ImportSource } from '../../lib/importSources'
import {
  useImportSourceEntries,
  type ImportEntry,
  type ImportEntrySource,
} from './useImportSourceEntries'

/** 「添加连接…」用设置里那套先选类型 → 表单（S2）：打开时才加载。 */
// `@__PURE__`：模块顶层的 `lazy()` 调用算副作用，不标的话启动时经 `features/import` 的入口
// 引到这个文件，就会把它连同 Menu / 浮层 / 品牌图标整串留在首屏包里（`pnpm size`）。
const AddConnectionFlow = /* @__PURE__ */ lazy(() =>
  import('../settings/index').then((m) => ({ default: m.AddConnectionFlow })),
)

/**
 * 选导入来源的下拉（新建数据集 / 重新导入共用）。
 *
 * 一级只列**方式**（本地文件 / 粘贴 / SQL 查询 / HTTP 接口 / 复合数据集）；
 * SQL / HTTP 有多个来源时，在同一个面板里换一页选（数据库 / MCP、HTTP API / 插件来源）。
 * 连接实例不占一级行，菜单不随连接数变长。
 */
export function ImportSourceMenu({
  icon = <Plus size={16} />,
  tooltip = '新建数据集',
  ariaLabel = '新建数据集',
  variant = 'topbar',
  mode = 'create',
  onSelect,
}: {
  icon?: React.ReactNode
  tooltip?: string
  ariaLabel?: string
  variant?: 'topbar' | 'row'
  /** 重新导入：把「复合数据集」拿掉 —— 它只会新建数据集，不会给原数据集加版本。 */
  mode?: 'create' | 'reimport'
  onSelect: (source: ImportSource) => void
}) {
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [pane, setPane] = useState<{ label: string; sources: ImportEntrySource[] } | null>(null)
  const anchor = useRef<HTMLButtonElement>(null)
  const { entries: allEntries } = useImportSourceEntries()
  const entries =
    mode === 'reimport' ? allEntries.filter((e) => e.value !== 'composite') : allEntries

  const close = () => {
    setOpen(false)
    setPane(null)
  }
  const pick = (entry: ImportEntry) => {
    if (entry.disabled) return
    if (entry.action.kind === 'sources') {
      setPane({ label: entry.label, sources: entry.action.sources })
      return
    }
    close()
    if (entry.action.kind === 'add') setAdding(true)
    else onSelect(entry.action.source)
  }

  const options: MenuOption[] = pane
    ? [
        { value: '__back', label: '返回', icon: <ChevronLeft size={14} /> },
        ...pane.sources.map((s) => ({ value: s.id, label: s.label, icon: s.icon })),
      ]
    : entries.map(({ value, label, hint, icon: itemIcon, disabled, dividerBefore }) => ({
        value,
        label,
        hint,
        icon: itemIcon,
        disabled,
        dividerBefore,
      }))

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
          if (!pane) return false
          setPane(null)
          return true
        }}
        className="import-source-menu__panel"
        align="end"
        role="menu"
        ariaLabel={pane?.label ?? ariaLabel}
      >
        <MenuRows
          itemRole="menuitem"
          className="sel__list--menu"
          options={options}
          onPick={(o) => {
            if (pane) {
              if (o.value === '__back') setPane(null)
              else {
                const source = pane.sources.find((s) => s.id === o.value)
                if (source) {
                  close()
                  onSelect(source.id)
                }
              }
              return
            }
            const entry = entries.find((e) => e.value === o.value)
            if (entry) pick(entry)
          }}
        />
      </Menu>
      {adding && (
        <Suspense fallback={null}>
          <AddConnectionFlow
            onClose={() => setAdding(false)}
            onSaved={(saved) => {
              setAdding(false)
              // 存好就直接进它那一类向导，并预选刚存的连接。
              const kind = sourceKindOf(saved.config.kind)
              onSelect(connectionSource(kind, saved.id))
            }}
          />
        </Suspense>
      )}
    </div>
  )
}
