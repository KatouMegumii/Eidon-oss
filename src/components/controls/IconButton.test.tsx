import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { X } from 'lucide-react'
import { IconButton } from './IconButton'

describe('IconButton（全站唯一一份图标按钮）', () => {
  it('label 同时给到 aria-label 与 title（不用每处抄两遍）', () => {
    render(
      <IconButton label="关闭">
        <X size={13} />
      </IconButton>,
    )
    const el = screen.getByRole('button', { name: '关闭' })
    expect(el).toHaveAttribute('aria-label', '关闭')
    expect(el).toHaveAttribute('title', '关闭')
    // 图标按钮在表单里不该是 submit
    expect(el).toHaveAttribute('type', 'button')
    expect(el).toHaveClass('iconbtn')
  })

  it('title 可以单独覆盖（说明与可访问名不同）', () => {
    render(
      <IconButton label="移除第 1 个字段" title="移除">
        <X size={10} />
      </IconButton>,
    )
    const el = screen.getByRole('button', { name: '移除第 1 个字段' })
    expect(el).toHaveAttribute('title', '移除')
  })

  it('四档变体只拼对应的修饰类，默认中性档不带修饰类', () => {
    const { rerender } = render(<IconButton label="a">x</IconButton>)
    expect(screen.getByRole('button')).toHaveClass('iconbtn')
    expect(screen.getByRole('button').className).toBe('iconbtn')

    rerender(
      <IconButton label="a" variant="danger" size="md" className="fcard__part-del">
        x
      </IconButton>,
    )
    expect(screen.getByRole('button')).toHaveClass(
      'iconbtn',
      'iconbtn--danger',
      'iconbtn--md',
      'fcard__part-del',
    )
  })

  it('点击与禁用行为原样透传', async () => {
    const onClick = vi.fn()
    const { rerender } = render(
      <IconButton label="保存" onClick={onClick}>
        <X />
      </IconButton>,
    )
    await userEvent.click(screen.getByRole('button'))
    expect(onClick).toHaveBeenCalledTimes(1)

    rerender(
      <IconButton label="保存" disabled onClick={onClick}>
        <X />
      </IconButton>,
    )
    await userEvent.click(screen.getByRole('button'))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('unstyled + hideTitle：只出 className，不叠 iconbtn / 原生 title', () => {
    render(
      <IconButton unstyled hideTitle label="选择工具" className="icon-button active">
        <X />
      </IconButton>,
    )
    const button = screen.getByRole('button', { name: '选择工具' })
    expect(button).toHaveClass('icon-button', 'active')
    expect(button).not.toHaveClass('iconbtn')
    expect(button).not.toHaveAttribute('title')
    expect(button).toHaveAttribute('type', 'button')
  })
})
