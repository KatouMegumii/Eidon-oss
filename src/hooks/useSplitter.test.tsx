import { render, fireEvent, screen } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useSplitter } from './useSplitter'

/**
 * 分隔条原语（2026-10-22 补：`useSplitter` 此前没有测试，而它是 `.splitbar` 的驱动）。
 *
 * 文件头写着"轴向语义唯一一份"—— 这条正是它的存在理由：复合数据集那屏原来有两套几乎逐字
 * 相同的 handler，键盘分支各写一遍，改一处漏一处就"上下两条手感不一样"。
 *
 * 所以这里按**轴向语义**钉：
 * - `row`（上下）：ArrowUp 变大、ArrowDown 变小；Home 回 `homeValue`、End 到 `min`；
 * - `col`（左右）：ArrowLeft 变大、ArrowRight 变小；
 * - `invert`（条在右边缘）：方向整体反过来；
 * - 拖动：向上/向左拖变大（`startValue - delta`），拖动期间锁 body、松手解锁。
 */
function Probe({
  axis = 'row',
  value = 200,
  min = 100,
  homeValue = 400,
  step = 8,
  invert = false,
  coalesce = false,
  onChange,
  onDraggingChange,
}: {
  axis?: 'row' | 'col'
  value?: number
  min?: number
  homeValue?: number
  step?: number
  invert?: boolean
  coalesce?: boolean
  onChange: (n: number) => void
  onDraggingChange: (d: boolean) => void
}) {
  const h = useSplitter({
    axis,
    value,
    onChange,
    min,
    homeValue,
    step,
    onDraggingChange,
    invert,
    coalesce,
  })
  return <div data-testid="bar" {...h} />
}

describe('useSplitter — 分隔条原语', () => {
  beforeEach(() => {
    document.body.className = ''
  })

  describe('键盘（row：上下）', () => {
    it('ArrowUp 变大 / ArrowDown 变小', () => {
      const onChange = vi.fn()
      render(<Probe onChange={onChange} onDraggingChange={vi.fn()} />)
      fireEvent.keyDown(screen.getByTestId('bar'), { key: 'ArrowUp' })
      expect(onChange).toHaveBeenLastCalledWith(208)
      fireEvent.keyDown(screen.getByTestId('bar'), { key: 'ArrowDown' })
      expect(onChange).toHaveBeenLastCalledWith(192)
    })

    it('Home 回 homeValue / End 到 min', () => {
      const onChange = vi.fn()
      render(<Probe onChange={onChange} onDraggingChange={vi.fn()} />)
      fireEvent.keyDown(screen.getByTestId('bar'), { key: 'Home' })
      expect(onChange).toHaveBeenLastCalledWith(400)
      fireEvent.keyDown(screen.getByTestId('bar'), { key: 'End' })
      expect(onChange).toHaveBeenLastCalledWith(100)
    })

    it('别的键不动（也不 preventDefault）', () => {
      const onChange = vi.fn()
      render(<Probe onChange={onChange} onDraggingChange={vi.fn()} />)
      const ok = fireEvent.keyDown(screen.getByTestId('bar'), { key: 'a' })
      expect(onChange).not.toHaveBeenCalled()
      expect(ok).toBe(true) // 没被拦
    })
  })

  describe('键盘（col：左右）', () => {
    it('ArrowLeft 变大 / ArrowRight 变小', () => {
      const onChange = vi.fn()
      render(<Probe axis="col" onChange={onChange} onDraggingChange={vi.fn()} />)
      fireEvent.keyDown(screen.getByTestId('bar'), { key: 'ArrowLeft' })
      expect(onChange).toHaveBeenLastCalledWith(208)
      fireEvent.keyDown(screen.getByTestId('bar'), { key: 'ArrowRight' })
      expect(onChange).toHaveBeenLastCalledWith(192)
    })
  })

  describe('invert（条在自己那一栏的右边缘）', () => {
    it('方向整体反过来', () => {
      const onChange = vi.fn()
      render(<Probe invert onChange={onChange} onDraggingChange={vi.fn()} />)
      // row + invert：ArrowDown 变大、ArrowUp 变小
      fireEvent.keyDown(screen.getByTestId('bar'), { key: 'ArrowDown' })
      expect(onChange).toHaveBeenLastCalledWith(208)
      fireEvent.keyDown(screen.getByTestId('bar'), { key: 'ArrowUp' })
      expect(onChange).toHaveBeenLastCalledWith(192)
    })
  })

  describe('拖动', () => {
    it('向上拖变大（startValue - delta），并且按下就拦默认行为', () => {
      const onChange = vi.fn()
      render(<Probe onChange={onChange} onDraggingChange={vi.fn()} />)
      const bar = screen.getByTestId('bar')
      const down = fireEvent.pointerDown(bar, { clientY: 300, pointerId: 1 })
      expect(down).toBe(false) // defaultPrevented
      fireEvent.pointerMove(bar, { clientY: 280 }) // 往上 20px
      expect(onChange).toHaveBeenLastCalledWith(220)
    })

    it('拖动期间给 body 上锁、松手解锁', () => {
      const onDraggingChange = vi.fn()
      render(<Probe onChange={vi.fn()} onDraggingChange={onDraggingChange} />)
      const bar = screen.getByTestId('bar')
      fireEvent.pointerDown(bar, { clientY: 300, pointerId: 1 })
      expect(document.body.className).toContain('is-dragging-row')
      expect(onDraggingChange).toHaveBeenLastCalledWith(true)
      fireEvent.pointerUp(bar)
      expect(document.body.className).not.toContain('is-dragging-row')
      expect(onDraggingChange).toHaveBeenLastCalledWith(false)
    })

    it('没按下就移动不会改值（不会误触）', () => {
      const onChange = vi.fn()
      render(<Probe onChange={onChange} onDraggingChange={vi.fn()} />)
      fireEvent.pointerMove(screen.getByTestId('bar'), { clientY: 100 })
      expect(onChange).not.toHaveBeenCalled()
    })
  })

  it('拖动与键盘走**同一个** onChange（不会出现"拖是一种边界、键盘是另一种"）', () => {
    const onChange = vi.fn()
    render(<Probe onChange={onChange} onDraggingChange={vi.fn()} />)
    const bar = screen.getByTestId('bar')
    fireEvent.keyDown(bar, { key: 'ArrowUp' })
    fireEvent.pointerDown(bar, { clientY: 300, pointerId: 1 })
    fireEvent.pointerMove(bar, { clientY: 292 })
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(onChange.mock.calls[0][0]).toBe(208)
    expect(onChange.mock.calls[1][0]).toBe(208)
  })
})

/**
 * `coalesce`：一帧最多一次 `onChange`（2026-11-03）。
 *
 * 用户报"拖动不跟手、比鼠标慢"：指针一秒能发 100+ 个 pointermove，而调用方往往要重渲染
 * 一整块面板（数据洞察就是这样）。默认关（既有调用点与上面那些同步断言不受影响），
 * 需要节流的调用方打开。这里钉两件事：**中途不逐事件调**、**松手补最后一帧**。
 */
describe('coalesce — 一帧一次', () => {
  it('pointermove 不立刻回调，到帧才回一次；松手把最后一帧补上', () => {
    const frames: FrameRequestCallback[] = []
    const raf = vi
      .spyOn(globalThis, 'requestAnimationFrame')
      .mockImplementation((cb: FrameRequestCallback) => {
        frames.push(cb)
        return frames.length
      })
    const cancel = vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {})
    const onChange = vi.fn()
    render(<Probe coalesce onChange={onChange} onDraggingChange={vi.fn()} />)
    const bar = screen.getByTestId('bar')

    fireEvent.pointerDown(bar, { clientY: 300, pointerId: 1 })
    fireEvent.pointerMove(bar, { clientY: 290 })
    fireEvent.pointerMove(bar, { clientY: 280 })
    expect(onChange).not.toHaveBeenCalled() // 一个 rAF 都没跑，说明没有逐事件更新

    frames.splice(0).forEach((cb) => cb(0))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenLastCalledWith(220) // 合并后取的是最新位置

    fireEvent.pointerMove(bar, { clientY: 270 })
    fireEvent.pointerUp(bar) // 松手要把最后一帧 flush 掉
    expect(onChange).toHaveBeenLastCalledWith(230)

    raf.mockRestore()
    cancel.mockRestore()
  })
})
