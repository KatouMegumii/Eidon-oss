import { describe, it, expect, vi, beforeEach } from 'vitest'
import { COMMANDS, registerCommand, runCommand } from './commands'
import { hasCommand, listCommands, clearCommands } from './commands.testkit'

describe('command registry', () => {
  beforeEach(() => {
    clearCommands()
  })

  it('runs a registered command with context', () => {
    const run = vi.fn()
    registerCommand({ id: COMMANDS.createPage, label: '新建页面', run })

    const ok = runCommand(COMMANDS.createPage, { projectId: 'p1' })
    expect(ok).toBe(true)
    expect(run).toHaveBeenCalledWith({ projectId: 'p1' })
  })

  it('returns false for unregistered commands', () => {
    expect(runCommand(COMMANDS.refresh)).toBe(false)
  })

  it('reports whether a handler exists', () => {
    expect(hasCommand(COMMANDS.createProject)).toBe(false)
    registerCommand({ id: COMMANDS.createProject, label: '新建项目', run: () => {} })
    expect(hasCommand(COMMANDS.createProject)).toBe(true)
  })

  it('lists registered commands for menu building', () => {
    registerCommand({ id: COMMANDS.refresh, label: '刷新', run: () => {} })
    registerCommand({ id: COMMANDS.export, label: '导出', run: () => {} })
    expect(
      listCommands()
        .map((c) => c.id)
        .sort(),
    ).toEqual(['export', 'refresh'])
  })

  it('last registration wins', () => {
    const a = vi.fn()
    const b = vi.fn()
    registerCommand({ id: COMMANDS.back, label: '后退', run: a })
    registerCommand({ id: COMMANDS.back, label: '后退', run: b })
    runCommand(COMMANDS.back)
    expect(a).not.toHaveBeenCalled()
    expect(b).toHaveBeenCalledTimes(1)
  })
})
