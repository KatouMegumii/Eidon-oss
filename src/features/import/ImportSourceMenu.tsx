import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '../../components/controls/Button'
import { importSourceOptions, type ImportSource } from '../../lib/importSources'

/**
 * Actions dropdown for choosing an import method. Used by both the 新建数据集
 * action (topbar, Plus icon) and 重新导入 (topbar or row, RefreshCw icon) —
 * the source is picked FIRST, then the unified wizard opens with it.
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
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  return (
    <div
      className={
        variant === 'row' ? 'import-source-menu import-source-menu--row' : 'import-source-menu'
      }
      ref={ref}
    >
      {variant === 'row' ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-tooltip={tooltip}
          aria-label={ariaLabel}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {icon}
        </Button>
      ) : (
        <button
          type="button"
          className="topbar-icon-btn"
          data-tooltip={tooltip}
          aria-label={ariaLabel}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {icon}
        </button>
      )}
      {open && (
        <div className="import-source-menu__dropdown">
          {importSourceOptions().map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={!!s.disabled}
              onClick={() => {
                if (s.disabled) return
                setOpen(false)
                onSelect(s.id)
              }}
            >
              {s.icon}
              <span>{s.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
