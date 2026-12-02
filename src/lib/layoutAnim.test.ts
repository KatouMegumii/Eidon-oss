import { describe, it, expect, beforeEach } from 'vitest'
import { beginLayoutAnim, endLayoutAnim, isLayoutAnimating, resetLayoutAnim } from './layoutAnim'

/**
 * 「正在跑一条改布局的动画」这条信号（用户 2026-11-10："所有的展开、收起动画都有点卡卡的"）。
 *
 * 它的唯一职责是**让 ResizeObserver 在动画期间不要驱动 React**：侧栏 / 产物栏 / 对话↔编辑区 /
 * 预览那几趟动的都是 width，每帧都要重排；而画布（`setScale`）与对话列宽（`setColumnWidth`）
 * 恰好各挂一个 RO，180ms 里会各跑十来次整树重渲染。信号开着时它们改走"命令式写样式 / 等结束再量"。
 *
 * 所以这里钉三件事：**计数**（叠两条动画时先结束的那条不能关掉信号）、**归零**（放干净才恢复观察）、
 * 以及**取消也要放**（少放一次就永远冻结那几个观察者）。
 */
beforeEach(() => resetLayoutAnim())

describe('layoutAnim（动画期间的观察者闸门）', () => {
  it('默认不在动画中', () => {
    expect(isLayoutAnimating()).toBe(false)
  })

  it('开始 / 结束成对出入', () => {
    beginLayoutAnim()
    expect(isLayoutAnimating()).toBe(true)
    endLayoutAnim()
    expect(isLayoutAnimating()).toBe(false)
  })

  it('叠两条动画时：先结束的那条不能把信号关掉（计数而不是布尔）', () => {
    beginLayoutAnim() // 比如"预览让位"
    beginLayoutAnim() // 叠上"对话整屏"
    endLayoutAnim()
    expect(isLayoutAnimating(), '还有一条在跑，观察者必须继续让位').toBe(true)
    endLayoutAnim()
    expect(isLayoutAnimating()).toBe(false)
  })

  it('多放一次不会溢出成负数（取消路径重复调用是安全的）', () => {
    endLayoutAnim()
    expect(isLayoutAnimating()).toBe(false)
    beginLayoutAnim()
    endLayoutAnim()
    endLayoutAnim()
    expect(isLayoutAnimating()).toBe(false)
    // 还能正常开下一趟
    beginLayoutAnim()
    expect(isLayoutAnimating()).toBe(true)
    endLayoutAnim()
  })
})
