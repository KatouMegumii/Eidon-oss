import { describe, it, expect } from 'vitest'
import { buildMenuEntries, type MenuEntriesInput } from './menuEntries'
import type { CanvasMenuEntry } from './CanvasContextMenu'
import type { PageNode } from '../../lib/pageLayoutApi'

/**
 * 画布右键菜单的三个分支（2026-10-22 从 `PageEditorPage` 抽出的纯函数）。
 *
 * 抽出来之前这三条分支只能通过页面级测试间接覆盖 —— 而它们决定的是"哪些项能点"，
 * 正是最容易在改动里悄悄退化的地方（灰错一项，用户点不动才发现）。
 */
const base: MenuEntriesInput = {
  guideId: null,
  guides: [],
  selection: [],
  allLocked: false,
  hasClipboard: false,
  nodes: [],
  lastUngroupedCount: 0,
}

type Item = Extract<CanvasMenuEntry, { kind: 'item' }>
const ids = (entries: CanvasMenuEntry[]) =>
  entries.flatMap((e) => (e.kind === 'item' ? [e.id] : []))
const item = (entries: CanvasMenuEntry[], id: string) =>
  entries.find((e) => e.kind === 'item' && e.id === id) as Item | undefined

describe('右键菜单 · 空右键（没选中、没命中参考线）', () => {
  it('剪切/复制是灰的，粘贴看剪贴板', () => {
    const entries = buildMenuEntries(base)
    expect(ids(entries)).toEqual(['cut', 'copy', 'paste', 'guides'])
    expect(item(entries, 'cut')!.disabled).toBe(true)
    expect(item(entries, 'copy')!.disabled).toBe(true)
    expect(item(entries, 'paste')!.disabled).toBe(true)

    const withClipboard = buildMenuEntries({ ...base, hasClipboard: true })
    expect(item(withClipboard, 'paste')!.disabled).toBe(false)
  })

  it('「删除参考线」在空右键时是灰的（不会一次清掉全部参考线）', () => {
    const guides = buildMenuEntries(base)
    const sub = item(guides, 'guides')!.submenu!
    expect(item(sub, 'guide-clear')!.disabled).toBe(true)
  })
})

describe('右键菜单 · 命中一条参考线', () => {
  it('平铺四项（没有「网格和参考线」那层壳），颜色给当前值', () => {
    const entries = buildMenuEntries({
      ...base,
      guideId: 'g1',
      guides: [
        {
          id: 'g1',
          axis: 'x',
          position: 100,
          color: '#ff0000',
        } as never,
      ],
    })
    expect(ids(entries)).toEqual(['guide-v', 'guide-h', 'guide-color', 'guide-clear'])
    const color = item(entries, 'guide-color')!
    const swatches = color.submenu![0]
    expect(swatches.kind).toBe('swatches')
    if (swatches.kind === 'swatches') expect(swatches.value).toBe('#ff0000')
  })
})

describe('右键菜单 · 有选中', () => {
  it('组合 / 重新组合按选中数与上次解组数决定能不能点', () => {
    const one = buildMenuEntries({ ...base, selection: ['n1'] })
    const sub1 = item(one, 'group')!.submenu!
    expect(item(sub1, 'group')!.disabled).toBe(true) // 一枚成组没意义
    expect(item(sub1, 'regroup')!.disabled).toBe(true)
    expect(item(sub1, 'ungroup')!.disabled).toBe(true) // 没选中组合

    const two = buildMenuEntries({ ...base, selection: ['n1', 'n2'] })
    const sub2 = item(two, 'group')!.submenu!
    expect(item(sub2, 'group')!.disabled).toBe(false)
  })

  it('全部锁定时「剪切」灰；锁定项文案变「解锁」', () => {
    const locked = buildMenuEntries({ ...base, selection: ['n1', 'n2'], allLocked: true })
    expect(item(locked, 'cut')!.disabled).toBe(true)
    expect(item(locked, 'lock')!.label).toBe('解锁')

    const unlocked = buildMenuEntries({ ...base, selection: ['n1', 'n2'] })
    expect(item(unlocked, 'lock')!.label).toBe('锁定')
  })

  it('选中集同属一个组合时「取消组合」可点', () => {
    const nodes = [
      { id: 'g1', kind: 'group', group_id: null },
      { id: 'n1', kind: 'text', group_id: 'g1' },
      { id: 'n2', kind: 'text', group_id: 'g1' },
    ] as unknown as PageNode[]
    const entries = buildMenuEntries({ ...base, selection: ['n1', 'n2'], nodes })
    const sub = item(entries, 'group')!.submenu!
    expect(item(sub, 'ungroup')!.disabled).toBe(false)
  })
})
