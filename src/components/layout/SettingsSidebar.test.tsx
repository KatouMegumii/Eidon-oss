import { describe, it, expect, beforeEach } from 'vitest'
import { useEffect } from 'react'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import userEvent from '@testing-library/user-event'
import { SettingsSidebar } from './SettingsSidebar'
import { lastAppRoute, rememberAppRoute } from '../../lib/lastAppRoute'
import { resetLastAppRoute } from '../../lib/lastAppRoute.testkit'

/**
 * 设置侧栏：**「快捷键」是独立一个大项**（跟 个人 / 环境 同级），下面三个子项按作用域分，
 * 而且**各用不同的图标**。
 *
 * 用户 2026-10-10："我想要的快捷键，是独立一个大项，就跟个人、环境什么的一个级别的，
 * 然后下面有子项，去设置软件本体的（如果软件本体没有，就暂时留个位置）、ide、编辑页面的"，
 * 随后又给了枚举值与图标要求："枚举值为 Eidon；代码编辑器；页面编辑器；然后找对应的
 * 不同 lucide Icon 来代表"。
 */
function renderSidebar(path = '/settings/shortcuts/canvas') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SettingsSidebar />
    </MemoryRouter>,
  )
}

describe('设置侧栏 · 快捷键大项', () => {
  it('快捷键自成一组，三个子项就是那三个枚举值', () => {
    renderSidebar()
    expect(screen.getByText('快捷键')).toBeInTheDocument()
    for (const label of ['Eidon', '代码编辑器', '页面编辑器']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
  })

  it('三个子项的图标**各不相同**（原来三枚都是键盘图标，分不出谁是谁）', () => {
    const { container } = renderSidebar()
    const items = ['Eidon', '代码编辑器', '页面编辑器'].map((label) =>
      screen.getByText(label).closest('.ss-nav__item'),
    )
    const svgs = items.map((el) => (el as HTMLElement).querySelector('svg')?.innerHTML ?? '')
    expect(svgs.every((s) => s.length > 0)).toBe(true)
    expect(new Set(svgs).size).toBe(3)
    // 顺手确认没有回退成同一枚键盘图标
    expect(container.querySelectorAll('.lucide-keyboard').length).toBe(0)
  })

  it('当前路由那一项是选中态（三个子路由各自认得出）', () => {
    renderSidebar('/settings/shortcuts/editor')
    const item = screen.getByText('代码编辑器').closest('.ss-nav__item') as HTMLElement
    expect(item.className).toContain('ss-nav__item--active')
  })

  it('「工作区」单独一页（从外观里搬出来）：点一下进 /settings/workspace', async () => {
    renderSidebar('/settings')
    const item = screen.getByText('工作区').closest('button') as HTMLButtonElement
    expect(item.disabled).toBe(false)
    await userEvent.click(item)
    expect(item.className).toContain('ss-nav__item--active')
  })

  it('「个人」第一项是「账户与连接」，到 /settings/stats 时选中（默认页）', () => {
    renderSidebar('/settings/stats')
    const item = screen.getByText('账户与连接').closest('.ss-nav__item') as HTMLElement
    expect(item.className).toContain('ss-nav__item--active')
  })

  it('「服务配置 → 凭证管理」入口已收掉（凭证并在「账户与连接」页里）', () => {
    renderSidebar('/settings/stats')
    expect(screen.queryByText('凭证管理')).not.toBeInTheDocument()
    expect(screen.queryByText('服务配置')).not.toBeInTheDocument()
  })

  it('「用量」独立一页：点一下进 /settings/usage 并选中', async () => {
    renderSidebar('/settings/stats')
    const item = screen.getByText('用量').closest('button') as HTMLButtonElement
    expect(item.disabled).toBe(false)
    await userEvent.click(item)
    expect(item.className).toContain('ss-nav__item--active')
  })

  it('不再有禁用的占位条目（常规 / 语音 / 环境三条死路已移除）', () => {
    renderSidebar('/settings')
    for (const label of ['常规', '语音', '操作电脑', '操作浏览器', '运行环境']) {
      expect(screen.queryByText(label)).toBeNull()
    }
  })

  it('「记忆」已经接通（不再是禁用的占位）：点一下进 /settings/memory', async () => {
    renderSidebar('/settings')
    const item = screen.getByText('记忆').closest('button') as HTMLButtonElement
    expect(item.disabled).toBe(false)
    await userEvent.click(item)
    expect(item.className).toContain('ss-nav__item--active')
  })

  it('三个子项各自跳到自己的作用域地址（点一下就换页）', async () => {
    // 侧栏是 button + navigate（不是 <a>），所以点一下看**当前选中项**换成谁
    renderSidebar('/settings/shortcuts/canvas')
    await userEvent.click(screen.getByText('Eidon'))
    expect((screen.getByText('Eidon').closest('.ss-nav__item') as HTMLElement).className).toContain(
      'ss-nav__item--active',
    )
    await userEvent.click(screen.getByText('代码编辑器'))
    expect(
      (screen.getByText('代码编辑器').closest('.ss-nav__item') as HTMLElement).className,
    ).toContain('ss-nav__item--active')
  })
})

/** 与 `AppShell` 同构：每次换页把当前地址记一笔（用来复现"设置族路由被误记"）。 */
function RouteMemory() {
  const location = useLocation()
  useEffect(() => {
    rememberAppRoute(`${location.pathname}${location.search}`)
  }, [location.pathname, location.search])
  return null
}

/** 把当前地址渲染出来，用来断言"点了之后去了哪"。 */
function LocationProbe() {
  const location = useLocation()
  return <div data-testid="loc">{location.pathname}</div>
}

describe('设置侧栏 · 返回应用', () => {
  beforeEach(() => {
    resetLastAppRoute()
  })

  it('回到**进设置之前**那一页（会话），不是空的首页', async () => {
    rememberAppRoute('/chat/agent-1')
    expect(lastAppRoute()).toBe('/chat/agent-1')

    render(
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsSidebar />
        <LocationProbe />
      </MemoryRouter>,
    )
    await userEvent.click(screen.getByText('返回应用'))
    // 原来这里写死 ROUTES.home：返回后地址是 `/`、首页又故意留空 → 白屏
    expect(screen.getByTestId('loc')).toHaveTextContent('/chat/agent-1')
  })

  it('在设置子页点返回也要真的离开 —— 不能原地跳转', async () => {
    // 2026-10-22 用户："返回应用的按钮点击没反应了"：设置族里有一页没被认成设置页，
    // 被记成了"上一页"，点返回等于 navigate 到自己。这里照 AppShell 的做法把当前路由记一遍。
    rememberAppRoute('/chat/agent-9')
    render(
      <MemoryRouter initialEntries={['/settings/stats']}>
        <RouteMemory />
        <SettingsSidebar />
        <LocationProbe />
      </MemoryRouter>,
    )
    await userEvent.click(screen.getByText('返回应用'))
    expect(screen.getByTestId('loc')).toHaveTextContent('/chat/agent-9')
  })

  it('没记过任何页面时回 /chat（不是空白首页），也不留在设置里', async () => {
    render(
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsSidebar />
        <LocationProbe />
      </MemoryRouter>,
    )
    await userEvent.click(screen.getByText('返回应用'))
    expect(screen.getByTestId('loc')).toHaveTextContent('/chat')
  })
})
