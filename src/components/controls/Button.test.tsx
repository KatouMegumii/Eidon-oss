import { createRef } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Button } from './Button'

describe('Button —— 类名映射与手写时逐字相同', () => {
  it('默认档：只有 .btn', () => {
    render(<Button>保存</Button>)
    expect(screen.getByRole('button')).toHaveClass('btn')
  })

  it('variant / size / iconOnly 各自映射到既有类名', () => {
    const cases: [Parameters<typeof Button>[0], string][] = [
      [{ variant: 'primary' }, 'btn btn--primary'],
      [{ variant: 'secondary' }, 'btn btn--secondary'],
      [{ variant: 'danger' }, 'btn btn--danger'],
      [{ variant: 'ghost' }, 'btn btn--ghost'],
      [{ variant: 'tool' }, 'btn btn--tool'],
      [{ variant: 'primary', size: 'sm' }, 'btn btn--primary btn--sm'],
      [{ variant: 'tool', iconOnly: true }, 'btn btn--tool btn--icon'],
    ]
    for (const [props, expected] of cases) {
      const { container, unmount } = render(<Button {...props}>x</Button>)
      expect(container.querySelector('button')!.className).toBe(expected)
      unmount()
    }
  })

  it('额外类名接在后缀（业务定位类照旧生效）', () => {
    render(
      <Button variant="tool" iconOnly className="cwork__act">
        x
      </Button>,
    )
    expect(screen.getByRole('button')).toHaveClass('btn', 'btn--tool', 'btn--icon', 'cwork__act')
  })
})

describe('Button —— 不改变原生行为', () => {
  it('不擅自设置 type（表单里的 submit 按钮不能被悄悄改成 button）', () => {
    render(<Button>提交</Button>)
    expect(screen.getByRole('button')).not.toHaveAttribute('type')
  })

  it('onClick / disabled / aria-* / title 原样透传', async () => {
    const onClick = vi.fn()
    render(
      <Button variant="primary" onClick={onClick} aria-label="新建" title="新建数据集">
        新建
      </Button>,
    )
    const btn = screen.getByRole('button', { name: '新建' })
    expect(btn).toHaveAttribute('title', '新建数据集')
    await userEvent.click(btn)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('disabled 透传（禁用时不触发 onClick）', async () => {
    const onClick = vi.fn()
    render(
      <Button variant="secondary" disabled onClick={onClick}>
        x
      </Button>,
    )
    await userEvent.click(screen.getByRole('button'))
    expect(onClick).not.toHaveBeenCalled()
  })

  it('ref 指向真实 button（需要量尺寸/聚焦的地方照旧）', () => {
    const ref = createRef<HTMLButtonElement>()
    render(<Button ref={ref}>x</Button>)
    expect(ref.current?.tagName).toBe('BUTTON')
  })
})

describe('守卫：全仓不再手写 `className="btn …"` 的按钮', () => {
  it('除 Button.tsx 外，没有任何元素直接拼 .btn 类', () => {
    const roots = ['src']
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.name.endsWith('.tsx')) {
          const rel = relative(process.cwd(), full).split('\\').join('/')
          if (rel.endsWith('controls/Button.tsx') || rel.includes('.test.')) continue
          const text = readFileSync(full, 'utf8')
          // `btn__icon` 是按钮**内部**的图标类；`btn--soft-x` 这类单独修饰类可以透传给 <Button>
          // （Button 自己补 `btn` 基类）—— 只有"以 `btn` 当类名开头"才算手写按钮
          if (/className=(?:"|\{`|\{')\s*btn(?=["'`\s]|$)/.test(text)) offenders.push(rel)
        }
      }
    }
    for (const r of roots) walk(resolve(process.cwd(), r))
    expect(
      offenders,
      '按钮请用 `<Button variant="…">`（见 components/controls/Button.tsx）',
    ).toEqual([])
  })
})

describe('Button · unstyled', () => {
  it('只出 className，不叠 .btn 基类', () => {
    render(
      <Button unstyled className="button">
        选择图片
      </Button>,
    )
    const button = screen.getByRole('button', { name: '选择图片' })
    expect(button).toHaveClass('button')
    expect(button).not.toHaveClass('btn')
  })
})
