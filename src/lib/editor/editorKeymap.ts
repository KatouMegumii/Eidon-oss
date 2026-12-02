/** Editor actions + platform-aware default keybindings (mac = Cmd, win = Ctrl). */

export type EditorActionId =
  | 'save'
  | 'run'
  | 'undo'
  | 'redo'
  | 'find'
  | 'replace'
  | 'comment'
  | 'format'
  | 'toggleWordWrap'
  | 'toggleMinimap'
  | 'moveLineUp'
  | 'moveLineDown'
  | 'duplicateLine'
  | 'deleteLine'
  | 'selectAllOccurrences'
  | 'fold'
  | 'unfold'
  | 'gotoLine'
  | 'toggleBracketMatching'

/** A normalized key combo. `mod` = Cmd on macOS / Ctrl on Windows. */
export interface KeybindingCombo {
  key: string
  mod: boolean
  shift: boolean
  alt: boolean
}

/** Labels + descriptions + defaults for the settings UI (edited in SettingsPage). */
export const EDITOR_ACTIONS: { id: EditorActionId; label: string; desc: string }[] = [
  { id: 'save', label: '保存', desc: '保存当前编辑器内容。' },
  { id: 'run', label: '运行', desc: '运行当前 SQL 查询。' },
  { id: 'undo', label: '撤销', desc: '撤销上一次编辑。' },
  { id: 'redo', label: '恢复（重做）', desc: '恢复用「撤销」撤销的编辑。' },
  { id: 'find', label: '搜索', desc: '在编辑器中搜索关键词。' },
  { id: 'replace', label: '替换', desc: '在编辑器中查找并替换。' },
  { id: 'comment', label: '注释 / 取消注释', desc: '注释或取消注释当前行。' },
  { id: 'format', label: '格式化', desc: '格式化当前 SQL。' },
  { id: 'toggleWordWrap', label: '切换自动换行', desc: '切换长行自动换行。' },
  { id: 'toggleMinimap', label: '切换小地图', desc: '切换右侧小地图。' },
  { id: 'moveLineUp', label: '上移当前行', desc: '将当前行上移。' },
  { id: 'moveLineDown', label: '下移当前行', desc: '将当前行下移。' },
  { id: 'duplicateLine', label: '复制当前行', desc: '复制当前行到下方。' },
  { id: 'deleteLine', label: '删除当前行', desc: '删除当前行。' },
  { id: 'selectAllOccurrences', label: '全选匹配', desc: '选中所有匹配文本。' },
  { id: 'fold', label: '折叠', desc: '折叠当前代码块。' },
  { id: 'unfold', label: '展开', desc: '展开当前代码块。' },
  { id: 'gotoLine', label: '跳转到行', desc: '跳转到指定行。' },
  { id: 'toggleBracketMatching', label: '括号匹配', desc: '切换括号匹配高亮。' },
]

/** Platform-appropriate default combo for an action. */
export function defaultCombo(action: EditorActionId, mac: boolean): KeybindingCombo {
  const m = (key: string, shift = false, alt = false): KeybindingCombo => ({
    key,
    mod: true,
    shift,
    alt,
  })
  const plain = (key: string, shift = false, alt = false): KeybindingCombo => ({
    key,
    mod: false,
    shift,
    alt,
  })
  switch (action) {
    case 'save':
      return m('s')
    case 'run':
      return m('Enter')
    case 'undo':
      return m('z')
    case 'redo':
      // mac: Cmd+Shift+Z; win: Ctrl+Y (the user's list uses Ctrl+Y)
      return mac ? m('z', true) : m('y')
    case 'find':
      return m('f')
    case 'replace':
      // mac 上 Cmd+H 是系统「隐藏窗口」,必须避开 → Cmd+Option+F; win 用 Ctrl+H
      return mac ? m('f', false, true) : m('h')
    case 'comment':
      return m('/')
    case 'format':
      return plain('f', true, true) // Shift+Alt+F (VS Code)
    case 'toggleWordWrap':
      return m('w', true)
    case 'toggleMinimap':
      return plain('M')
    case 'moveLineUp':
      return plain('ArrowUp', false, true)
    case 'moveLineDown':
      return plain('ArrowDown', false, true)
    case 'duplicateLine':
      return plain('ArrowUp', true, true)
    case 'deleteLine':
      return m('k', true)
    case 'selectAllOccurrences':
      return m('l', true)
    case 'fold':
      return m('[')
    case 'unfold':
      return m(']')
    case 'gotoLine':
      return m('g')
    case 'toggleBracketMatching':
      return m('b', false, true)
  }
}
