import { describe, it, expect } from 'vitest'
import {
  asAskAnswersView,
  asDatasetDetailView,
  asDatasetListView,
  asLayoutView,
  asPatchView,
  asProfileView,
  asProjectListView,
  asRowsResultView,
  asTodoView,
  formatRatio,
} from './toolViews'

describe('收窄是**真的查形状**，不是 as 一下', () => {
  it('形状不对就返回 null（界面退回原始 JSON，而不是白屏）', () => {
    for (const bad of [null, undefined, 42, 'x', [], {}, { fields: 'nope' }]) {
      expect(asProfileView(bad)).toBeNull()
    }
    expect(asLayoutView({ nodes: 'nope' })).toBeNull()
    expect(asPatchView({ lines: 3 })).toBeNull()
  })

  it('缺字段的条目不会炸，缺的格子给中性值', () => {
    const view = asProfileView({
      fields: [{ name: 'a' }, { name: 'b', dtype: 'int', null_ratio: 0.5, unique_count: 3 }],
    })
    expect(view?.fields).toHaveLength(2)
    expect(view?.fields[0]).toMatchObject({ name: 'a', dtype: '', nullRatio: 0, uniqueCount: 0 })
    expect(view?.fields[1]).toMatchObject({ dtype: 'int', nullRatio: 0.5, uniqueCount: 3 })
  })

  it('数组里混进非对象也跳过（老记录里什么都有）', () => {
    const view = asProfileView({ fields: [null, 'x', { name: 'ok' }] })
    expect(view?.fields.map((f) => f.name)).toEqual(['ok'])
  })

  it('NaN / Infinity 当 0（它们不该出现在界面上）', () => {
    const view = asLayoutView({ nodes: [{ id: 'n', x: Number.NaN, w: Number.POSITIVE_INFINITY }] })
    expect(view?.nodes[0].x).toBe(0)
    expect(view?.nodes[0].w).toBe(0)
  })

  it('truncated / locked 这类布尔只认 true', () => {
    expect(asProfileView({ fields: [], truncated: 'yes' })?.truncated).toBe(false)
    expect(asLayoutView({ nodes: [], truncated: true })?.truncated).toBe(true)
    expect(asLayoutView({ nodes: [{ id: 'n', locked: 1 }] })?.nodes[0].locked).toBe(false)
  })
})

describe('三个工具各自的形状', () => {
  it('数据集画像：行数 / 字段数 / 空值比例 / 上下界', () => {
    const view = asProfileView({
      version_id: 'v1',
      row_count: 1200,
      field_count: 2,
      quality: ['有缺失值'],
      fields: [
        {
          name: 'order_id',
          dtype: 'Utf8',
          null_ratio: 0,
          unique_count: 1200,
          min: 'A1',
          max: 'Z9',
        },
        { name: 'amount', dtype: 'Float64', null_ratio: 0.0312, unique_count: 900 },
      ],
    })
    expect(view?.rowCount).toBe(1200)
    expect(view?.quality).toEqual(['有缺失值'])
    expect(view?.fields[0].min).toBe('A1')
    // 没给的上下界是 null（界面据此不显示那一格，而不是显示 "null ~ null"）
    expect(view?.fields[1].min).toBeNull()
  })

  it('页面布局：页面名与尺寸、组件几何', () => {
    const view = asLayoutView({
      page: { name: '销售看板', width: 1200, height: 840 },
      node_count: 1,
      nodes: [
        { id: 'n1', kind: 'text', name: '标题', x: 10.4, y: 20, w: 300, h: 40, locked: true },
      ],
    })
    expect(view?.pageName).toBe('销售看板')
    expect(view?.nodes[0]).toMatchObject({ kind: 'text', name: '标题', locked: true })
  })

  it('画布改动：人话那几行 + 被锁定跳过的', () => {
    const view = asPatchView({
      lines: ['新增 1', '移动 2'],
      skipped_locked: ['标题'],
      changes: [{ id: 'a' }, { id: 'b' }],
    })
    expect(view?.lines).toEqual(['新增 1', '移动 2'])
    expect(view?.skippedLocked).toEqual(['标题'])
    expect(view?.changedCount).toBe(2)
  })

  it('改动逐条带 id（界面按它渲染可点的行，点了能定位到组件）', () => {
    const view = asPatchView({
      lines: ['新增 1'],
      changes: [
        { id: 'n1', kind: 'add', label: '标题' },
        { id: 'n2', kind: 'remove', label: '旧图' },
      ],
    })
    expect(view?.changes).toEqual([
      { id: 'n1', kind: 'add', label: '标题' },
      { id: 'n2', kind: 'remove', label: '旧图' },
    ])
  })

  it('**没有 id 的改动不留**（留着只会是个点不动的行）', () => {
    const view = asPatchView({ changes: [{ kind: 'add', label: 'x' }, { id: 'ok' }] })
    expect(view?.changes.map((c) => c.id)).toEqual(['ok'])
  })

  it('认不出的 kind 落到 update（宁可标错也不给一个不存在的样式类）', () => {
    const view = asPatchView({ changes: [{ id: 'n1', kind: 'wat' }] })
    expect(view?.changes[0].kind).toBe('update')
  })
})

describe('asRowsResultView · 提示行', () => {
  it('SQL：质量标记 / 命中行数 / 耗时都按顺序进提示行', () => {
    const view = asRowsResultView({
      status: 'succeeded',
      columns: [{ name: 'n' }],
      rows: [['1']],
      row_count: 12,
      elapsed_ms: 9,
      quality: ['结果已截断'],
      truncated: false,
    })
    expect(view?.notes).toEqual(['结果已截断', '共 12 行', '用时 9ms'])
  })

  it('校验没过：没有列也认，issues 是提示行（不退回原始 JSON）', () => {
    const view = asRowsResultView({
      status: 'invalid',
      columns: [],
      rows: [],
      issues: [{ target: 'sql', code: 'not_defined', message: '表不存在：orders' }],
    })
    expect(view).not.toBeNull()
    expect(view?.columns).toEqual([])
    expect(view?.notes).toEqual(['表不存在：orders'])
  })
})

describe('asProjectListView', () => {
  it('项目清单：名字 / 描述 / 更新时间', () => {
    const view = asProjectListView({
      total: 1,
      omitted: 0,
      projects: [{ id: 'p1', name: '销售项目', description: '月度', updated_at: '2026-11-01' }],
    })
    expect(view).toEqual({
      total: 1,
      omitted: 0,
      projects: [{ name: '销售项目', description: '月度', updatedAt: '2026-11-01' }],
    })
  })

  it('形状不对就是 null', () => {
    expect(asProjectListView({ projects: [] })).toBeNull()
    expect(asProjectListView(null)).toBeNull()
  })
})

describe('asDatasetDetailView', () => {
  it('数据集名 + 版本清单（版本号 / 状态 / 行数 / 时间）', () => {
    const view = asDatasetDetailView({
      dataset: { id: 'ds1', name: '订单' },
      version_count: 2,
      versions: [
        { id: 'v2', version_num: 2, status: 'ready', row_count: 1200, created_at: '2026-11-02' },
        { id: 'v1', version_num: 1, status: 'ready', row_count: 900, created_at: '2026-11-01' },
      ],
    })
    expect(view?.name).toBe('订单')
    expect(view?.versionCount).toBe(2)
    expect(view?.versions[0]).toEqual({
      version: 'v2',
      status: 'ready',
      rows: 1200,
      createdAt: '2026-11-02',
    })
  })

  it('没有数据集名就不认', () => {
    expect(asDatasetDetailView({ dataset: {}, versions: [] })).toBeNull()
  })
})

describe('asDatasetListView', () => {
  it('认得出数据集清单（名字 / 来源 / 版本 / 行数）', () => {
    const view = asDatasetListView({
      total: 2,
      omitted: 0,
      datasets: [
        {
          id: 'ds1',
          name: '订单',
          source_kind: 'file',
          latest_version_num: 3,
          row_count: 1200,
          projects: ['销售项目'],
        },
        { id: 'ds2', name: '', source_kind: 'derived' },
      ],
    })
    expect(view?.total).toBe(2)
    expect(view?.datasets).toEqual([
      { name: '订单', source: 'file', version: 'v3', rowCount: 1200, projects: ['销售项目'] },
    ])
  })

  it('形状不对就是 null（交给原文）', () => {
    expect(asDatasetListView(null)).toBeNull()
    expect(asDatasetListView({ datasets: [] })).toBeNull()
    expect(asDatasetListView({ total: 1 })).toBeNull()
  })
})

describe('asRowsResultView', () => {
  it('列 + 行（预览与 SQL 共用），并带上截断标记', () => {
    const view = asRowsResultView({
      columns: [{ name: '月份' }, { name: '金额' }],
      rows: [
        ['1 月', '10'],
        ['2 月', '12'],
      ],
      truncated: true,
    })
    expect(view).toEqual({
      columns: ['月份', '金额'],
      rows: [
        ['1 月', '10'],
        ['2 月', '12'],
      ],
      truncated: true,
      notes: ['只显示前 2 行'],
    })
  })

  it('没有列就不认（否则空表会被当成结果）', () => {
    expect(asRowsResultView({ columns: [], rows: [] })).toBeNull()
    expect(asRowsResultView({ rows: [] })).toBeNull()
  })
})

describe('formatRatio', () => {
  it('0.1234 → 12.3%', () => {
    expect(formatRatio(0.1234)).toBe('12.3%')
    expect(formatRatio(0)).toBe('0.0%')
    expect(formatRatio(1)).toBe('100.0%')
  })
})

describe('asTodoView', () => {
  it('认得出清单，并数出完成了几项', () => {
    const view = asTodoView({
      todos: [
        { content: '读数据', status: 'completed' },
        { content: '建模', status: 'in_progress' },
      ],
      counts: { pending: 0, in_progress: 1, completed: 1 },
    })

    expect(view).toMatchObject({ total: 2, completed: 1 })
    expect(view?.todos[1]).toEqual({ content: '建模', status: 'in_progress' })
  })

  it('认不出的状态按 pending；空行不画（画出来只是一条空线）', () => {
    const view = asTodoView({
      todos: [
        { content: '建模', status: 'weird' },
        { content: '  ', status: 'pending' },
      ],
    })

    expect(view?.todos).toEqual([{ content: '建模', status: 'pending' }])
  })

  it('没有有效条目就不认（别把空清单画成一张卡片）', () => {
    expect(asTodoView({ todos: [] })).toBeNull()
    expect(asTodoView({ todos: 'nope' })).toBeNull()
    expect(asTodoView(null)).toBeNull()
  })
})

describe('asAskAnswersView', () => {
  it('把答案对回问题文字（答过的卡片要能回看）', () => {
    const view = asAskAnswersView({
      questions: [{ id: 'q1', question: '用哪个数据集？' }],
      answers: [{ questionId: 'q1', selected: ['订单'], custom: '近 30 天' }],
    })

    expect(view?.items).toEqual([
      { question: '用哪个数据集？', selected: ['订单'], custom: '近 30 天' },
    ])
  })

  it('对不上问题的答案（老记录 / 换了形状）直接丢掉', () => {
    expect(
      asAskAnswersView({
        questions: [{ id: 'q1', question: '用哪个数据集？' }],
        answers: [{ questionId: 'q9', selected: ['订单'] }],
      }),
    ).toBeNull()
  })

  it('空自定义答案不占一格', () => {
    const view = asAskAnswersView({
      questions: [{ id: 'q1', question: '用哪个数据集？' }],
      answers: [{ questionId: 'q1', selected: ['订单'], custom: '' }],
    })
    expect(view?.items[0].custom).toBeNull()
  })
})
