import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import {
  getImportSource,
  getSourceRenderer,
  getEndpointExtension,
  listConnectionRows,
  listConnectionTypes,
  listEndpointPresets,
  listImportSources,
  registerAccountLink,
  registerConnectionRow,
  registerConnectionType,
  registerEndpointExtension,
  registerEndpointPreset,
  registerImportSource,
  registerSourceRenderer,
  useConnectorBoot,
} from './connectorRegistry'

/**
 * 连接器注册表（OS-01）：按 id 查表、按注册顺序列出、同 id 覆盖、启动恢复跑一次并在卸载时清理。
 * 用例里的 id 都带 `probe_` 前缀，不与内部连接器撞名（注册表是模块级单例）。
 */
const Wizard = () => null
const Row = () => null
const Extend = () => null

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

  it('设置侧：连接行按注册顺序列出，端点扩展按 provider 查', () => {
    registerConnectionRow({ id: 'probe_row_a', Row })
    registerConnectionRow({ id: 'probe_row_b', Row })
    registerEndpointExtension({ provider: 'probe_provider', Extend })
    expect(
      listConnectionRows()
        .map((r) => r.id)
        .filter((id) => id.startsWith('probe_row')),
    ).toEqual(['probe_row_a', 'probe_row_b'])
    expect(getEndpointExtension('probe_provider')?.Extend).toBe(Extend)
    expect(getEndpointExtension('probe_missing')).toBeUndefined()
  })

  it('新增的类型格子：连接类型与端点预设各按注册顺序列出，同 id 覆盖', () => {
    const onAdd = () => {}
    registerConnectionType({ id: 'probe_type_a', label: 'A', icon: null, onAdd })
    registerConnectionType({ id: 'probe_type_b', label: 'B', icon: null, onAdd })
    registerConnectionType({ id: 'probe_type_a', label: 'A2', icon: null, onAdd })
    registerEndpointPreset({ id: 'probe_preset', label: 'P', icon: null, onAdd, rowId: 'ep-1' })
    expect(
      listConnectionTypes()
        .filter((t) => t.id.startsWith('probe_type'))
        .map((t) => [t.id, t.label]),
    ).toEqual([
      ['probe_type_a', 'A2'],
      ['probe_type_b', 'B'],
    ])
    expect(listEndpointPresets().find((p) => p.id === 'probe_preset')?.rowId).toBe('ep-1')
  })

  it('useConnectorBoot：连接行 / 端点扩展 / 关联账号的 restoreOnBoot 挂载时各跑一次，卸载时清理', () => {
    const cleanup = vi.fn()
    const restore = vi.fn(() => cleanup)
    const restoreLink = vi.fn()
    const restoreExt = vi.fn()
    registerConnectionRow({ id: 'probe_boot', Row, restoreOnBoot: restore })
    registerConnectionRow({ id: 'probe_plain', Row })
    registerEndpointExtension({ provider: 'probe_boot', Extend, restoreOnBoot: restoreExt })
    registerAccountLink({ id: 'probe_boot', label: '探针', Row, restoreOnBoot: restoreLink })

    function Boot() {
      useConnectorBoot()
      return null
    }
    const view = render(<Boot />)
    expect(restore).toHaveBeenCalledTimes(1)
    expect(restoreExt).toHaveBeenCalledTimes(1)
    expect(restoreLink).toHaveBeenCalledTimes(1)
    expect(cleanup).not.toHaveBeenCalled()
    view.unmount()
    expect(cleanup).toHaveBeenCalledTimes(1)
  })
})
