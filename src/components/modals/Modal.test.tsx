import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Modal } from './Modal'

/**
 * 共享弹窗外壳。这里钉两条**只有嵌套时才暴露**的性质——都是这一轮才加/修的：
 * ① `closeOnEsc={false}`：上面还盖着一层（或正在提交）时，Esc 不该由这一层处理，
 *    否则一次按键两层全关；
 * ② 标题 id 用 `useId()`：写死 `modal-title` 时两个实例撞 id，`aria-labelledby` 会指错。
 */
describe('Modal · 嵌套时要对的两件事', () => {
  it('默认 Esc 关掉自己', async () => {
    const onClose = vi.fn()
    render(
      <Modal title="外层" onClose={onClose}>
        内容
      </Modal>,
    )
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closeOnEsc=false：Esc 不关这一层（把 Esc 让给最上层）', async () => {
    const onClose = vi.fn()
    render(
      <Modal title="外层" onClose={onClose} closeOnEsc={false}>
        内容
      </Modal>,
    )
    await userEvent.keyboard('{Escape}')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('嵌套两层时：只有里面那层响应一次 Esc（外层 closeOnEsc=false）', async () => {
    const outer = vi.fn()
    const inner = vi.fn()
    const { rerender } = render(
      <Modal title="外层" onClose={outer} closeOnEsc={false}>
        <Modal title="里层" onClose={inner}>
          内容
        </Modal>
      </Modal>,
    )
    await userEvent.keyboard('{Escape}')
    expect(inner).toHaveBeenCalledTimes(1)
    expect(outer).not.toHaveBeenCalled()
    // 里层关掉之后，Esc 归外层（这里用重新渲染模拟"里层卸载"）
    rerender(
      <Modal title="外层" onClose={outer}>
        内容
      </Modal>,
    )
    await userEvent.keyboard('{Escape}')
    expect(outer).toHaveBeenCalledTimes(1)
  })

  it('两个 Modal 的标题 id 不重复（aria-labelledby 指得准）', () => {
    render(
      <Modal title="外层" onClose={vi.fn()} closeOnEsc={false}>
        <Modal title="里层" onClose={vi.fn()}>
          内容
        </Modal>
      </Modal>,
    )
    // 里层开着时外层被标成 aria-hidden（模态：背后的都不可达），所以带上 hidden 一起数
    const dialogs = screen.getAllByRole('dialog', { hidden: true })
    expect(dialogs).toHaveLength(2)
    const ids = dialogs.map((d) => d.getAttribute('aria-labelledby'))
    expect(ids[0]).toBeTruthy()
    expect(ids[1]).toBeTruthy()
    expect(ids[0]).not.toBe(ids[1])
  })

  it('关闭按钮是 lucide `X`（13px 描边），不是 `✕` 文字', () => {
    render(
      <Modal title="标题" onClose={vi.fn()}>
        内容
      </Modal>,
    )
    const close = screen.getByRole('button', { name: '关闭' })
    // 用户："关闭按钮能不能共享件也用 lucide X（13px 描边图标）" —— 文字 ✕ 的字形/字重随字体走，
    // 跟核对卡那枚 `<X size={13}/>` 不是同一枚图标。
    expect(close.querySelector('svg')).not.toBeNull()
    expect(close.textContent?.trim()).toBe('')
  })

  it('点遮罩关掉、点正文不关（滚动条/选择文字时别误关）', async () => {
    const onClose = vi.fn()
    render(
      <Modal title="标题" onClose={onClose}>
        <p>正文</p>
      </Modal>,
    )
    await userEvent.click(screen.getByText('正文'))
    expect(onClose).not.toHaveBeenCalled()
    await userEvent.click(document.querySelector('.modal-overlay') as HTMLElement)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

/**
 * 手写壳迁到 `Modal` 时新增的两个口（2026-10-22，G10）：
 * 迁移要求 DOM 与原来**逐字相同**，所以这两条必须有测试，否则下次改回去没人拦。
 */
describe('Modal · 迁移用的两个口', () => {
  it('ariaLabel：给字符串标题（不挂 aria-labelledby），可访问名就是它', () => {
    render(
      <Modal title="确认导入" ariaLabel="确认导入" onClose={() => {}}>
        x
      </Modal>,
    )
    const dialog = screen.getByRole('dialog', { name: '确认导入' })
    expect(dialog).toHaveAttribute('aria-label', '确认导入')
    expect(dialog).not.toHaveAttribute('aria-labelledby')
  })

  it('closeDisabled：提交中 ✕ 不可点（Esc / 遮罩由调用方用 closeOnEsc 一起停）', async () => {
    const onClose = vi.fn()
    render(
      <Modal title="确认" closeDisabled closeOnEsc={false} onClose={onClose}>
        x
      </Modal>,
    )
    const close = screen.getByRole('button', { name: '关闭' })
    expect(close).toBeDisabled()
    await userEvent.click(close)
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('Modal · bare 壳（只共用遮罩 / role / Esc）', () => {
  it('不渲染 header/body，保留 className，Esc 仍关闭', async () => {
    const onClose = vi.fn()
    render(
      <Modal bare ariaLabel="创建数据集" onClose={onClose} className="modal--wizard">
        <p>正文</p>
      </Modal>,
    )
    const dialog = screen.getByRole('dialog', { name: '创建数据集' })
    expect(dialog).toHaveClass('modal', 'modal--wizard')
    expect(dialog.querySelector('.modal__header')).toBeNull()
    expect(document.querySelector('.modal-overlay')).not.toBeNull()
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('containerClassName 替换基础 modal（独立壳）', () => {
    render(
      <Modal bare ariaLabel="可用模型" containerClassName="models-modal" onClose={() => {}}>
        x
      </Modal>,
    )
    const dialog = screen.getByRole('dialog', { name: '可用模型' })
    expect(dialog).toHaveClass('models-modal')
    expect(dialog).not.toHaveClass('modal')
  })
})
