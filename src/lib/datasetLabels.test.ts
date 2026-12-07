import { describe, it, expect } from 'vitest'
import { registerSourceRenderer } from './connectorRegistry'
import { formatRowCount, sourceKindLabel, VERSION_STATUS_LABELS } from './datasetLabels'

describe('formatRowCount', () => {
  it('returns — for null', () => expect(formatRowCount(null)).toBe('—'))
  it('returns — for undefined', () => expect(formatRowCount(undefined)).toBe('—'))
  it('formats small numbers', () => expect(formatRowCount(42)).toBe('42 行'))
  it('formats thousands', () => expect(formatRowCount(1500)).toBe('1.5K 行'))
  it('formats millions', () => expect(formatRowCount(2_400_000)).toBe('2.4M 行'))
})

describe('sourceKindLabel', () => {
  it('labels the three core kinds without any connector', () => {
    expect(sourceKindLabel('file')).toBe('文件')
    expect(sourceKindLabel('manual')).toBe('粘贴数据')
    expect(sourceKindLabel('derived')).toBe('复合')
  })
  it('labels registered connector kinds from the registry', () => {
    registerSourceRenderer({
      kind: 'probe_kind',
      label: '探针来源',
      icon: null,
      lineage: () => ({ name: '', meta: '', tooltip: '' }),
      usageLabel: () => '',
    })
    expect(sourceKindLabel('probe_kind')).toBe('探针来源')
  })
  it('falls back to the raw kind when no connector is installed', () => {
    expect(sourceKindLabel('not_installed')).toBe('not_installed')
  })
})

describe('VERSION_STATUS_LABELS', () => {
  it('has a label for every status', () => {
    const statuses = ['creating', 'ready', 'failed'] as const
    for (const s of statuses) {
      expect(VERSION_STATUS_LABELS[s]).toBeTruthy()
    }
  })
})
