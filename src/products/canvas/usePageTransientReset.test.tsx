import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { useCanvasEditorState } from './useCanvasEditorState'
import { usePageTransientReset } from './usePageTransientReset'

/**
 * 换页不再重挂路由子树（`routeIdentity`），所以"上一页的界面态"要自己收：
 * 选区 / 右键菜单 / 预览 / 改名与确认卡 / 剪贴板。这条钉住最小的一组。
 */
function Probe() {
  const state = useCanvasEditorState()
  usePageTransientReset(state)
  return (
    <div>
      <span data-testid="selection">{state.selection.join(',')}</span>
      <span data-testid="preview">{String(state.preview)}</span>
      <span data-testid="menu">{String(state.menu !== null)}</span>
      <span data-testid="renaming">{String(state.renaming)}</span>
      <button
        type="button"
        onClick={() => {
          state.setSelection(['n1', 'n2'])
          state.setPreview(true)
          state.setMenu({ x: 1, y: 2, canvasX: 3, canvasY: 4, nodeId: null, guideId: null })
          state.setRenaming(true)
        }}
      >
        弄脏
      </button>
      <Link to="/projects/p1/canvas/pg2">换页</Link>
    </div>
  )
}

describe('换页收掉上一页的界面态', () => {
  it('选区 / 菜单 / 预览 / 改名卡都回到干净状态', async () => {
    render(
      <MemoryRouter initialEntries={['/projects/p1/canvas/pg1']}>
        <Routes>
          <Route path="/projects/:projectId/canvas/:pageId" element={<Probe />} />
        </Routes>
      </MemoryRouter>,
    )
    await userEvent.click(screen.getByRole('button', { name: '弄脏' }))
    expect(screen.getByTestId('selection').textContent).toBe('n1,n2')
    expect(screen.getByTestId('preview').textContent).toBe('true')
    expect(screen.getByTestId('menu').textContent).toBe('true')
    expect(screen.getByTestId('renaming').textContent).toBe('true')

    await userEvent.click(screen.getByRole('link', { name: '换页' }))

    expect(screen.getByTestId('selection').textContent).toBe('')
    expect(screen.getByTestId('preview').textContent).toBe('false')
    expect(screen.getByTestId('menu').textContent).toBe('false')
    expect(screen.getByTestId('renaming').textContent).toBe('false')
  })
})
