import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ShellChromeProvider, type ShellChrome } from '../components/layout/shellChrome'
import {
  CHAT_SPLIT_WIDTH_DEFAULT,
  CHAT_SPLIT_WIDTH_MAX,
  CHAT_SPLIT_WIDTH_MIN,
} from '../lib/shellLayout'
import { useAgentStore } from '../store/agentStore'
import { resetCanvasPreview, setCanvasPreview } from '../lib/canvasPreview'
import { setChatColumnClosed, toggleChatColumn } from '../lib/chatColumn'

/**
 * 「侧栏 | 对话 | 编辑器 | 产物」四栏（用户 2026-11-06）。
 *
 * 这里钉三件事：两块面都在（对话在左、编辑器在右）、对话拿到的宽度是 320 / 280–360、
 * 拖与键盘都夹在这一档里。两个产品用替身 —— 这条测的是**组装**，不是对话或画布本身。
 */

const chatProps: Array<{ embedded?: boolean; panel?: 'none' | 'trajectory' }> = []
const pageProps: Array<{
  chrome?: 'shell' | 'inline'
  headerTrailing?: unknown
  active?: boolean
}> = []

vi.mock('../products/agent', async () => {
  /* 只替身两件重东西（对话页 / 轨迹开关）；栏目头那枚**会话名 chip**用真的 ——
     这里要验的就是它（改名流程，用户 2026-11-09）。直接取子模块，不把对话页整条链拉进来。 */
  const { SessionNameChip } = await import('../products/agent/SessionNameChip')
  return {
    SessionNameChip,
    ConversationPage: (props: { embedded?: boolean; panel?: 'none' | 'trajectory' }) => {
      chatProps.push(props)
      return <div data-testid="chat" />
    },
    // 栏头里的「轨迹」开关：这里只当一枚普通按钮，样式与语义另有测试。
    TrajectoryToggleButton: ({ active, onToggle }: { active: boolean; onToggle: () => void }) => (
      <button type="button" aria-pressed={active} onClick={onToggle}>
        轨迹
      </button>
    ),
    // 窄栏那枚「轮次」菜单：它自己读模块级 store，这里给个空壳即可
    // （是否出现由 `TurnMenuButton.test.tsx` 钉住；这里只用于断言"动画这一程不画"）。
    TurnMenuButton: () => (
      <button type="button" data-testid="turn-menu">
        会话导航
      </button>
    ),
  }
})

vi.mock('../products/canvas', () => ({
  PageEditorPage: (props: {
    chrome?: 'shell' | 'inline'
    headerTrailing?: unknown
    active?: boolean
  }) => {
    pageProps.push(props)
    return <div data-testid="page" />
  },
}))

/** 点右侧产物里的一页 = 换一个 `pageId` 的地址（这一屏唯一的导航）。 */
function ArtifactProbe() {
  const navigate = useNavigate()
  return (
    <button type="button" onClick={() => navigate('/chat/s1/canvas/p1/g2')}>
      打开另一页
    </button>
  )
}

// 静态 import 必须在 vi.mock 之后被解析：用动态 import 拿到被测组件。
async function renderSplit(chrome?: Partial<ShellChrome>, state?: unknown) {
  const { ChatCanvasSplit } = await import('./ChatCanvasSplit')
  const tree = (
    <MemoryRouter
      initialEntries={[
        state === undefined
          ? '/chat/s1/canvas/p1/g1'
          : { pathname: '/chat/s1/canvas/p1/g1', state },
      ]}
    >
      <Routes>
        <Route
          path="/chat/:sessionId/canvas/:projectId/:pageId"
          element={
            <>
              <ChatCanvasSplit />
              <ArtifactProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  )
  return render(
    chrome ? (
      <ShellChromeProvider
        value={{
          topbarPadLeft: 0,
          artifactsOpen: true,
          toggleArtifacts: () => {},
          chatGrowWidth: 0,
          sidebarAnimating: false,
          ...chrome,
        }}
      >
        {tree}
      </ShellChromeProvider>
    ) : (
      tree
    ),
  )
}

describe('预览：占满右侧整个视区（用户 2026-11-09）', () => {
  it('进预览 → 对话栏让位、缝不画；退出 → 原样回来（宽度没动过）', async () => {
    const { container } = await renderSplit()
    const split = container.querySelector<HTMLElement>('.ws-chat-split')!
    expect(split.classList.contains('ws-chat-split--preview')).toBe(false)

    act(() => setCanvasPreview(true))
    expect(split.classList.contains('ws-chat-split--preview')).toBe(true)
    // 对话那一栏**只是不画**（CSS `display:none`），不卸载 —— 会话的滚动 / 草稿都留着
    expect(container.querySelector('.ws-chat-split__chat')).not.toBeNull()
    expect(screen.getByTestId('chat')).not.toBeNull()
    // 预览时那条缝也不画（左右没有可拖的相对物了）
    expect(container.querySelectorAll('[role="separator"]')).toHaveLength(0)
    // 编辑区在（预览优先于"对话整屏"）
    expect(container.querySelector('.ws-chat-split__page')).not.toBeNull()
    expect(container.querySelector('.ws-chat-split__page')!.getAttribute('data-hidden')).toBeNull()

    act(() => setCanvasPreview(false))
    expect(split.classList.contains('ws-chat-split--preview')).toBe(false)
    // 回来的还是进来时那一档宽度（这一趟没改过状态）
    expect(container.querySelector('[role="separator"]')).not.toBeNull()
  })

  it('「对话整屏」开着时进预览：编辑区照样看得见（预览优先，不留整屏空白）', async () => {
    const { container } = await renderSplit()
    await userEvent.click(screen.getByRole('button', { name: '展开对话' }))
    expect(container.querySelector('.ws-chat-split__page')!.getAttribute('data-hidden')).toBe(
      'true',
    )

    act(() => setCanvasPreview(true))
    expect(container.querySelector('.ws-chat-split__page')!.getAttribute('data-hidden')).toBeNull()
  })
})

describe('进预览的过渡（用户 2026-11-10："太生硬了"）', () => {
  /**
   * jsdom 量不出宽度、也没有 WAAPI：这里给 `clientWidth` / `getBoundingClientRect`
   * 打上**临时的**影子属性（整宽 1000、对话栏 320）。用例结束必须摘掉 ——
   * 它们挂在 `HTMLElement.prototype` 上，留一条就会把后面所有用例的布局带歪。
   */
  const clientWidthDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')

  afterEach(() => {
    vi.restoreAllMocks()
    if (clientWidthDesc)
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidthDesc)
    else Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
  })

  /**
   * 2026-11-16：总开关按用户要求开回（`lib/shellMotion` 的 `SHELL_PANE_ANIM = true`）。
   * 进预览这趟要和侧栏 / 产物栏 / 对话↔编辑区走同一条缓动，所以这里钉两件事：
   * ① 只动对话 320 → 0；编辑区是 `flex:1`，自己不写 keyframes（终态天然等于静止态）；
   * ② 「让位」的 class 只在**动画走完**之后挂 —— 那一程对话必须还看得见。
   */
  it('预览让位：跑 180ms 的宽度动画，走完才挂"让位"class', async () => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => 1000,
    })
    const animate = vi.spyOn(Element.prototype, 'animate')

    const { container } = await renderSplit()
    const split = container.querySelector<HTMLElement>('.ws-chat-split')!
    const page = container.querySelector<HTMLElement>('.ws-chat-split__page')!
    // 先把挂载时那段"整宽 → 320"的入场动画走完，再量这一趟
    act(() => {
      const intro = animate.mock.results[0]?.value as { onfinish?: (() => void) | null }
      intro?.onfinish?.()
    })
    animate.mockClear()
    expect(split.dataset['animating']).toBeUndefined()

    act(() => setCanvasPreview(true))

    expect(animate, '只给对话栏一条动画').toHaveBeenCalledTimes(1)
    expect(animate.mock.calls[0]![0]).toEqual([{ width: '320px' }, { width: '0px' }])
    expect(animate.mock.calls[0]![1]).toMatchObject({ duration: 180, fill: 'both' })
    /* 预览那一趟**不再**把终点宽交给画布（用户 2026-11-16："预览不该是直接放大画布"）：
       画布整趟保持原样，退出时也不会按"预览那么宽"重算一次 fit。 */
    expect(page.getAttribute('data-width-target')).toBeNull()
    // 动画这一程对话还看得见 —— 让位 class 要等走完
    expect(split.dataset['animating']).toBe('true')
    expect(split.classList.contains('ws-chat-split--preview')).toBe(false)

    act(() => {
      const chatAnim = animate.mock.results[0]?.value as { onfinish?: (() => void) | null }
      chatAnim?.onfinish?.()
    })
    expect(split.classList.contains('ws-chat-split--preview')).toBe(true)
    expect(split.dataset['animating']).toBeUndefined()
  })
})

/**
 * 从「画板 + 产物栏」进四栏的入场（用户 2026-11-19）。
 *
 * 四栏原来的入场是"对话**整宽** → 320"——那只对"从对话页点产物进来"成立。从整屏编辑器
 * （画板）点会话进来时画面里根本没有对话栏，按整宽演一遍就是"先展开一个宽对话、再收窄"。
 * 所以那一趟带 state 意图，入场改成 **0 → 320（从左边滑进来）**。
 */
describe('从「画板 + 产物栏」进四栏的入场（用户 2026-11-19）', () => {
  const clientWidthDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')

  afterEach(() => {
    vi.restoreAllMocks()
    if (clientWidthDesc)
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidthDesc)
    else Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
  })

  /** jsdom 没有布局：整宽钉成 1000。 */
  const fixWidth = () =>
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => 1000,
    })

  it('从编辑器进来：对话栏的内容从左滑进来（transform，不是宽度）', async () => {
    fixWidth()
    const animate = vi.spyOn(Element.prototype, 'animate')
    const { container } = await renderSplit(undefined, { splitEnter: 'slide' })

    // 一栏两截（栏头 + 对话）各自滑进来 —— 都在 `.ws-chat-split__chat` 的 overflow 里滑
    const kids = container.querySelectorAll('.ws-chat-split__chat > *')
    expect(kids.length).toBeGreaterThan(0)
    expect(animate).toHaveBeenCalledTimes(kids.length)
    for (const call of animate.mock.calls) {
      expect(call[0]).toEqual([{ transform: 'translateX(-100%)' }, { transform: 'translateX(0)' }])
      expect(call[1]).toMatchObject({ duration: 180, fill: 'both' })
    }
    // 布局第一帧就在静止态：对话栏就是 320，不是从 0 长出来的
    const chat = container.querySelector<HTMLElement>('.ws-chat-split__chat')!
    expect(chat.style.width).toBe('320px')
    expect(container.querySelector('.ws-chat-split')!.getAttribute('data-animating')).toBeNull()
  })

  it('从对话页进来（没有意图）：照旧整宽 → 320', async () => {
    fixWidth()
    const animate = vi.spyOn(Element.prototype, 'animate')
    await renderSplit()

    expect(animate.mock.calls[0]![0]).toEqual([{ width: '1000px' }, { width: '320px' }])
  })
})

beforeEach(() => {
  // 预览 / 对话栏收起都是模块级状态：不清会串到下一条用例。
  resetCanvasPreview()
  setChatColumnClosed(false)
  chatProps.length = 0
  pageProps.length = 0
  // 地址里那段会话已经接上（`SessionNameChip` 会对不上就摆框架）
  useAgentStore.setState({ sessionId: 's1', sessionTitle: '门店复盘' })
})

describe('对话 + 页面 三栏', () => {
  it('侧栏收起：对话向左拓宽（宽度 = 320 + chatGrowWidth），栏头让到 chrome 右边', async () => {
    // 281 = 侧栏 280 + 它那条 1px 缝（缝收起时不渲染，那 1px 归对话栏：右缘才不挪）
    const { container } = await renderSplit({ chatGrowWidth: 281, topbarPadLeft: 212 })
    const chat = container.querySelector<HTMLElement>('.ws-chat-split__chat')!
    expect(chat.style.width).toBe('601px')
    const head = chat.querySelector<HTMLElement>('.ws-split-head')!
    // 外壳给的是**附加**量：栏头自己还有 `.ws-topbar` 的 12 基础内边距
    expect(head.style.paddingLeft).toBe('calc(var(--sp-3) + 212px)')
  })

  it('侧栏那一趟：编辑区钉住、对话栏去吸收（右缘由布局算，不再写第二段宽度动画）', async () => {
    /* 用户 2026-11-16："收起展开都抖；都是抖一下，先往左一点点然后再回到右"。
       根因：侧栏与对话栏各走一条 WAAPI，两条各自按 1/64px 取整，相加落在 600.98 ——
       应用内的 WebKit 把右缘贴到 600 画，整趟动画那枚按钮都偏左 1px，收尾才回位。
       现在这一程只动侧栏：编辑区钉在当时的宽、对话栏 `flex:1` 吸收。 */
    /* jsdom 没有布局：把编辑区的 rect 桩成 918（带小数，静止态量到的就是这个值）。 */
    const original = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const width = (this as HTMLElement).classList?.contains('ws-chat-split__page') ? 918.4 : 0
      return { width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0 } as DOMRect
    } as typeof Element.prototype.getBoundingClientRect
    try {
      const { container } = await renderSplit({
        chatGrowWidth: 281,
        topbarPadLeft: 0,
        sidebarAnimating: true,
      })
      const chat = container.querySelector<HTMLElement>('.ws-chat-split__chat')!
      const page = container.querySelector<HTMLElement>('.ws-chat-split__page')!
      // 对话栏不再有行内宽度：它去吸收，右缘由布局算
      expect(chat.style.flex).toBe('1 1 0px')
      expect(chat.style.width).toBe('')
      // 编辑区钉在那一趟开始前的宽（不取整）
      expect(page.style.width).toBe('918.4px')
      // jsdom 把 `flex: none` 规范化成 `0 0 auto`，这里只断言"它不再是 flex:1"
      expect(page.style.flex).not.toBe('')
    } finally {
      Element.prototype.getBoundingClientRect = original
    }
  })

  it('对话在左、页面在右；对话是 embedded（顶栏画在各自的栏头里）', async () => {
    const { container } = await renderSplit()

    expect(screen.getByTestId('chat')).toBeInTheDocument()
    expect(screen.getByTestId('page')).toBeInTheDocument()
    expect(chatProps[chatProps.length - 1]?.embedded).toBe(true)
    expect(pageProps[pageProps.length - 1]?.chrome).toBe('inline')
    // 竖栏宽度写在行内（几何，不是颜色）
    expect(container.querySelector<HTMLElement>('.ws-chat-split__chat')?.style.width).toBe('320px')
  })

  it('栏头：一枚类型图标 + 会话名，没有「项目 /」那条二级路径', async () => {
    const { container } = await renderSplit()
    const head = container.querySelector<HTMLElement>('.ws-chat-split__chat > .ws-split-head')!

    expect(head.querySelector('.lucide-message-square')).not.toBeNull()
    expect(head.querySelector('.ws-split-head__title')?.textContent).toBe('门店复盘')
    expect(head.textContent).not.toContain('/')
  })

  it('地址里这段还没接上：标题先摆框架，不冒充上一个会话的名字（用户 2026-11-19）', async () => {
    useAgentStore.setState({ sessionId: 'old-session', sessionTitle: '上一段的名字' })
    const { container } = await renderSplit()
    const head = container.querySelector<HTMLElement>('.ws-chat-split__chat > .ws-split-head')!

    const pending = head.querySelector<HTMLElement>('.ws-context-name--pending')
    expect(pending).not.toBeNull()
    expect(pending!.getAttribute('aria-label')).toBe('会话载入中')
    expect(head.textContent).not.toContain('上一段的名字')
  })

  it('栏头那枚标题**可点改名**（与页面标题同一枚 chip）；确认后交给 store', async () => {
    // 用户 2026-11-09："会话也跟页面标题一样，可以在 context 重命名，样式也一样"。
    // 四栏这一屏没有外壳顶栏，栏头就是它的 context —— 所以这里也得是那一枚 chip。
    const renameSession = vi.fn().mockResolvedValue(undefined)
    useAgentStore.setState({ renameSession } as never)
    const { container } = await renderSplit()
    const chip = container.querySelector<HTMLElement>('.ws-split-head__title')!

    expect(chip.classList.contains('ws-context-name')).toBe(true)
    expect(chip.getAttribute('title')).toBe('点击重命名')

    await userEvent.click(chip)
    const input = screen.getByRole('textbox', { name: '会话名称' })
    expect(input).toHaveValue('门店复盘')
    await userEvent.clear(input)
    await userEvent.type(input, '门店复盘 v2{Enter}')

    // 与页面 / 数据集同一条流程：先二次确认，再落库
    const dialog = screen.getByText('确认重命名').closest('.modal') as HTMLElement
    expect(dialog.textContent).toContain('将「门店复盘」重命名为「门店复盘 v2」？')
    await userEvent.click(within(dialog).getByRole('button', { name: '重命名' }))
    expect(renameSession).toHaveBeenCalledWith('s1', '门店复盘 v2')
  })

  it('分隔条：默认 320，上下限 280 / 360', async () => {
    const { container } = await renderSplit()
    const bar = container.querySelector('[role="separator"]')!

    expect(bar.getAttribute('aria-label')).toBe('调整对话栏宽度')
    expect(bar.getAttribute('aria-valuenow')).toBe(String(CHAT_SPLIT_WIDTH_DEFAULT))
    expect(bar.getAttribute('aria-valuemin')).toBe(String(CHAT_SPLIT_WIDTH_MIN))
    expect(bar.getAttribute('aria-valuemax')).toBe(String(CHAT_SPLIT_WIDTH_MAX))
  })

  it('拖动只在 280–360 之间：拖再远也停在 360', async () => {
    const { container } = await renderSplit()
    const bar = container.querySelector('[role="separator"]')!
    const chat = () => container.querySelector<HTMLElement>('.ws-chat-split__chat')!

    fireEvent.pointerDown(bar, { pointerId: 1, button: 0, clientX: 500 })
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 900 })
    fireEvent.pointerUp(bar, { pointerId: 1, clientX: 900 })

    expect(bar.getAttribute('aria-valuenow')).toBe(String(CHAT_SPLIT_WIDTH_MAX))
    expect(chat().style.width).toBe(`${CHAT_SPLIT_WIDTH_MAX}px`)

    fireEvent.pointerDown(bar, { pointerId: 2, button: 0, clientX: 500 })
    fireEvent.pointerMove(bar, { pointerId: 2, clientX: 0 })
    fireEvent.pointerUp(bar, { pointerId: 2, clientX: 0 })

    expect(bar.getAttribute('aria-valuenow')).toBe(String(CHAT_SPLIT_WIDTH_MIN))
    expect(chat().style.width).toBe(`${CHAT_SPLIT_WIDTH_MIN}px`)
  })

  it('键盘也是同一档：Home 回 320，End 到 280，ArrowRight 最大到 360', async () => {
    const { container } = await renderSplit()
    const bar = container.querySelector('[role="separator"]')!

    fireEvent.keyDown(bar, { key: 'End' })
    expect(bar.getAttribute('aria-valuenow')).toBe(String(CHAT_SPLIT_WIDTH_MIN))

    fireEvent.keyDown(bar, { key: 'Home' })
    expect(bar.getAttribute('aria-valuenow')).toBe(String(CHAT_SPLIT_WIDTH_DEFAULT))

    fireEvent.keyDown(bar, { key: 'ArrowRight' })
    fireEvent.keyDown(bar, { key: 'ArrowRight' })
    fireEvent.keyDown(bar, { key: 'ArrowRight' })
    expect(bar.getAttribute('aria-valuenow')).toBe(String(CHAT_SPLIT_WIDTH_MAX))
  })
})

describe('展开 / 收起动画里的对话栏头（用户 2026-11-16）', () => {
  const head = (c: HTMLElement) =>
    c.querySelector<HTMLElement>('.ws-chat-split__chat > .ws-split-head')!

  /**
   * 用户 2026-11-16："图二我标的那俩还是向内收了"——标题与右侧那枚轨迹按钮。
   * 根因：`expanded` 在动画起点就翻，标题立刻按窄栏重排、轨迹当场消失，然后整个栏头
   * 再跟着栏宽挤一遍。现在动画这一程栏头**按整宽排版 + 由栏宽裁切**，内容不重排。
   */
  const clientWidthDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')

  afterEach(() => {
    vi.restoreAllMocks()
    if (clientWidthDesc)
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidthDesc)
    else Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
  })

  async function setup() {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => 1000,
    })
    const animate = vi.spyOn(Element.prototype, 'animate')
    const view = await renderSplit()
    // 先把挂载时那段"整宽 → 320"的入场动画走完
    act(() => {
      const intro = animate.mock.results[0]?.value as { onfinish?: (() => void) | null }
      intro?.onfinish?.()
    })
    animate.mockClear()
    return { ...view, animate }
  }

  it('展开这一趟：栏头宽度 = 整宽、轨迹键在、展开键不画；走完才换静止态', async () => {
    const { container, animate } = await setup()
    const header = head(container)

    fireEvent.click(within(header).getByRole('button', { name: '展开对话' }))

    // 动画这一程：按整宽排版（超出 320 的部分被裁掉），仍是整屏那一套
    expect(header.style.width).toBe('1000px')
    expect(within(header).getByRole('button', { name: '轨迹' })).toBeInTheDocument()
    expect(within(header).queryByRole('button', { name: '展开对话' })).toBeNull()
    expect(within(header).queryByTestId('turn-menu')).toBeNull()

    // 走完 → 静止态（整屏）
    act(() => {
      const anim = animate.mock.results[0]?.value as { onfinish?: (() => void) | null }
      anim?.onfinish?.()
    })
    expect(header.style.width).toBe('')
    expect(within(header).getByRole('button', { name: '轨迹' })).toBeInTheDocument()
  })

  it('收起这一趟：整趟仍按整宽排版，走完才换回窄栏（标题省略 + 会话导航）', async () => {
    const { container, animate } = await setup()
    const header = head(container)

    // 先展开并走完，进入"对话整屏"
    fireEvent.click(within(header).getByRole('button', { name: '展开对话' }))
    act(() => {
      const anim = animate.mock.results[0]?.value as { onfinish?: (() => void) | null }
      anim?.onfinish?.()
    })
    expect(header.style.width).toBe('')

    // 点右侧产物里的一页 = 收起对话（地址换 key，四栏那条 effect 把 expanded 翻回 false）
    fireEvent.click(screen.getByRole('button', { name: '打开另一页' }))

    // 动画这一程：不按窄栏重排 —— 轨迹还在、标题仍按整宽排版
    expect(header.style.width).toBe('1000px')
    expect(within(header).getByRole('button', { name: '轨迹' })).toBeInTheDocument()
    expect(within(header).queryByTestId('turn-menu')).toBeNull()

    // 走完 → 窄栏静止态（收起这一趟是第二条，别拿旧的那条 onfinish 当数）
    act(() => {
      const anim = animate.mock.results[animate.mock.results.length - 1]?.value as {
        onfinish?: (() => void) | null
      }
      anim?.onfinish?.()
    })
    expect(header.style.width).toBe('')
    expect(within(header).queryByRole('button', { name: '轨迹' })).toBeNull()
    expect(within(header).getByRole('button', { name: '展开对话' })).toBeInTheDocument()
    expect(within(header).getByTestId('turn-menu')).toBeInTheDocument()
  })
})

describe('对话展开成整屏（用户 2026-11-06）', () => {
  /** 对话栏头（这一栏的 context + action 区）。 */
  const head = (c: HTMLElement) =>
    c.querySelector<HTMLElement>('.ws-chat-split__chat > .ws-split-head')!

  it('窄栏头只给「展开对话」一枚；轨迹与「显示产物栏」都不画', async () => {
    const { container } = await renderSplit({ artifactsOpen: false })
    const bar = within(head(container))

    expect(bar.getByRole('button', { name: '展开对话' })).toBeInTheDocument()
    expect(bar.queryByRole('button', { name: '轨迹' })).toBeNull()
    // 产物栏收起时那枚开关在**编辑器**栏头（对话栏头这时还很窄，不给第二份）。
    expect(bar.queryByRole('button', { name: '显示页面栏' })).toBeNull()
    expect(pageProps[pageProps.length - 1]?.headerTrailing).toBeTruthy()
  })

  it('对话展开成整屏时，编辑区**不算打开**（active=false → 右侧产物栏的 navigator 消失）', async () => {
    const { container } = await renderSplit()
    expect(pageProps[pageProps.length - 1]?.active).toBe(true)

    fireEvent.click(within(head(container)).getByRole('button', { name: '展开对话' }))
    expect(pageProps[pageProps.length - 1]?.active).toBe(false)

    // 收回来（点产物里的一页）→ 又算打开
    fireEvent.click(screen.getByRole('button', { name: '打开另一页' }))
    expect(pageProps[pageProps.length - 1]?.active).toBe(true)
  })

  it('点「展开对话」：对话吃掉编辑区、一路铺到产物栏；编辑区让位但不卸载', async () => {
    const { container } = await renderSplit()
    const chat = () => container.querySelector<HTMLElement>('.ws-chat-split__chat')!
    const page = () => container.querySelector<HTMLElement>('.ws-chat-split__page')!

    fireEvent.click(within(head(container)).getByRole('button', { name: '展开对话' }))

    expect(container.querySelector('.ws-chat-split')).toHaveClass('ws-chat-split--chat-full')
    // 宽度交给 flex（行内那 320 要撤掉，否则会压住铺开）
    expect(chat().style.width).toBe('')
    // 栏间那条缝不画；编辑区藏起来，但 DOM 还在（选中 / 未保存改动不丢）
    expect(container.querySelector('[role="separator"]')).toBeNull()
    expect(page().getAttribute('data-hidden')).toBe('true')
    expect(screen.getByTestId('page')).toBeInTheDocument()
  })

  it('展开之后不再给「收起」那一枚：点右侧产物页就是回去的路', async () => {
    const { container } = await renderSplit()
    fireEvent.click(within(head(container)).getByRole('button', { name: '展开对话' }))

    const bar = within(head(container))
    expect(bar.queryByRole('button', { name: '收起对话' })).toBeNull()
    expect(bar.queryByRole('button', { name: '展开对话' })).toBeNull()
    // 整屏宽之后才给「轨迹」
    expect(bar.getByRole('button', { name: '轨迹' })).toBeInTheDocument()
  })

  it('展开之后点右侧产物里的一页（地址换了）= 回到四栏，收起键不必存在', async () => {
    const { container } = await renderSplit()
    fireEvent.click(within(head(container)).getByRole('button', { name: '展开对话' }))
    expect(container.querySelector('.ws-chat-split')).toHaveClass('ws-chat-split--chat-full')

    fireEvent.click(screen.getByRole('button', { name: '打开另一页' }))

    expect(container.querySelector('.ws-chat-split')).not.toHaveClass('ws-chat-split--chat-full')
    expect(container.querySelector('.ws-chat-split__page')?.getAttribute('data-hidden')).toBeNull()
    expect(within(head(container)).getByRole('button', { name: '展开对话' })).toBeInTheDocument()
  })

  it('展开后点「轨迹」：状态透给对话页（对话页自己不再管这一档）', async () => {
    const { container } = await renderSplit()

    fireEvent.click(within(head(container)).getByRole('button', { name: '展开对话' }))
    expect(chatProps[chatProps.length - 1]?.panel).toBe('none')

    fireEvent.click(within(head(container)).getByRole('button', { name: '轨迹' }))
    expect(chatProps[chatProps.length - 1]?.panel).toBe('trajectory')
  })

  it('展开且产物栏收起：真整屏 → 栏头补一枚「显示产物栏」，点了开产物栏', async () => {
    const toggleArtifacts = vi.fn()
    const { container } = await renderSplit({ artifactsOpen: false, toggleArtifacts })

    fireEvent.click(within(head(container)).getByRole('button', { name: '展开对话' }))
    // 编辑区栏头藏起来了，那枚开关必须挪到对话栏头，否则四栏里再也打不开产物栏
    expect(within(head(container)).getByRole('button', { name: '显示页面栏' })).toBeInTheDocument()

    fireEvent.click(within(head(container)).getByRole('button', { name: '显示页面栏' }))
    expect(toggleArtifacts).toHaveBeenCalled()
  })
})

/**
 * 对话栏收起（用户 2026-11-19："再点一下会话就把会话栏关掉"）。
 *
 * 与预览同一档"让位"：对话栏收起来、编辑区吃满，但**产物栏照常在** —— 这一屏只剩
 * 「画板 + 产物栏」。收 / 放走 `useChatSplitExpand` 同一条宽度动画（jsdom 里量不到宽度，
 * 落成静止态，这里断言的就是静止态）。
 */
describe('对话栏收起（用户 2026-11-19）', () => {
  const splitEl = (c: HTMLElement) => c.querySelector<HTMLElement>('.ws-chat-split')!

  it('收起：class 挂上、缝不画、对话栏不卸载、编辑区还在', async () => {
    const { container } = await renderSplit()
    expect(splitEl(container).classList.contains('ws-chat-split--chat-closed')).toBe(false)

    act(() => toggleChatColumn())

    expect(splitEl(container).classList.contains('ws-chat-split--chat-closed')).toBe(true)
    // 只是不画（CSS display:none），不卸载 —— 会话的滚动 / 草稿都留着
    expect(container.querySelector('.ws-chat-split__chat')).not.toBeNull()
    expect(screen.getByTestId('chat')).not.toBeNull()
    // 没有可拖的相对物了
    expect(container.querySelectorAll('[role="separator"]')).toHaveLength(0)
    // 编辑区照常在、也没被藏
    expect(container.querySelector('.ws-chat-split__page')!.getAttribute('data-hidden')).toBeNull()
  })

  it('再点一次恢复：对话栏回来、缝回来', async () => {
    const { container } = await renderSplit()
    act(() => toggleChatColumn())
    act(() => toggleChatColumn())

    expect(splitEl(container).classList.contains('ws-chat-split--chat-closed')).toBe(false)
    expect(container.querySelector('[role="separator"]')).not.toBeNull()
  })

  it('换一段会话复位（收起不跟着到新会话）', async () => {
    const { container } = await renderSplit()
    act(() => toggleChatColumn())
    expect(splitEl(container).classList.contains('ws-chat-split--chat-closed')).toBe(true)

    act(() => setChatColumnClosed(false))
    expect(splitEl(container).classList.contains('ws-chat-split--chat-closed')).toBe(false)
  })

  it('「对话整屏」时不收起（展开键在对话栏头里，收起来会成死结）', async () => {
    const { container } = await renderSplit()
    await userEvent.click(screen.getByRole('button', { name: '展开对话' }))

    act(() => toggleChatColumn())
    // 展开态优先：收起状态立即被复位，继续是整屏对话
    expect(splitEl(container).classList.contains('ws-chat-split--chat-closed')).toBe(false)
    expect(splitEl(container).classList.contains('ws-chat-split--chat-full')).toBe(true)
  })
})
