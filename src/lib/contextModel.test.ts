import { describe, it, expect } from 'vitest'
import { resolvePageContext } from './contextModel'

describe('resolvePageContext', () => {
  it('resolves root-level pages to current-only contexts', () => {
    expect(resolvePageContext('/')).toEqual({ parent: null, current: '首页' })
    expect(resolvePageContext('/datasets')).toEqual({ parent: null, current: '数据集' })
    expect(resolvePageContext('/tasks')).toEqual({ parent: null, current: '任务中心' })
    expect(resolvePageContext('/templates')).toEqual({ parent: null, current: '模板' })
    expect(resolvePageContext('/settings')).toEqual({ parent: null, current: '外观' })
    expect(resolvePageContext('/settings/stats')).toEqual({
      parent: null,
      current: '账户与连接',
    })
    expect(resolvePageContext('/settings/usage')).toEqual({ parent: null, current: '用量' })
    expect(resolvePageContext('/settings/shortcuts')).toEqual({ parent: null, current: '快捷键' })
  })

  it('resolves dataset detail as 数据集 / <name>', () => {
    expect(resolvePageContext('/datasets/ds1', { datasetName: '订单数据' })).toEqual({
      parent: '数据集',
      current: '订单数据',
    })
    // Unknown dataset id still gets the 数据集 parent.
    expect(resolvePageContext('/datasets/ds1')).toEqual({
      parent: '数据集',
      current: '数据集详情',
    })
  })

  it('resolves project overview as <project> / 概览', () => {
    expect(resolvePageContext('/projects/p1', { projectName: 'Test1' })).toEqual({
      parent: 'Test1',
      current: '概览',
    })
  })

  it('对话里点开的页面（三栏）：父级仍是项目，当前是页面', () => {
    expect(resolvePageContext('/chat/s1/canvas/p1/pg1', { projectName: 'Test1' })).toEqual({
      parent: 'Test1',
      current: '页面',
    })
    // 拿不到项目名时退回地址里的项目 id（不显示成整条路径）
    expect(resolvePageContext('/chat/s1/canvas/p1/pg1')).toEqual({
      parent: 'p1',
      current: '页面',
    })
  })

  it('resolves project data page as <project> / 数据', () => {
    expect(resolvePageContext('/projects/p1/data', { projectName: 'Test1' })).toEqual({
      parent: 'Test1',
      current: '数据',
    })
  })

  it('resolves the page editor as <project> / 页面（页面自己再把 current 换成页面名）', () => {
    expect(resolvePageContext('/projects/p1/canvas/pg1', { projectName: 'Test1' })).toEqual({
      parent: 'Test1',
      current: '页面',
    })
  })

  it('falls back to the raw project id when the project name is unknown', () => {
    expect(resolvePageContext('/projects/p1')).toEqual({ parent: 'p1', current: '概览' })
  })

  it('resolves the project analyses list and editor to <project> / 分析', () => {
    expect(resolvePageContext('/projects/p1/analyses', { projectName: 'Test1' })).toEqual({
      parent: 'Test1',
      current: '分析',
    })
    // 编辑器路径同样归到「分析」（页面会用 usePageContextNode 把标题换成分析名）。
    expect(resolvePageContext('/projects/p1/analyses/c1', { projectName: 'Test1' })).toEqual({
      parent: 'Test1',
      current: '分析',
    })
  })

  it('resolves arbitrary project sub-pages to the page segment', () => {
    expect(resolvePageContext('/projects/p1/销售分析', { projectName: 'Test1' })).toEqual({
      parent: 'Test1',
      current: '销售分析',
    })
  })
})

describe('设置里的子页：不再把路径当标题（2026-11-16）', () => {
  it('工作区是单级页', () => {
    expect(resolvePageContext('/settings/workspace')).toEqual({ parent: null, current: '工作区' })
  })

  it('记忆是单级页', () => {
    expect(resolvePageContext('/settings/memory')).toEqual({ parent: null, current: '记忆' })
  })

  it('快捷键三个作用域：父级是「快捷键」，当前是那一档', () => {
    expect(resolvePageContext('/settings/shortcuts/app')).toEqual({
      parent: '快捷键',
      current: 'Eidon',
    })
    expect(resolvePageContext('/settings/shortcuts/editor')).toEqual({
      parent: '快捷键',
      current: '代码编辑器',
    })
    expect(resolvePageContext('/settings/shortcuts/canvas')).toEqual({
      parent: '快捷键',
      current: '页面编辑器',
    })
  })
})
