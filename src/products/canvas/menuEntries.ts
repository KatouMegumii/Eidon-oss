import type { CanvasMenuEntry } from './CanvasContextMenu'
import {
  DEFAULT_GUIDE_COLOR,
  GUIDE_COLORS,
  guideColor,
  type UserGuide,
} from '../../lib/pageEditor/userGuides'
import { groupOfSelection } from '../../lib/pageEditor/groups'
import type { PageNode } from '../../lib/pageLayoutApi'

/**
 * 画布右键菜单的条目（纯映射）。
 *
 * 2026-10-22 G8：这段原来是 `PageEditorPage` 里一个 106 行的 `useMemo` ——
 * 巨型组件里最典型的一类"脏"：**它只是若干标志位 → 菜单树**，没有副作用，
 * 却因为闭包在组件里既读不到、也测不了。抽成纯函数后：三个分支（命中参考线 /
 * 有选中 / 空右键）能各自单测，组件只剩一次调用。
 *
 * 唯一从闭包来的 `lastUngrouped.current.length` 改成参数 `lastUngroupedCount` ——
 * 纯函数不碰 ref。
 */
export interface MenuEntriesInput {
  /** 右键命中的参考线 id（为空 = 没命中）。 */
  guideId?: string | null
  guides: readonly UserGuide[]
  selection: string[]
  allLocked: boolean
  hasClipboard: boolean
  nodes: PageNode[]
  /** 上一次解组留下的成员数（决定「重新组合」能不能点）。 */
  lastUngroupedCount: number
}

export function buildMenuEntries({
  guideId,
  guides,
  selection,
  allLocked,
  hasClipboard,
  nodes,
  lastUngroupedCount,
}: MenuEntriesInput): CanvasMenuEntry[] {
  // 右键命中一条参考线：**平铺四项**（没有「网格和参考线 ›」这层壳）——
  // 添加两条 + 颜色 + 删除（用户 2026-10-13 给的截图）。
  if (guideId) {
    const target = guides.find((g) => g.id === guideId)
    return [
      { kind: 'item', id: 'guide-v', label: '添加垂直参考线' },
      { kind: 'item', id: 'guide-h', label: '添加水平参考线' },
      {
        kind: 'item',
        id: 'guide-color',
        label: '颜色',
        submenu: [
          {
            kind: 'swatches',
            id: 'guide-color',
            label: '颜色',
            colors: GUIDE_COLORS,
            value: target ? guideColor(target) : DEFAULT_GUIDE_COLOR,
          },
        ],
      },
      { kind: 'item', id: 'guide-clear', label: '删除' },
    ]
  }
  if (selection.length > 0) {
    return [
      { kind: 'item', id: 'cut', label: '剪切', shortcut: '⌘X', disabled: allLocked },
      { kind: 'item', id: 'copy', label: '复制', shortcut: '⌘C' },
      { kind: 'item', id: 'paste', label: '粘贴', shortcut: '⌘V', disabled: !hasClipboard },
      { kind: 'divider' },
      {
        kind: 'item',
        id: 'group',
        label: '组合',
        // 2026-10-13 补全：`PageNode` 有了 `group_id`（组合自己是一枚 `kind='group'` 的
        // 节点），三条从此是真动作 —— 能不能点按当前选中集算：
        // 「组合」要 ≥2 枚（一枚成组没意义）；「取消组合」要选中集同属一个组合；
        // 「重新组合」要有上一回解组的成员（或选中的 ≥2 枚）。
        submenu: [
          {
            kind: 'item',
            id: 'group',
            label: '组合',
            shortcut: '⌥⌘G',
            disabled: selection.length < 2,
          },
          {
            kind: 'item',
            id: 'regroup',
            label: '重新组合',
            shortcut: '⌥⌘J',
            disabled: selection.length < 2 && lastUngroupedCount < 2,
          },
          { kind: 'divider' },
          {
            kind: 'item',
            id: 'ungroup',
            label: '取消组合',
            shortcut: '⌥⇧⌘G',
            disabled: !groupOfSelection(nodes, selection),
          },
        ],
      },
      {
        kind: 'item',
        id: 'front',
        label: '置于顶层',
        submenu: [
          { kind: 'item', id: 'front', label: '置于顶层', shortcut: '⇧⌘F' },
          { kind: 'item', id: 'forward', label: '前移一层', shortcut: '⌥⇧⌘F' },
        ],
      },
      {
        kind: 'item',
        id: 'back',
        label: '置于底层',
        submenu: [
          { kind: 'item', id: 'back', label: '置于底层', shortcut: '⇧⌘B' },
          { kind: 'item', id: 'backward', label: '后移一层', shortcut: '⌥⇧⌘B' },
        ],
      },
      { kind: 'item', id: 'lock', label: allLocked ? '解锁' : '锁定' },
    ]
  }
  return [
    // 没选中组件：剪切 / 复制无从下手 → 灰；粘贴不挑选区（只挑剪贴板里有没有东西）
    { kind: 'item', id: 'cut', label: '剪切', shortcut: '⌘X', disabled: true },
    { kind: 'item', id: 'copy', label: '复制', shortcut: '⌘C', disabled: true },
    { kind: 'item', id: 'paste', label: '粘贴', shortcut: '⌘V', disabled: !hasClipboard },
    { kind: 'divider' },
    {
      kind: 'item',
      id: 'guides',
      label: '网格和参考线',
      submenu: [
        { kind: 'item', id: 'guide-v', label: '添加垂直参考线' },
        { kind: 'item', id: 'guide-h', label: '添加水平参考线' },
        // 只有**右键命中了某条参考线**才可删（删它这一条）—— 空右键是灰的，
        // 不会把全部参考线一次清掉（用户 2026-10-13）
        { kind: 'item', id: 'guide-clear', label: '删除', disabled: !guideId },
      ],
    },
  ]
}
