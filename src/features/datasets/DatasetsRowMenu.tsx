import { useRef, useState } from 'react'
import { Archive, ExternalLink, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { Menu } from '../../components/controls/Menu'
import { MenuRows, type MenuOption } from '../../components/controls/MenuRows'

const OPTIONS: MenuOption[] = [
  { value: 'open', label: '打开', icon: <ExternalLink size={14} /> },
  { value: 'rename', label: '重命名', icon: <Pencil size={14} /> },
  { value: 'archive', label: '归档', icon: <Archive size={14} /> },
  { value: 'delete', label: '删除', icon: <Trash2 size={14} />, dividerBefore: true },
]

/** 数据集行末的 ⋯：打开 / 重命名 / 归档 / 删除。 */
export function DatasetsRowMenu({
  name,
  onOpen,
  onRename,
  onArchive,
  onDelete,
}: {
  name: string
  onOpen: () => void
  onRename: () => void
  onArchive: () => void
  onDelete: () => void
}) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const pick = (option: MenuOption) => {
    setOpen(false)
    if (option.value === 'open') onOpen()
    else if (option.value === 'rename') onRename()
    else if (option.value === 'archive') onArchive()
    else if (option.value === 'delete') onDelete()
  }
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="topbar-icon-btn dataset-table__menu"
        data-tooltip="更多操作"
        aria-label={`${name} 的操作`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation()
          setOpen((v) => !v)
        }}
      >
        <MoreHorizontal size={16} />
      </button>
      <Menu
        anchor={anchor}
        open={open}
        onClose={() => setOpen(false)}
        className="sel__pop"
        align="end"
        role="menu"
        ariaLabel={`${name} 的操作`}
      >
        <MenuRows itemRole="menuitem" className="sel__list--menu" options={OPTIONS} onPick={pick} />
      </Menu>
    </>
  )
}
