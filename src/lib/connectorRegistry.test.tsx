import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import {
  getImportSource,
  getSourceRenderer,
  listCredentialCards,
  listImportSources,
  registerCredentialCard,
  registerImportSource,
  registerSourceRenderer,
  useConnectorBoot,
} from './connectorRegistry'

/**
 * 连接器注册表（OS-01）：按 id 查表、按注册顺序列出、同 id 覆盖、启动恢复跑一次并在卸载时清理。
 * 用例里的 id 都带 `probe_` 前缀，不与内部连接器撞名（注册表是模块级单例）。
 */
const Wizard = () => null
const Card = () => null

describe('connectorRegistry', () => {
  it('查不到的 id 返回 undefined（= 插件没装）', () => {
    expect(getImportSource('probe_missing')).toBeUndefined()
    expect(getSourceRenderer('probe_missing')).toBeUndefined()
  })

  it('导入来源按注册顺序列出，同一个 id 再注册是覆盖、不会多一条', () => {
    registerImportSource({ id: 'probe_a', label: 'A', icon: null, Wizard })
    registerImportSource({ id: 'probe_b', label: 'B', icon: null, Wizard, wide: true })
    registerImportSource({ id: 'probe_a', label: 'A2', icon: null, Wizard })
    const probes = listImportSources().filter((s) => s.id.startsWith('probe_'))
    expect(probes.map((s) => [s.id, s.label])).toEqual([
      ['probe_a', 'A2'],
      ['probe_b', 'B'],
    ])
    expect(getImportSource('probe_b')?.wide).toBe(true)
  })

  it('来源渲染按 kind 查', () => {
    registerSourceRenderer({
      kind: 'probe_kind',
      label: '探针',
      icon: null,
      lineage: (d) => ({ name: d?.file_name ?? '无', meta: '', tooltip: '' }),
      usageLabel: () => '用途名',
    })
    const r = getSourceRenderer('probe_kind')
    expect(r?.lineage(null).name).toBe('无')
    expect(r?.usageLabel(null)).toBe('用途名')
  })

  it('useConnectorBoot：挂载时跑每个 restoreOnBoot 一次，卸载时调它返回的清理', () => {
    const cleanup = vi.fn()
    const restore = vi.fn(() => cleanup)
    registerCredentialCard({ id: 'probe_card', Card, restoreOnBoot: restore })
    registerCredentialCard({ id: 'probe_plain', Card })
    expect(listCredentialCards().map((c) => c.id)).toEqual(
      expect.arrayContaining(['probe_card', 'probe_plain']),
    )

    function Boot() {
      useConnectorBoot()
      return null
    }
    const view = render(<Boot />)
    expect(restore).toHaveBeenCalledTimes(1)
    expect(cleanup).not.toHaveBeenCalled()
    view.unmount()
    expect(cleanup).toHaveBeenCalledTimes(1)
  })
})
