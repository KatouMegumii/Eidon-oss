import { EDITOR_ACTIONS, defaultCombo, type KeybindingCombo } from '../editor/editorKeymap'

/**
 * 快捷键的**作用域注册表**。
 *
 * 用户 2026-10-10："我想要的快捷键，是独立一个大项，就跟个人、环境什么的一个级别的，然后下面有子项，
 * 去设置软件本体的（如果软件本体没有，就暂时留个位置）、ide、编辑页面的，然后每个都可以搜索，改键，
 * 然后能够在 ide / 编辑界面反显修改后的快捷键。"
 *
 * 于是：一个作用域 = 设置里的一个子项 = 一张可搜索、可改键的表。
 * 每一条 `ShortcutAction` 的 `id` 在作用域内唯一，存起来时拼成 `scope:id`。
 * `rebindable: false` 的条目（手势、方向键这类）**只列出来给人看** —— 摆一个按不动的铅笔更糟。
 */
export type ShortcutScope = 'app' | 'editor' | 'canvas'

export interface ShortcutAction {
  id: string
  label: string
  desc: string
  /** 平台默认键位（mac 用 ⌘ / win 用 Ctrl） */
  defaultCombo: KeybindingCombo
  /** 默认 true；手势（空格拖动 / 滚轮）与方向键家族是 false —— 列出来但不给改 */
  rebindable?: boolean
}

export interface ShortcutScopeSpec {
  scope: ShortcutScope
  title: string
  /** 侧栏子项与页头用的短名 */
  navLabel: string
  actions: ShortcutAction[]
}

const k = (key: string, over: Partial<KeybindingCombo> = {}): KeybindingCombo => ({
  key,
  mod: false,
  shift: false,
  alt: false,
  ...over,
})

/**
 * Eidon 本体（软件级）。
 *
 * 2026-10-10 用户定的规矩是"没有就留位置、**不要为了填满而编条目**" —— 所以这一档
 * 一直是空的。现在有了第一条真的：开/关 AI 助手（用户 2026-10-15 点名要的快捷键）。
 */
const APP_ACTIONS: ShortcutAction[] = [
  {
    id: 'toggle-agent',
    label: 'AI 助手',
    desc: '打开或收起 AI 助手浮窗。',
    defaultCombo: k('i', { mod: true }),
  },
]

/** SQL 编辑器：沿用 `EDITOR_ACTIONS` 的 id 与默认键（Monaco 那条路已经在用它们）。 */
const EDITOR_SHORTCUTS: ShortcutAction[] = EDITOR_ACTIONS.map((a) => ({
  id: a.id,
  label: a.label,
  desc: a.desc,
  defaultCombo: defaultCombo(a.id, false),
}))

/** 页面编辑器：与 `PageEditorPage.onKey` / `PageCanvas` 的手势一一对应。 */
const CANVAS_ACTIONS: ShortcutAction[] = [
  {
    id: 'save',
    label: '保存页面',
    desc: '保存当前页面的版面。',
    defaultCombo: k('s', { mod: true }),
  },
  { id: 'undo', label: '撤销', desc: '撤销上一次画布改动。', defaultCombo: k('z', { mod: true }) },
  {
    id: 'redo',
    label: '重做',
    desc: '恢复被撤销的画布改动。',
    defaultCombo: k('z', { mod: true, shift: true }),
  },
  {
    id: 'selectAll',
    label: '全选组件',
    desc: '选中本页所有组件。',
    defaultCombo: k('a', { mod: true }),
  },
  {
    id: 'duplicate',
    label: '复制组件',
    desc: '把选中的组件复制一份。',
    defaultCombo: k('d', { mod: true }),
  },
  {
    id: 'copy',
    label: '拷贝',
    desc: '把选中的组件放进剪贴板。',
    defaultCombo: k('c', { mod: true }),
  },
  {
    id: 'paste',
    label: '粘贴',
    desc: '把剪贴板里的组件贴到本页。',
    defaultCombo: k('v', { mod: true }),
  },
  { id: 'toolSelect', label: '选择工具', desc: '切到选择工具。', defaultCombo: k('v') },
  { id: 'toolHand', label: '平移工具', desc: '切到平移工具。', defaultCombo: k('h') },
  { id: 'delete', label: '删除组件', desc: '删除选中的组件。', defaultCombo: k('Delete') },
  // 组合（2026-10-13 补全）：默认键跟 Figma 一致（⌥⌘G / ⌥⌘J / ⌥⇧⌘G）。
  {
    id: 'group',
    label: '组合',
    desc: '把选中的组件收进一个新建的组合。',
    defaultCombo: k('g', { mod: true, alt: true }),
  },
  {
    id: 'regroup',
    label: '重新组合',
    desc: '把上一次取消组合的成员重新收成一个组合。',
    defaultCombo: k('j', { mod: true, alt: true }),
  },
  {
    id: 'ungroup',
    label: '取消组合',
    desc: '拆开选中的组合，成员回到原来的层级。',
    defaultCombo: k('g', { mod: true, alt: true, shift: true }),
  },
  {
    id: 'exitPreview',
    label: '退出预览 / 取消选中',
    desc: '预览时退出预览，编辑时清空选中。',
    defaultCombo: k('Escape'),
  },
  {
    id: 'nudge',
    label: '微调位置',
    desc: '方向键移动 1px，按住 Shift 移动 10px（网格布局下按列 / 行）。',
    defaultCombo: k('↑ ↓ ← →'),
    rebindable: false,
  },
  {
    id: 'pan',
    label: '平移画布',
    desc: '按住空格再拖动。',
    defaultCombo: k('Space'),
    rebindable: false,
  },
  {
    id: 'zoom',
    label: '缩放画布',
    desc: '按住 ⌘ / Ctrl 滚动滚轮；反向滚动缩小。',
    defaultCombo: k('滚轮', { mod: true }),
    rebindable: false,
  },
]

/** 页面编辑器可改键的动作 id（handler 里 `hit('duplicate')` 这类调用靠它类型安全）。 */
export type CanvasShortcutId =
  | 'save'
  | 'undo'
  | 'redo'
  | 'selectAll'
  | 'duplicate'
  | 'copy'
  | 'paste'
  | 'toolSelect'
  | 'toolHand'
  | 'delete'
  | 'group'
  | 'regroup'
  | 'ungroup'
  | 'exitPreview'
  | 'nudge'
  | 'pan'
  | 'zoom'

export const SHORTCUT_SCOPES: ShortcutScopeSpec[] = [
  {
    // 用户 2026-10-10 给了三个枚举值：Eidon / 代码编辑器 / 页面编辑器
    scope: 'app',
    title: 'Eidon',
    navLabel: 'Eidon',
    actions: APP_ACTIONS,
  },
  {
    scope: 'editor',
    title: '代码编辑器',
    navLabel: '代码编辑器',
    actions: EDITOR_SHORTCUTS,
  },
  {
    scope: 'canvas',
    title: '页面编辑器',
    navLabel: '页面编辑器',
    actions: CANVAS_ACTIONS,
  },
]

export function scopeSpec(scope: ShortcutScope): ShortcutScopeSpec {
  const found = SHORTCUT_SCOPES.find((s) => s.scope === scope)
  if (!found) throw new Error(`未知的快捷键作用域：${scope}`)
  return found
}

/** 存储键：`作用域:动作`（一个扁平 map 存所有作用域，见 `editorSettings`）。 */
export function shortcutKey(scope: ShortcutScope, id: string): string {
  return `${scope}:${id}`
}
