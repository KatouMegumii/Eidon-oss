import { describe, it, expect, beforeEach } from 'vitest'
import { useCallback } from 'react'
import { render, screen } from '@testing-library/react'
import {
  registerArtifactsSlot,
  resetArtifactsNav,
  setCanvasPageOpen,
  type ArtifactsPanelName,
} from '../../lib/artifactsNav'
import { CanvasArtifactsPanels } from './CanvasArtifactsPanels'

/**
 * 画布把「图层 / 组件」两块 panel 送进右侧产物栏（用户 2026-11-09）。
 *
 * 钉的是 **portal 而不是第二份实现**：落点在，就把同一份内容画过去；落点不在
 * （栏收起 / 页签没切到这一块 / 页面没打开）就什么都不画 —— 不许留一块看不见的面板。
 */

beforeEach(() => {
  resetArtifactsNav()
  document.body.innerHTML = ''
})

/** 模拟外壳那边的落点（`.ws-artifacts__panel.dash`）。 */
function Slot({ panel }: { panel: ArtifactsPanelName }) {
  const ref = useCallback((el: HTMLDivElement | null) => registerArtifactsSlot(panel, el), [panel])
  return <div ref={ref} data-testid={`slot-${panel}`} className="dash" />
}

describe('画布 → 产物栏 的 panel 落点（用户 2026-11-09）', () => {
  it('页面打开 + 落点在：两块面板各自画到自己的落点里', () => {
    setCanvasPageOpen(true)
    render(
      <>
        <Slot panel="layers" />
        <Slot panel="component" />
        <CanvasArtifactsPanels layers={<span>图层树</span>} component={<span>组件设置</span>} />
      </>,
    )

    expect(screen.getByTestId('slot-layers').textContent).toBe('图层树')
    expect(screen.getByTestId('slot-component').textContent).toBe('组件设置')
    // 内容真的在落点里（不是渲染到别处去的副本）
    expect(screen.getByTestId('slot-layers').contains(screen.getByText('图层树'))).toBe(true)
  })

  it('页面没打开：一块都不画（哪怕落点还在）', () => {
    render(
      <>
        <Slot panel="layers" />
        <CanvasArtifactsPanels layers={<span>图层树</span>} component={null} />
      </>,
    )

    expect(screen.getByTestId('slot-layers').textContent).toBe('')
    expect(screen.queryByText('图层树')).toBeNull()
  })

  it('落点不在（面板收起 / 页签没切过来）：同样不画', () => {
    setCanvasPageOpen(true)
    render(<CanvasArtifactsPanels layers={<span>图层树</span>} component={null} />)

    expect(screen.queryByText('图层树')).toBeNull()
  })
})
