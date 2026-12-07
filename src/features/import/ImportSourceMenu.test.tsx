import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ImportSourceMenu } from './ImportSourceMenu'

/**
 * 导入菜单按**方式**列：文件 / 粘贴 / SQL / HTTP / 插件方式 / 复合。
 * 已存的连接不进菜单 —— 选 SQL 或 HTTP 之后在向导里选，菜单长度不随连接数增长。
 */
async function openMenu(mode?: 'create' | 'reimport') {
  const onSelect = vi.fn()
  render(<ImportSourceMenu onSelect={onSelect} mode={mode} />)
  await userEvent.click(screen.getByRole('button', { name: '新建数据集' }))
  return { menu: await screen.findByRole('menu', { name: '新建数据集' }), onSelect }
}

const itemNames = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map((el) => el.querySelector('.sel__label')?.textContent)

describe('导入菜单 · 按方式列', () => {
  it('本地文件 / 粘贴 / SQL / HTTP / 复合 / 添加连接；没有逐条连接', async () => {
    const { menu } = await openMenu()
    expect(itemNames(menu)).toEqual([
      '本地文件',
      '粘贴数据',
      'SQL 查询',
      'HTTP 接口',
      '复合数据集',
      '添加连接…',
    ])
  })

  it('SQL 查询是一个方式：点进去选来源（数据库 / MCP）', async () => {
    const { menu, onSelect } = await openMenu()
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'SQL 查询' }))
    const pane = await screen.findByRole('menu', { name: 'SQL 查询' })
    expect(itemNames(pane)).toEqual(['返回', '数据库', 'MCP'])
    await userEvent.click(within(pane).getByRole('menuitem', { name: '数据库' }))
    expect(onSelect).toHaveBeenCalledWith('database')
  })

  it('HTTP 接口：只有一个来源时直接进它', async () => {
    const { menu, onSelect } = await openMenu()
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'HTTP 接口' }))
    expect(onSelect).toHaveBeenCalledWith('http')
  })

  it('重新导入：没有「复合数据集」（它只会新建，不会加版本）', async () => {
    const { menu } = await openMenu('reimport')
    expect(itemNames(menu)).toEqual(['本地文件', '粘贴数据', 'SQL 查询', 'HTTP 接口', '添加连接…'])
  })
})
