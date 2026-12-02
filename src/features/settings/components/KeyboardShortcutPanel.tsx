import { Fragment, useMemo, useRef, useState } from 'react'
import { Pencil, RotateCcw, Search, Trash2, X } from 'lucide-react'
import {
  useEditorSettings,
  resolveShortcut,
  type KeybindingCombo,
} from '../../../lib/editor/editorSettings'
import { scopeSpec, type ShortcutAction, type ShortcutScope } from '../../../lib/shortcuts/registry'
import { isMac } from '../../../lib/platform'

// Modifier-only keydowns (e.g. pressing ⌘/Ctrl alone) must be ignored while
// recording — otherwise the FIRST press gets captured as the whole combo
// instead of waiting for the real key that follows.
const MODIFIER_KEYS = new Set([
  'Meta',
  'Control',
  'Alt',
  'Shift',
  'CapsLock',
  'AltGraph',
  'NumLock',
  'OS',
  'Fn',
  'Super',
])

function normalKey(key: string): string {
  return key.length === 1 ? key.toLowerCase() : key
}
function captureCombo(e: KeyboardEvent, mac: boolean): KeybindingCombo {
  return {
    key: normalKey(e.key),
    mod: mac ? e.metaKey : e.ctrlKey,
    shift: e.shiftKey,
    alt: e.altKey,
  }
}

/** The combo as an ordered list of boxed labels (mods first, then the key). */
function comboLabels(combo: KeybindingCombo, mac: boolean): string[] {
  const parts: string[] = []
  if (combo.mod) parts.push(mac ? '⌘' : 'Ctrl')
  if (combo.shift) parts.push(mac ? '⇧' : 'Shift')
  if (combo.alt) parts.push(mac ? '⌥' : 'Alt')
  parts.push(combo.key.length === 1 ? combo.key.toUpperCase() : combo.key)
  return parts
}

function Keycap({
  combo,
  mac,
  recording,
}: {
  combo: KeybindingCombo
  mac: boolean
  recording: boolean
}) {
  if (recording) {
    return <span className="kb-keycap kb-keycap--recording">请按组合键…</span>
  }
  const keys = comboLabels(combo, mac)
  return (
    <span className="kb-combo">
      {keys.map((k, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="kb-plus">+</span>}
          <span className="kb-key">{k}</span>
        </Fragment>
      ))}
    </span>
  )
}

/**
 * KeyboardShortcutPanel — 设置里「快捷键」下的**一个作用域**（Eidon / 代码编辑器 / 页面编辑器）。
 *
 * 用户 2026-10-10："我想要的快捷键，是独立一个大项，就跟个人、环境什么的一个级别的，然后下面有子项……
 * 每个都可以搜索，改键，然后能够在 ide / 编辑界面反显修改后的快捷键。"
 *
 * 于是这个面板只认 `scope`：动作清单来自注册表（`lib/shortcuts/registry.ts`），改键写进
 * `editorSettings.keybindings`（键是 `作用域:动作`）。**真正干活的 handler 也走同一份解析**
 * （`resolveShortcut`），所以改完键当场生效，不是只改了个显示。
 */
export function KeyboardShortcutPanel({ scope }: { scope: ShortcutScope }) {
  const mac = isMac
  const s = useEditorSettings()
  const spec = scopeSpec(scope)
  const [recording, setRecording] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const recorderRef = useRef<(() => void) | null>(null)

  const stopRecording = () => {
    setRecording(null)
    recorderRef.current?.()
    recorderRef.current = null
  }
  const startRecord = (action: ShortcutAction) => {
    if (action.rebindable === false) return
    if (recording === action.id) {
      stopRecording()
      return
    }
    stopRecording()
    setRecording(action.id)
    // Attach on the next tick so the current keydown (which may have been a
    // click, or a repeat) doesn't immediately re-trigger.
    setTimeout(() => {
      const onKey = (e: KeyboardEvent) => {
        // Ignore a lone modifier press — wait for the real key so a chord
        // like ⌘K isn't recorded as just ⌘.
        if (MODIFIER_KEYS.has(e.key)) return
        e.preventDefault()
        e.stopPropagation()
        if (e.key === 'Escape') {
          stopRecording()
          return
        }
        s.setShortcut(scope, action.id, captureCombo(e, mac))
        stopRecording()
      }
      window.addEventListener('keydown', onKey, true)
      recorderRef.current = () => window.removeEventListener('keydown', onKey, true)
    }, 0)
  }

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return spec.actions
    return spec.actions.filter(
      (a) => a.label.toLowerCase().includes(q) || a.desc.toLowerCase().includes(q),
    )
  }, [query, spec.actions])

  const changed = spec.actions.filter((a) => s.keybindings[`${scope}:${a.id}`]).length

  return (
    <div className="kb-root">
      <div className="kb-search">
        <Search size={15} className="kb-search__icon" />
        <input
          className="kb-search__input"
          placeholder={`搜索${spec.title}快捷键`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button
            type="button"
            className="kb-search__clear"
            onClick={() => setQuery('')}
            aria-label="清除搜索"
          >
            <X size={13} />
          </button>
        )}
      </div>

      <div className="kb-toolbar">
        <p className="kb-legend">
          {mac
            ? '⌘ = Command · ⇧ = Shift · ⌥ = Option（点击铅笔后按下新组合键）'
            : 'Ctrl + Shift + Alt（配合字母/功能键）'}
        </p>
        {changed > 0 && (
          <button
            type="button"
            className="kb-icon-btn kb-icon-btn--toolbar"
            onClick={() => s.resetScope(scope)}
            title={`恢复${spec.title}的全部默认键`}
            aria-label={`恢复${spec.title}的全部默认键`}
          >
            <RotateCcw size={15} />
          </button>
        )}
      </div>

      {rows.length > 0 ? (
        <div className="kb-list">
          {rows.map((a) => {
            const combo = resolveShortcut(scope, a.id, s.keybindings, mac)
            const rebindable = a.rebindable !== false
            return (
              <div className="kb-row" key={a.id}>
                <div className="kb-row__labels">
                  <span className="kb-row__title">{a.label}</span>
                  <span className="kb-row__desc">{a.desc}</span>
                </div>
                <div className="kb-row__right">
                  <Keycap combo={combo} mac={mac} recording={recording === a.id} />
                  {rebindable && (
                    <div className="kb-row__actions">
                      <button
                        type="button"
                        className="kb-icon-btn"
                        onClick={() => startRecord(a)}
                        title="改键"
                        aria-label={`改键 ${a.label}`}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        type="button"
                        className="kb-icon-btn"
                        onClick={() => s.resetShortcut(scope, a.id)}
                        title="恢复默认"
                        aria-label={`恢复默认 ${a.label}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      ) : query ? (
        <p className="kb-empty">没有匹配的快捷键。</p>
      ) : (
        // Eidon 本体这类"目前还没有"的作用域：**留位置**，但别写一段解释
        // （用户 2026-10-10 明确说"如果软件本体没有，就暂时留个位置"）。
        <p className="kb-empty">暂时没有可设置的快捷键。</p>
      )}
    </div>
  )
}
