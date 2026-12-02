import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/**
 * 「工具栏 → 新增组件」加一枚组件（测试助手，全仓共用一份）。
 *
 * 2026-11-10 起那个下拉是**两级**的：面板里只有「基础组件 / 分析图表」两行，
 * 条目在**悬停展开的二级菜单**里 —— 所以这里要多走一步。
 *
 * 面板**幂等**：已经开着就不再点触发器（再点一下是收起），所以连着调几次都行
 * （选完一项只收起二级菜单，整个下拉留着）。
 */
export async function addComponent(name: string) {
  const trigger = screen.getByRole('button', { name: '新增组件' })
  if (trigger.getAttribute('aria-expanded') !== 'true') await userEvent.click(trigger)
  for (const group of ['基础组件', '分析图表']) {
    await userEvent.hover(screen.getByRole('button', { name: group }))
    const item = screen.queryByRole('button', { name })
    if (item) {
      await userEvent.click(item)
      return
    }
  }
  throw new Error(`「新增组件」里没有「${name}」`)
}
