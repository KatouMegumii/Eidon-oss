import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ConversationSkeleton } from './ConversationSkeleton'
import { PageSkeleton } from './PageSkeleton'
import { skeletonVariantForRoute } from '../../lib/routeUtils'

/**
 * 加载态的形状（2026-10-30）。
 *
 * 用户："为什么会有俩载入动画？……有些位置能跟数据预览一样做框架加载的，我们优化掉"。
 * 规则：**页面/内容级**的等待一律是"内容形状的骨架"；三点只留给**带进度、可取消**的
 * 长任务（启动 splash、下载）。所以这里钉两件事：骨架真的按内容的块画出来（不是
 * 空 div），并且它仍然是一个可播报的状态（`role=status`）。
 */
describe('页面骨架', () => {
  it('标题 + 若干内容行，且是 status', () => {
    render(<PageSkeleton label="加载中" />)
    const status = screen.getByRole('status', { name: '加载中' })
    expect(status.querySelector('.page-skeleton__head')).not.toBeNull()
    // 标题 1 块 + 内容 6 行
    expect(status.querySelectorAll('.page-skeleton__body .skeleton')).toHaveLength(6)
  })
})

describe('对话历史骨架', () => {
  it('三轮「提问 + 两行回答」，文字仍在（a11y 播报）', () => {
    render(<ConversationSkeleton />)
    const status = screen.getByRole('status')
    expect(screen.getByText('载入历史…')).toBeInTheDocument()
    const turns = status.querySelectorAll('.conv-skeleton__turn')
    expect(turns).toHaveLength(3)
    for (const turn of turns) {
      // 每轮：一句提问 + 两行回答
      expect(turn.querySelectorAll('.skeleton')).toHaveLength(3)
    }
  })

  it('骨架本身对 AT 隐藏（只播报"载入历史…"）', () => {
    render(<ConversationSkeleton />)
    expect(
      screen.getByRole('status').querySelector('.conv-skeleton__rows')?.getAttribute('aria-hidden'),
    ).toBe('true')
  })
})

/**
 * 路由 → 骨架形状（2026-11-03）。
 *
 * 用户："我点数据集，会懒加载先加载的？不管刚开 app，还是后续切换路由，都能看到对的框架。"
 * 原因：路由 fallback 是所有页面共用的一张骨架。现在按目标页形状给四种，这里钉住判据 ——
 * 改路由表或加页面时，归类错了会在这里红，而不是等用户看到"闪一下不像的东西"。
 */
describe('路由骨架形状', () => {
  it('数据集列表/详情、画布、其余页面各归各的形状', () => {
    expect(skeletonVariantForRoute('/datasets')).toBe('table')
    expect(skeletonVariantForRoute('/datasets/d1')).toBe('detail')
    expect(skeletonVariantForRoute('/projects/p1/canvas/pg1')).toBe('workbench')
    // 打开一段会话 = 对话读历史的那块骨架；新建对话没有历史可读，落地是发起面
    expect(skeletonVariantForRoute('/chat/s1')).toBe('conversation')
    expect(skeletonVariantForRoute('/chat')).toBe('list')
    expect(skeletonVariantForRoute('/')).toBe('list')
    expect(skeletonVariantForRoute('/tasks')).toBe('list')
  })

  it('四种形状都真的画得出来（不是共用一套长条）', () => {
    for (const variant of ['list', 'table', 'detail', 'workbench'] as const) {
      const { container, unmount } = render(<PageSkeleton variant={variant} />)
      expect(container.querySelector(`.page-skeleton--${variant}`)).toBeTruthy()
      unmount()
    }
    const table = render(<PageSkeleton variant="table" />)
    expect(table.container.querySelectorAll('.page-skeleton__tr').length).toBeGreaterThan(3)
    table.unmount()
    const wb = render(<PageSkeleton variant="workbench" />)
    expect(wb.container.querySelectorAll('.page-skeleton__band').length).toBe(2)
    expect(wb.container.querySelectorAll('.page-skeleton__col').length).toBe(3)
    wb.unmount()
  })

  it('打开会话的路由骨架就是读历史的那块骨架（同一份组件，套着对话页的三层版面）', () => {
    // 2026-11-04 用户："会话的加载动画框架有俩"：下载代码时画一套、读历史时又画一套
    const route = render(<PageSkeleton variant="conversation" />)
    const frame = route.container.querySelector('.conv-skeleton-frame')
    expect(
      frame?.querySelector(
        '.conv-skeleton-frame__body > .conv-skeleton-frame__column > .conv-skeleton',
      ),
    ).toBeTruthy()
    expect(route.container.querySelector('.page-skeleton')).toBeNull()
    // 只有一个 status（不在外面再包一层「加载中」）
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByText('载入历史…')).toBeInTheDocument()
    // 列宽按对话页同一个函数算：jsdom 量不到列宽 → 默认 712
    expect((frame as HTMLElement).style.getPropertyValue('--conv-skeleton-width')).toBe('712px')
    const inRoute = route.container.querySelector('.conv-skeleton')!.outerHTML
    route.unmount()
    const { container } = render(<ConversationSkeleton />)
    expect(container.querySelector('.conv-skeleton')!.outerHTML).toBe(inRoute)
  })
})
