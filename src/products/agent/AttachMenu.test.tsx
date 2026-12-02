/**
 * `+` 的菜单（文件 / 目标 / 计划 / 反馈）。
 *
 * 钉住两件事：
 * ① 四项都在；**文件 / 目标 / 计划**能点（目标 = 这段对话的方向，计划 = 进 / 出规划档）；
 * ② 没实现的项必须**真的 disabled**（不是颜色淡一点的假灰）——
 *    本仓明令禁止"看起来能点、点下去没反应"，所以这里连点击都不该触发。
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { AttachMenu } from './AttachMenu'

const open = (mode: 'plan' | 'approve' = 'approve') => {
  const onPickFile = vi.fn()
  const onTogglePlan = vi.fn()
  const onGoal = vi.fn()
  render(
    <AttachMenu onPickFile={onPickFile} mode={mode} onTogglePlan={onTogglePlan} onGoal={onGoal} />,
  )
  fireEvent.click(screen.getByRole('button', { name: '添加内容' }))
  return { onPickFile, onTogglePlan, onGoal }
}

describe('AttachMenu', () => {
  it('点开是四项：文件 / 目标 / 计划 / 反馈', () => {
    open()
    const items = screen.getAllByRole('menuitem')
    expect(items).toHaveLength(4)
    expect(items.map((i) => i.textContent?.slice(0, 2))).toEqual(['文件', '目标', '计划', '反馈'])
  })

  it('「文件」「目标」「计划」可点，只剩「反馈」是待接入', () => {
    open()
    const [file, goal, plan, feedback] = screen.getAllByRole('menuitem')

    for (const item of [file, goal, plan]) expect(item).toBeEnabled()
    expect(plan).toHaveTextContent('进入计划模式')
    expect(feedback).toBeDisabled()
    expect(feedback).toHaveTextContent('待接入')
  })

  it('点「文件」→ 选文件；点「目标」→ 开目标卡；点「计划」→ 切档位', () => {
    const { onPickFile, onTogglePlan, onGoal } = open()

    fireEvent.click(screen.getByRole('menuitem', { name: /目标/ }))
    expect(onGoal).toHaveBeenCalledTimes(1)
    expect(onPickFile).not.toHaveBeenCalled()
    expect(onTogglePlan).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '添加内容' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /计划/ }))
    expect(onTogglePlan).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '添加内容' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /文件/ }))
    expect(onPickFile).toHaveBeenCalledTimes(1)
  })

  it('已经在计划档时，那一行说的是「退出计划模式」', () => {
    open('plan')
    expect(screen.getByRole('menuitem', { name: /计划/ })).toHaveTextContent('退出计划模式')
  })

  it('Esc 收起', () => {
    open()
    expect(screen.getByRole('menu')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })
})
