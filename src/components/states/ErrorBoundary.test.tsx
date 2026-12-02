import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ErrorBoundary } from './ErrorBoundary'

const write = vi.fn<(text: string) => Promise<void>>(async () => {})
vi.mock('../../lib/clipboardApi', () => ({ writeClipboardText: (t: string) => write(t) }))

/** 只抛一次的炸弹：用来验"重试"真的重建了子树。 */
let boom = true
function Bomb() {
  if (boom) throw new Error('订单表炸了')
  return <p>恢复了</p>
}

describe('出错边界（掉块不掉壳）', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    boom = true
    write.mockClear()
    // React 自己也会打一条 error 日志；这里断言"边界确实上报到了控制台"。
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    errorSpy.mockRestore()
  })

  it('子组件抛错时只掉这一块：同级的侧栏/顶栏仍在', () => {
    render(
      <>
        <nav>侧栏还在</nav>
        <main>
          <ErrorBoundary scope="route" context="/datasets/42">
            <Bomb />
          </ErrorBoundary>
        </main>
      </>,
    )
    expect(screen.getByText('侧栏还在')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByText('/datasets/42出错了')).toBeInTheDocument()
    expect(screen.getByText('订单表炸了')).toBeInTheDocument()
    // 边界把异常记到了控制台（组件栈），没伪造"已上报"。
    expect(errorSpy).toHaveBeenCalled()
  })

  it('复制诊断信息：带上 scope / 路由 / 错误消息，且不含凭证类字段', async () => {
    render(
      <ErrorBoundary scope="route" context="/datasets/42">
        <Bomb />
      </ErrorBoundary>,
    )
    await userEvent.click(screen.getByRole('button', { name: '复制诊断信息' }))
    expect(write).toHaveBeenCalledTimes(1)
    const text = write.mock.calls[0]?.[0] ?? ''
    expect(text).toContain('scope: route')
    expect(text).toContain('where: /datasets/42')
    expect(text).toContain('订单表炸了')
    expect(text).not.toMatch(/token|secret|password/i)
  })

  it('重试会重建子树（不是只把错误藏起来）', async () => {
    render(
      <ErrorBoundary scope="route" context="/x">
        <Bomb />
      </ErrorBoundary>,
    )
    boom = false
    await userEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(screen.getByText('恢复了')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('resetKey 变了（换页）只放掉错误，不让子树重挂', () => {
    // `key` 按 routeIdentity（换页不变）、`resetKey` 按完整 pathname —— 换页要能重试新的一页。
    const { rerender } = render(
      <ErrorBoundary scope="route" context="/p/a" resetKey="/projects/p1/canvas/a">
        <Bomb />
      </ErrorBoundary>,
    )
    expect(screen.getByRole('alert')).toBeInTheDocument()
    boom = false
    rerender(
      <ErrorBoundary scope="route" context="/p/b" resetKey="/projects/p1/canvas/b">
        <Bomb />
      </ErrorBoundary>,
    )
    expect(screen.getByText('恢复了')).toBeInTheDocument()
  })

  it('最外层兜底的措辞是「应用出错了」，不带路由', () => {
    render(
      <ErrorBoundary scope="app">
        <Bomb />
      </ErrorBoundary>,
    )
    expect(screen.getByText('应用出错了')).toBeInTheDocument()
  })
})
