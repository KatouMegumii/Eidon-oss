import { importSourceOptions, type ImportSource } from '../../lib/importSources'
import { Modal } from '../../components/modals/Modal'

/**
 * Empty-state source picker: a modal card grid offering 本地文件 / 粘贴数据 /
 * 已注册的连接器 / 复合 — the same options as the topbar actions dropdown, but
 * surfaced as a primary CTA inside the empty page so new users pick the
 * import method right where they are.
 */
export function ImportSourcePicker({
  onSelect,
  onClose,
}: {
  onSelect: (source: ImportSource) => void
  onClose: () => void
}) {
  return (
    <Modal title="选择数据来源" className="modal--source-picker" onClose={onClose}>
      <div className="source-picker__grid">
        {importSourceOptions().map((s) => (
          <button
            key={s.id}
            type="button"
            className="source-picker__card"
            disabled={!!s.disabled}
            onClick={() => {
              if (s.disabled) return
              onClose()
              onSelect(s.id)
            }}
          >
            <span className="source-picker__icon">{s.icon}</span>
            <span className="source-picker__label">{s.label}</span>
            {s.disabled && <span className="source-picker__gate">后续开放</span>}
          </button>
        ))}
      </div>
    </Modal>
  )
}
