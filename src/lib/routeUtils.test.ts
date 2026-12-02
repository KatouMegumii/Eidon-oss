import { describe, it, expect } from 'vitest'
import {
  browseArtifactsTarget,
  canvasPageInPath,
  pageEditorInPath,
  EDGE_MIN_INSET,
  ROUTES,
  chatFrameIdentity,
  contextInset,
  edgeInset,
  isChatCanvasRoute,
  isFullBleedRoute,
  isPageEditorRoute,
  keepsSidebarInEditor,
  splitSlidesIn,
  projectIdInPath,
  routeIdentity,
  sessionIdInPath,
  shouldHideSidebar,
  skeletonVariantForRoute,
} from './routeUtils'

describe('ROUTES', () => {
  it('builds project-scoped paths', () => {
    expect(ROUTES.project('p1')).toBe('/projects/p1')
    expect(ROUTES.page('p1', 'pg1')).toBe('/projects/p1/canvas/pg1')
  })

  it('「对话 + 页面」三栏：会话 id 留在地址里，刷新 / 后退都对得上', () => {
    expect(ROUTES.chatCanvas('s1', 'p1', 'pg1')).toBe('/chat/s1/canvas/p1/pg1')
  })
})

describe('isFullBleedRoute', () => {
  it('数据集列表页与详情页都全宽（去掉列表外框之后，留白就是"没对齐"）', () => {
    expect(isFullBleedRoute('/datasets')).toBe(true)
    expect(isFullBleedRoute('/datasets/d1')).toBe(true)
  })

  it('其它页仍是宽栏（1440 + 内边距）', () => {
    expect(isFullBleedRoute('/tasks')).toBe(false)
    expect(isFullBleedRoute('/')).toBe(false)
    expect(isFullBleedRoute('/datasets/d1/versions')).toBe(false) // 更深层不算，没这个页面
    expect(isFullBleedRoute('/credentials')).toBe(false)
    expect(isFullBleedRoute('/projects/p1')).toBe(false)
    expect(isFullBleedRoute('/projects/p1/canvas')).toBe(false) // 没有页面 id：那是回概览的跳转
  })

  it('页面编辑器也是全宽（面板骨架占满整列，照数据预览那一档）', () => {
    expect(isFullBleedRoute('/projects/p1/canvas/pg1')).toBe(true)
  })

  it('「对话 + 页面」三栏也全宽：中间那块是画布工作台', () => {
    expect(isFullBleedRoute('/chat/s1/canvas/p1/pg1')).toBe(true)
    // 少了页面 id 就不是三栏（那是对话页 / 页面编辑器的跳转地址）
    expect(isFullBleedRoute('/chat/s1/canvas/p1')).toBe(false)
  })
})

describe('isChatCanvasRoute', () => {
  it('只有「会话 id + 项目 id + 页面 id」三截都在才算', () => {
    expect(isChatCanvasRoute('/chat/s1/canvas/p1/pg1')).toBe(true)
    expect(isChatCanvasRoute('/chat/s1')).toBe(false)
    expect(isChatCanvasRoute('/projects/p1/canvas/pg1')).toBe(false)
    expect(isChatCanvasRoute('/chat/s1/canvas/p1')).toBe(false)
  })
})

describe('projectIdInPath', () => {
  it('项目页与三栏都取得到那个项目 id', () => {
    expect(projectIdInPath('/projects/p1')).toBe('p1')
    expect(projectIdInPath('/projects/p1/canvas/pg1')).toBe('p1')
    expect(projectIdInPath('/chat/s1/canvas/p1/pg1')).toBe('p1')
    expect(projectIdInPath('/chat/s1')).toBeNull()
    expect(projectIdInPath('/datasets')).toBeNull()
  })
})

describe('sessionIdInPath', () => {
  it('对话页与四栏都带着会话 id（agent 据此决定页面开成四栏还是整屏）', () => {
    expect(sessionIdInPath('/chat/s1')).toBe('s1')
    expect(sessionIdInPath('/chat/s1/canvas/p1/pg1')).toBe('s1')
  })

  it('新会话 `/chat` 与别的页都没有会话 id', () => {
    expect(sessionIdInPath('/chat')).toBeNull()
    expect(sessionIdInPath('/chat/')).toBeNull()
    expect(sessionIdInPath('/projects/p1')).toBeNull()
    expect(sessionIdInPath('/datasets/d1')).toBeNull()
  })
})

describe('routeIdentity（换页不重播整帧淡入）', () => {
  it('整屏编辑器里换一页：key 不变（只由画布舞台淡入）', () => {
    expect(routeIdentity('/projects/p1/canvas/pg1')).toBe(routeIdentity('/projects/p1/canvas/pg2'))
  })

  it('四栏里换一页 / 换会话：key 都不变（页面要留着）；换项目才变', () => {
    expect(routeIdentity('/chat/s1/canvas/p1/g1')).toBe(routeIdentity('/chat/s1/canvas/p1/g2'))
    // 换会话只是换左边那条对话，页面与画布不该重挂、更不该重读一遍（用户 2026-11-16）
    expect(routeIdentity('/chat/s1/canvas/p1/g1')).toBe(routeIdentity('/chat/s2/canvas/p1/g1'))
    expect(routeIdentity('/chat/s1/canvas/p1/g1')).not.toBe(routeIdentity('/chat/s1/canvas/p2/g1'))
    // 进出四栏 / 整屏编辑器也不是"同一块内容"
    expect(routeIdentity('/chat/s1')).not.toBe(routeIdentity('/chat/s1/canvas/p1/g1'))
    expect(routeIdentity('/projects/p1/canvas/pg1')).not.toBe(
      routeIdentity('/chat/s1/canvas/p1/g1'),
    )
  })

  it('canvasPageInPath：四栏那一屏开着哪一页（换会话时带着它走）', () => {
    expect(canvasPageInPath('/chat/s1/canvas/p1/g1')).toEqual({ projectId: 'p1', pageId: 'g1' })
    expect(canvasPageInPath('/chat/s1')).toBeNull()
    expect(canvasPageInPath('/projects/p1/canvas/pg1')).toBeNull()
  })

  it('keepsSidebarInEditor：「浏览产物」那一趟别收侧栏（用户 2026-11-19）', () => {
    expect(keepsSidebarInEditor({ editorSidebar: 'keep' })).toBe(true)
    expect(keepsSidebarInEditor(null)).toBe(false)
    expect(keepsSidebarInEditor(undefined)).toBe(false)
    expect(keepsSidebarInEditor({ editorSidebar: 'other' })).toBe(false)
    expect(keepsSidebarInEditor('keep')).toBe(false)
  })

  it('browseArtifactsTarget：同项目会话开着就留四栏，跨项目 / 没会话才整屏（用户 2026-11-19）', () => {
    // 有会话、且是同一个项目 → 四栏里换页（对话栏留着）
    expect(browseArtifactsTarget('/chat/s1', 'p1', 'g1', () => 'p1')).toEqual({
      path: '/chat/s1/canvas/p1/g1',
      keepSidebar: false,
    })
    // 已经在四栏里，也是同一条（换页）
    expect(browseArtifactsTarget('/chat/s1/canvas/p1/g0', 'p1', 'g1', () => 'p1').path).toBe(
      '/chat/s1/canvas/p1/g1',
    )
    // 跨项目 → 整屏编辑器，且带"别收侧栏"
    expect(browseArtifactsTarget('/chat/s1/canvas/p1/g0', 'p2', 'g1', () => 'p1')).toEqual({
      path: '/projects/p2/canvas/g1',
      keepSidebar: true,
    })
    // 没开会话 → 整屏编辑器
    expect(browseArtifactsTarget('/projects/p1', 'p1', 'g1', () => undefined)).toEqual({
      path: '/projects/p1/canvas/g1',
      keepSidebar: true,
    })
  })

  it('splitSlidesIn：从整屏编辑器进四栏，对话栏从左边滑进来（用户 2026-11-19）', () => {
    expect(splitSlidesIn({ splitEnter: 'slide' })).toBe(true)
    expect(splitSlidesIn(null)).toBe(false)
    expect(splitSlidesIn({ splitEnter: 'other' })).toBe(false)
    expect(splitSlidesIn({ editorSidebar: 'keep' })).toBe(false)
  })

  it('pageEditorInPath：整屏页面编辑器开着哪一页（点会话时带进四栏）', () => {
    expect(pageEditorInPath('/projects/p1/canvas/g1')).toEqual({ projectId: 'p1', pageId: 'g1' })
    expect(pageEditorInPath('/projects/p1')).toBeNull()
    expect(pageEditorInPath('/chat/s1/canvas/p1/g1')).toBeNull()
  })

  it('其余路由就是 pathname 本身', () => {
    expect(routeIdentity('/chat/s1')).toBe('/chat/s1')
    expect(routeIdentity('/datasets/d1')).toBe('/datasets/d1')
  })
})

describe('chatFrameIdentity（进 / 出四栏不重播整帧淡入）', () => {
  it('同一段会话的对话页与四栏是同一帧（宽度动画 + 栏头切换自己在演）', () => {
    expect(chatFrameIdentity('/chat/s1')).toBe(chatFrameIdentity('/chat/s1/canvas/p1/g1'))
    expect(chatFrameIdentity('/chat/s1/canvas/p1/g1')).toBe(
      chatFrameIdentity('/chat/s1/canvas/p1/g2'),
    )
  })

  it('换会话 / 其他路由仍按 routeIdentity 分帧', () => {
    expect(chatFrameIdentity('/chat/s1')).not.toBe(chatFrameIdentity('/chat/s2'))
    expect(chatFrameIdentity('/datasets/d1')).toBe(routeIdentity('/datasets/d1'))
  })
})

describe('skeletonVariantForRoute', () => {
  it('三栏落地先给工作台骨架（中间那块是画布）', () => {
    expect(skeletonVariantForRoute('/chat/s1/canvas/p1/pg1')).toBe('workbench')
    expect(skeletonVariantForRoute('/chat/s1')).toBe('conversation')
  })
})

describe('edgeInset（内容列两侧的**附加**内边距）', () => {
  it('全宽页面附加 0（`.ws-topbar` 自己的 12 就是总下限）', () => {
    expect(edgeInset(0)).toBe(0)
    expect(edgeInset(-4)).toBe(0)
  })

  it('宽栏页面照用算出来的附加量（总 = 附加 + 12）', () => {
    expect(edgeInset(12)).toBe(12)
    expect(edgeInset(148.4)).toBe(148)
  })
})

describe('contextInset（顶栏 context 的**附加**左内边距）', () => {
  it('全宽页面附加 0 → 总 12（= EDGE_MIN_INSET）', () => {
    expect(contextInset(0)).toBe(0)
    expect(contextInset(0) + 12).toBe(EDGE_MIN_INSET)
  })

  it('宽栏页面（含 1440 居中偏移）照用算出来的值 → 总 24，对齐 frame 内边距', () => {
    expect(contextInset(12)).toBe(12)
    expect(contextInset(12) + 12).toBe(24)
    expect(contextInset(96.6)).toBe(97)
  })

  it('侧栏收起时让开窗口红绿灯的附加量更大就以它为准', () => {
    expect(contextInset(0, 190)).toBe(190)
    expect(contextInset(96, 190)).toBe(190)
    expect(contextInset(0, -8)).toBe(0)
  })
})

describe('isPageEditorRoute', () => {
  it('项目 / 页面两个 id 都在才算页面编辑器', () => {
    expect(isPageEditorRoute('/projects/p1/canvas/pg1')).toBe(true)
    expect(isPageEditorRoute('/projects/p1/canvas')).toBe(false) // 回概览的跳转
    expect(isPageEditorRoute('/projects/p1')).toBe(false)
    expect(isPageEditorRoute('/datasets/d1')).toBe(false)
    expect(isPageEditorRoute('/projects/p1/canvas/pg1/extra')).toBe(false)
  })
})

describe('shouldHideSidebar', () => {
  it('用户自己收起过 → 一直收起', () => {
    expect(shouldHideSidebar(true, false, false)).toBe(true)
    expect(shouldHideSidebar(true, true, true)).toBe(true)
  })

  it('进页面编辑器 → 自动收起（用户 2026-10-10）', () => {
    expect(shouldHideSidebar(false, true, false)).toBe(true)
  })

  it('在编辑器里手动展开过 → 不再替他收；离开编辑器回到用户偏好', () => {
    expect(shouldHideSidebar(false, true, true)).toBe(false)
    expect(shouldHideSidebar(false, false, true)).toBe(false)
  })
})
