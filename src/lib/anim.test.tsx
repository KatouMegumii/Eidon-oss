import { StrictMode, useState } from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, act } from '@testing-library/react'
import { useCollapseAnim } from './anim'

/**
 * `useCollapseAnim`（侧栏「项目 → 会话」、产物栏图层树「组合 → 子层」共用那一份）。
 *
 * 钉的核心是**挂载不播**：应用入口把树包在 `StrictMode` 里，挂载时 effect 会连跑两次。
 * 原来的 `firstRender` 布尔被第一拍消费掉，第二拍就落进"开合"分支，于是**一挂载就从 0
 * 长到内容高**（用户 2026-11-09："从组件切图层的时候，会有动画，切过来的时候不应该有动画"）
 * —— 图层面板每次切页签都会重新挂载，所以哪个方向切都会播。
 * `CollapsibleSection` 2026-10-13 修过同一个坑，判据一样：**只有状态真的变了才播**。
 */

/** 一块 40 高的内容（jsdom 里 `scrollHeight` 恒为 0，这里只关心"有没有播"）。 */
function Probe({ open }: { open: boolean }) {
  const ref = useCollapseAnim(open)
  return (
    <div ref={ref} data-testid="box">
      <div style={{ height: 40 }} />
    </div>
  )
}

const spyAnimate = () => vi.spyOn(Element.prototype, 'animate')

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useCollapseAnim', () => {
  it('挂载不播动画 —— StrictMode 的双跑也不行', () => {
    const animate = spyAnimate()
    render(
      <StrictMode>
        <Probe open />
      </StrictMode>,
    )
    expect(animate).not.toHaveBeenCalled()
  })

  it('挂载就是收起态：也不播，直接落位', () => {
    const animate = spyAnimate()
    render(
      <StrictMode>
        <Probe open={false} />
      </StrictMode>,
    )
    expect(animate).not.toHaveBeenCalled()
  })

  it('真的开合才播（而且只播那一次）', () => {
    const animate = spyAnimate()
    function Host() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            展开
          </button>
          <Probe open={open} />
        </>
      )
    }
    const { getByRole } = render(
      <StrictMode>
        <Host />
      </StrictMode>,
    )
    expect(animate).not.toHaveBeenCalled()

    act(() => getByRole('button', { name: '展开' }).click())
    expect(animate).toHaveBeenCalledTimes(1)
  })
})
