import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DatasetUsageModal } from './DatasetUsageModal'
import { registerSourceRenderer } from '../../../lib/connectorRegistry'
import type { DatasetDetail, DatasetSourceDetail, DatasetUsage } from '../../../lib/datasetApi'

/**
 * 使用情况弹窗是**手写壳**（不是共享 `<Modal>`）：它的工具栏/底栏要"全出血"——
 * 自己的分隔线贴到弹窗左右边缘，所以不能塞进带 20px 内边距的 `.modal__body`。
 * 它缺的只是 Esc，当时用 `useModalDismiss` 补上，**DOM 一个字节没动**（2026-11-04 起 Esc 由 `DialogLayer` 管）。
 */
const detail = {
  id: 'd1',
  name: '订单明细',
  source_kind: 'file',
  version_count: 1,
  latest_version_id: 'v1',
} as unknown as DatasetDetail
const usage = {
  referenced_by_projects: ['p1'],
  referenced_by_project_names: ['暑期经营分析'],
  referenced_by_charts: 0,
  referenced_by_pages: 0,
} as unknown as DatasetUsage
const sourceDetail = null as DatasetSourceDetail | null

function setup() {
  const onClose = vi.fn()
  const view = render(
    <DatasetUsageModal
      detail={detail}
      usage={usage}
      sourceDetail={sourceDetail}
      onClose={onClose}
      onOpenProject={vi.fn()}
    />,
  )
  const overlay = document.querySelector('.modal-overlay') as HTMLElement
  return { onClose, overlay, view }
}

describe('DatasetUsageModal · 手写壳（全出血）也要有 Esc', () => {
  it('Esc 关掉它（原来这个壳没有 Esc）', async () => {
    const { onClose } = setup()
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('点遮罩关掉、点工具栏不关（只有点在遮罩本体上才算）', async () => {
    const { onClose, overlay } = setup()
    await userEvent.click(screen.getByText('来源与引用'))
    expect(onClose).not.toHaveBeenCalled()
    await userEvent.click(overlay)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('结构没被改动：四个块都还是 `.modal--lineage` 的直接子项（全出血靠这个）', () => {
    setup()
    const modal = document.querySelector('.modal--lineage') as HTMLElement
    // 内容区**本来就是**一个 `.modal__body`（带 `usage-body` 再覆盖内边距）——它夹在
    // 工具栏与底栏中间，不是把整块包起来的那一层。换共享 Modal 会**再多一层** 20px 内边距的外壳，
    // 把工具栏/底栏那两条"贴边"的分隔线从边上推开，所以这个弹窗保持手写壳。
    expect([...modal.children].map((el) => el.className.split(' ')[0])).toEqual([
      'modal__header',
      'usage-toolbar',
      'modal__body',
      'usage-footer',
    ])
    expect(modal.querySelector('.usage-toolbar')?.parentElement).toBe(modal)
    expect(modal.querySelector('.usage-footer')?.parentElement).toBe(modal)
    expect(modal.querySelectorAll(':scope > .modal__body')).toHaveLength(1)
  })

  it('关闭按钮与共享 Modal 是同一枚图标', () => {
    setup()
    const close = screen.getByRole('button', { name: '关闭' })
    expect(close.querySelector('svg')).not.toBeNull()
    expect(close.textContent?.trim()).toBe('')
  })
})

describe('DatasetUsageModal · 来源名查连接器注册表（OS-01）', () => {
  function renderKind(kind: string) {
    render(
      <DatasetUsageModal
        detail={{ ...detail, source_kind: kind } as DatasetDetail}
        usage={usage}
        sourceDetail={sourceDetail}
        onClose={vi.fn()}
        onOpenProject={vi.fn()}
      />,
    )
  }

  it('注册过的来源用它自己的 usageLabel', async () => {
    registerSourceRenderer({
      kind: 'probe_usage',
      label: '探针',
      icon: null,
      lineage: () => ({ name: '探针', meta: '', tooltip: '' }),
      usageLabel: () => '探针报表',
    })
    renderKind('probe_usage')
    await userEvent.click(screen.getByText('列表视图'))
    expect(screen.getAllByText('探针报表').length).toBeGreaterThan(0)
  })

  it('插件没装的来源不崩，按通用兜底显示', async () => {
    renderKind('probe_not_installed')
    await userEvent.click(screen.getByText('列表视图'))
    expect(screen.getAllByText('粘贴数据').length).toBeGreaterThan(0)
  })
})
