import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 工作台平行控件冻结棘轮（2026-10-23，Batch 1）。
 *
 * 背景：`.dash` 在设计稿移植时自带了一套 `.icon-button` / `.button` 与原生
 * `<select>` / `<input>`，没有走 `components/controls` 的原语。这不是"忘了迁"，
 * 而是子产品边界还没定义（`docs/ENGINEERING.md` §4.4）——所以这一轮**不迁**，
 * 只把当前数量钉住：**只许变少，不许新增**。
 *
 * 2026-10-23 3.7 已收口：按钮 / select / input 全走 `IconButton` / `Button` / `Select` /
 * `Input` / `Range`；`iconButton` 仍计 20 是画布 `.icon-button` 密度类的 class 出现次数，
 * 这些按钮现在都由 `IconButton unstyled` 渲染，不再是手写 `<button>`。
 *
 * 口径：
 * - 只看 `src/products/canvas/*.tsx`（不含测试）；
 * - 先剥注释，避免注释里提到 `.icon-button` 被误算；
 * - `iconButton` 数的是源码里 `icon-button` 的出现次数（含模板字符串）；
 * - `button` / `select` 只数 `className` 里的**独立 token**（`icon-button` 不算 `button`）；
 * - 原生标签数 `<select` / `<input`。
 */

const DIR = resolve(process.cwd(), 'src/products/canvas')

type Counts = {
  iconButton: number
  button: number
  nativeSelect: number
  nativeInput: number
}

/** 当前冻结值。**只许调小**；迁移掉一处就把它减一。 */
const CAP: Counts = {
  // 2026-11-09：编辑器左栏那一份图层（连带 `LayerTools` 里两枚 icon-button）删掉 → 19 收成 18
  // 2026-11-10：组合面板标题行新增「解除组合」那枚（用户点名要 `grid-2x2-x`）→ 18 → 19；
  //   多选标题行又把那枚数字 tag 换成「组合」（`grid-2x2`）→ 19 → 20。
  //   两枚都和同一行的重命名 / 删除是同一个 `.icon-button` 配方，不能为了计数另写一套外观。
  // 2026-11-11：「尺寸预设」那枚图标触发器（`inspection-panel`）也挂这个密度类 → 20 → 21：
  //   它就是"同一行里的一枚图标按钮"，要跟旁边那把锁 30 见方、同一条 hover；另写一套正是用户
  //   上一轮点名的毛病（"这个按钮 hover 的样式怎么是自己造的？"）。
  iconButton: 21,
  // 2026-11-18：图表「数据」页签多了两枚并列的入口（新建维度 / 新建度量，计算字段用），
  //   用的就是右栏既有的 `.button` 配方（与「选择图片…」同一件），没有另写一套外观 →
  //   1 → 3。它们现在灰着（`disabled`）：计算字段还没接，按仓库规矩不装作能点。
  // 2026-11-19：字段列表改成通道下拉后，这两枚挪进了下拉底部（`.chart-pick__foot`），
  //   而下拉里一次只出现一枚（维度通道给「新建维度」、度量通道给「新建度量」）→ 3 → 2。
  //   同一套 `.button` 配方没变，只是不再同屏出现。
  // 2026-11-19 第二版：分组卡重做时把下拉底部那一条整个删了（场景很少、又占一块高度；
  //   计算字段仍未接）→ 2 → 1，只剩「选择图片…」那一枚。
  button: 1,
  nativeSelect: 0,
  nativeInput: 0,
}

function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => {
      const i = line.indexOf('//')
      return i >= 0 ? line.slice(0, i) : line
    })
    .join('\n')
}

function classNameValues(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{'([^']*)'\})/g)) {
    out.push(m[1] ?? m[2] ?? m[3] ?? '')
  }
  return out
}

function countControls(text: string): Counts {
  const clean = stripComments(text)
  const tokens = classNameValues(clean).join(' ').split(/\s+/).filter(Boolean)
  return {
    iconButton: (clean.match(/icon-button/g) ?? []).length,
    button: tokens.filter((t) => t === 'button').length,
    nativeSelect: (clean.match(/<select\b/g) ?? []).length,
    nativeInput: (clean.match(/<input\b/g) ?? []).length,
  }
}

const files = readdirSync(DIR).filter((f) => f.endsWith('.tsx') && !f.includes('.test.'))
const total = files
  .map((f) => countControls(readFileSync(join(DIR, f), 'utf8')))
  .reduce<Counts>(
    (acc, c) => ({
      iconButton: acc.iconButton + c.iconButton,
      button: acc.button + c.button,
      nativeSelect: acc.nativeSelect + c.nativeSelect,
      nativeInput: acc.nativeInput + c.nativeInput,
    }),
    { iconButton: 0, button: 0, nativeSelect: 0, nativeInput: 0 },
  )

describe('工作台平行控件 · 冻结棘轮', () => {
  it('计数只许变少（新增平行控件会红）', () => {
    const grown = (Object.keys(CAP) as Array<keyof Counts>)
      .filter((k) => total[k] > CAP[k])
      .map((k) => `${k}: ${total[k]} > ${CAP[k]}`)
    expect(
      grown,
      '工作台新增了平行控件。要么改用 components/controls 的原语，要么等子产品定义后再登记；不能悄悄长',
    ).toEqual([])
  })

  it('计数降了就把 CAP 调小（别留余量）', () => {
    const stale = (Object.keys(CAP) as Array<keyof Counts>)
      .filter((k) => total[k] < CAP[k])
      .map((k) => `${k}: ${total[k]} < ${CAP[k]}`)
    expect(stale, '已经迁掉/删掉了，把 CAP 改小，让棘轮收一格').toEqual([])
  })

  it('自检：三种 className 写法都能数到，注释不误算', () => {
    const sample = [
      '// 注释里的 icon-button 不算',
      '<button className="icon-button" />',
      '<button className={`icon-button active`} />',
      "<button className={'button'} />",
      '<select />',
      '<input />',
    ].join('\n')
    expect(countControls(sample)).toEqual({
      iconButton: 2,
      button: 1,
      nativeSelect: 1,
      nativeInput: 1,
    })
  })
})
