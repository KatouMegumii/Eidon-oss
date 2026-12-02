import { describe, it, expect, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { StepDisplayPanel } from './StepDisplayPanel'
import { useStepDisplayStore } from '../../../store/stepDisplayStore'
import { readStepDisplay } from '../../../lib/ai/stepDisplay'

beforeEach(() => {
  useStepDisplayStore.setState({ mode: 'standard', timing: 'completion' })
  window.localStorage.clear()
})

describe('StepDisplayPanel', () => {
  it('说明只写当前那一档（不是四段并列解释）', () => {
    render(<StepDisplayPanel />)
    expect(screen.getByText('过程收进组头，运行中显示明细')).toBeInTheDocument()
    expect(screen.queryByText('只留组头，不显示运行明细')).toBeNull()
    expect(screen.queryByText('不分组，过程行一直可见')).toBeNull()
  })

  it('选档位当场生效并落盘', () => {
    render(<StepDisplayPanel />)
    fireEvent.click(screen.getByRole('button', { name: '工作步骤详细程度' }))
    fireEvent.click(screen.getByRole('option', { name: '完全展开' }))

    expect(useStepDisplayStore.getState().mode).toBe('verbose')
    expect(readStepDisplay(window.localStorage).mode).toBe('verbose')
    // 说明跟着换
    expect(screen.getByText('不分组，过程行一直可见')).toBeInTheDocument()
  })

  it('收起时机也是当场生效', () => {
    render(<StepDisplayPanel />)
    fireEvent.click(screen.getByRole('button', { name: '过程收起时机' }))
    fireEvent.click(screen.getByRole('option', { name: '下次有新消息时' }))

    expect(useStepDisplayStore.getState().timing).toBe('next-input')
    expect(readStepDisplay(window.localStorage).timing).toBe('next-input')
  })
})
