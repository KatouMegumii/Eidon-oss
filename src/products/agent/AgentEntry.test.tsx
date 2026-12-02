/**
 * 应用级快捷键：⌘I 去对话页（P7）。
 *
 * 历史：这里原来钉的是"⌘I 开关浮窗"。用户 2026-10-19 把会话从弹窗改成
 * **主视区的一个页面**，于是它的语义变成"导航到 /chat"。
 *
 * 仍然钉住**它走注册表**这件事：键位不是写死的，而是从设置里那份绑定现读 ——
 * 如果哪天有人换成硬编码的 `e.key === 'i' && e.metaKey`，"设置里改了键"就成了假的。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, fireEvent } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { useEditorSettings } from '../../lib/editor/editorSettings'
import { isMac } from '../../lib/platform'

vi.mock('../../lib/agentSessionApi', () => ({
  agentSessionApi: {
    list: vi.fn().mockResolvedValue([]),
    load: vi.fn(),
    save: vi.fn(),
    rename: vi.fn(),
    remove: vi.fn(),
    setGoal: vi.fn().mockResolvedValue(true),
  },
}))

import { AgentEntry } from './AgentEntry'

/** 把当前地址写在 DOM 上 —— 断言"真的导航了"，而不是"没报错"。 */
function LocationProbe() {
  const loc = useLocation()
  return <div data-testid="loc">{loc.pathname}</div>
}

const loc = () => document.querySelector('[data-testid="loc"]')?.textContent

/** 挂载在路由里（它要用 `useNavigate`），并把首屏那两次加载收进 `act`。 */
const setup = async () => {
  const view = render(
    <MemoryRouter initialEntries={['/datasets']}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <AgentEntry />
              <LocationProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
  await act(async () => {})
  return view
}

/** 按一次"平台主修饰键 + 某键"。 */
const press = async (key: string, opts: Partial<KeyboardEventInit> = {}) => {
  await act(async () => {
    fireEvent.keyDown(window, { key, metaKey: isMac, ctrlKey: !isMac, ...opts })
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  useAgentStore_reset()
})

/** 每个用例都从"键位是默认值"开始，避免互相污染。 */
function useAgentStore_reset() {
  useEditorSettings.setState({ keybindings: {} } as never)
}

describe('⌘I 去对话页', () => {
  it('默认键位：跳到 /chat', async () => {
    await setup()
    expect(loc()).toBe('/datasets')
    await press('i')
    // 真的导航到了对话页
    expect(loc()).toBe('/chat')
    // 浮球退场了：不该再有那个入口按钮
    expect(document.querySelector('.ai-fab')).toBeNull()
  })

  it('**改了键就按新键**（证明键位是从设置现读的，不是写死的）', async () => {
    useEditorSettings.setState({
      keybindings: {
        'app:toggle-agent': { key: 'u', mod: true, shift: false, alt: false },
      },
    } as never)
    await setup()

    // 老键不再生效
    await press('i')
    expect(loc()).toBe('/datasets')
    // 新键生效
    await press('u')
    expect(loc()).toBe('/chat')
  })

  it('不带修饰键的 I 不触发（否则打字时一按 i 就跳页）', async () => {
    await setup()
    await act(async () => {
      fireEvent.keyDown(window, { key: 'i' })
    })
    expect(loc()).toBe('/datasets')
  })
})
