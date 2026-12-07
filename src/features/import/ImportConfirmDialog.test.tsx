import { describe, it, expect, vi } from 'vitest'
import { render, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ImportConfirmDialog } from './ImportConfirmDialog'

function setup(overrides: Partial<Parameters<typeof ImportConfirmDialog>[0]> = {}) {
  const onCancel = vi.fn()
  const onConfirm = vi.fn()
  const view = render(
    <ImportConfirmDialog
      name="销售明细"
      sources={['本地文件 · sales.csv']}
      scale="1,200 行 · 2 列"
      onCancel={onCancel}
      onConfirm={onConfirm}
      {...overrides}
    />,
  )
  const overlay = document.querySelector('.modal-overlay') as HTMLElement
  const card = within(overlay)
  return { onCancel, onConfirm, overlay, card, view }
}

describe('ImportConfirmDialog — 五个来源共用的一张核对卡', () => {
  it('把名称 / 来源 / 规模三件事摊出来', () => {
    const { card } = setup()
    expect(card.getByRole('dialog', { name: '确认导入' })).toBeInTheDocument()
    expect(card.getByText('销售明细')).toBeInTheDocument()
    expect(card.getByText('本地文件 · sales.csv')).toBeInTheDocument()
    expect(card.getByText('1,200 行 · 2 列')).toBeInTheDocument()
  })

  it('重新导入：标题、目标数据集与「新增版本」说清楚', () => {
    const { card } = setup({ targetName: '订单明细' })
    expect(card.getByRole('dialog', { name: '确认重新导入' })).toBeInTheDocument()
    expect(card.getByText('目标数据集')).toBeInTheDocument()
    expect(card.getByText('订单明细')).toBeInTheDocument()
    expect(
      card.getByText('将为这个数据集新增一个版本；原有版本不受影响，进度在任务中心。'),
    ).toBeInTheDocument()
  })

  it('多份来源一行一条（复合数据集有多份）', () => {
    const { card, overlay } = setup({ sources: ['a → 订单明细 · v1', 'b → 会员明细 · v2'] })
    expect(overlay.querySelectorAll('.wizard__summary-list li')).toHaveLength(2)
    expect(card.getByText('a → 订单明细 · v1')).toBeInTheDocument()
  })

  it('名字还是空的就照实说，不在这里补默认值', () => {
    const { card } = setup({ name: '   ' })
    expect(card.getByText('（还没填名字）')).toBeInTheDocument()
  })

  it('取消只是回去，不提交', async () => {
    const user = userEvent.setup()
    const { card, onCancel, onConfirm } = setup()
    await user.click(card.getByRole('button', { name: '取消' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('右上角的 ✕ 也是回去', async () => {
    const user = userEvent.setup()
    const { card, onCancel, onConfirm } = setup()
    await user.click(card.getByRole('button', { name: '关闭' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('点遮罩也是回去', async () => {
    const user = userEvent.setup()
    const { overlay, onCancel, onConfirm } = setup()
    await user.click(overlay)
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('只有「确认」才真的提交', async () => {
    const user = userEvent.setup()
    const { card, onCancel, onConfirm } = setup()
    await user.click(card.getByRole('button', { name: '确认' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('提交中：按钮禁用、点遮罩也不关（半路关掉会留个不知道成没成的任务）', async () => {
    const user = userEvent.setup()
    const { card, overlay, onCancel } = setup({ busy: true })
    expect(card.getByRole('button', { name: '提交中…' })).toBeDisabled()
    expect(card.getByRole('button', { name: '取消' })).toBeDisabled()
    await user.click(overlay)
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('版式：三件事装进一个事实块、按钮跟正文同一条内边距（不挤在卡片圆角上）', () => {
    const { overlay } = setup()
    const card = overlay.querySelector('.modal--import-confirm') as HTMLElement
    // 三行摘要装在一个浅底方块里（三行字直接浮在白底上会跟下面的说明混成一片）
    const facts = card.querySelector('.import-confirm__facts') as HTMLElement
    expect(facts).not.toBeNull()
    expect(facts.querySelectorAll('.wizard__summary-row')).toHaveLength(3)
    expect(facts.querySelector('.wizard__summary-list')).not.toBeNull()
    // 按钮行在 `.modal__body` **里面**：这样它跟标题栏的 ✕、跟正文同一条内边距。
    // 第一版把它放在 body 外面，四个角都贴着卡片圆角（真机上就是"挤在角上"）。
    expect(card.querySelector('.modal__body .modal-form__actions')).not.toBeNull()
    expect(card.querySelector('.modal__body')?.nextElementSibling).toBeNull()
    // 标题带一枚图标（一眼看出这是"提交/导入"那一档）
    expect(card.querySelector('.modal__title-icon svg')).not.toBeNull()
  })

  it('Esc 关掉它（原来这张卡没有 Esc）', async () => {
    const { onCancel } = setup()
    await userEvent.keyboard('{Escape}')
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('提交中（busy）：Esc 与点遮罩都**不许**关（原来这条守卫只写在遮罩上）', async () => {
    const { onCancel, overlay } = setup({ busy: true })
    await userEvent.keyboard('{Escape}')
    expect(onCancel).not.toHaveBeenCalled()
    await userEvent.click(overlay)
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('不忙时点遮罩关掉，点卡内正文不关', async () => {
    const { onCancel, overlay, card } = setup()
    await userEvent.click(card.getByText('销售明细'))
    expect(onCancel).not.toHaveBeenCalled()
    await userEvent.click(overlay)
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('右上角那枚关闭按钮是**图标**（与共享 Modal 同一枚 lucide X）', () => {
    const { card } = setup()
    const close = card.getByRole('button', { name: '关闭' })
    expect(close.querySelector('svg')).not.toBeNull()
    expect(close.textContent?.trim()).toBe('')
  })

  it('失败原因显示在卡上（用户手就在这张卡上，别把报错留在背后的页面里）', () => {
    const { card } = setup({ error: '只接受 SELECT 查询（或 WITH … SELECT）' })
    expect(card.getByText(/只接受 SELECT 查询/)).toBeInTheDocument()
  })
})
