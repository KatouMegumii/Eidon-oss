import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 大文件棘轮（2026-10-22，7 项优化的 #7）。
 *
 * 背景：2026-10 的一次模块收口点了四个"太大"的文件
 * （AgentWindow / DataVersionPreview / JoinCanvas / CompositeDatasetWizard）。
 * 这一轮已经各开了刀，把渲染块搬了出去 —— 这张表把当时的行数钉住：
 *
 * **只许变小**。往这些文件里再加东西（尤其是加回已经被拆出去的渲染块）会在这里红，
 * 逼着人先想"这段该进哪个文件"，而不是继续往里堆。
 *
 * 2026-10-23：Prettier 全仓格式化把长行拆开，`JoinCanvas` +8、`useCanvasEditor` +100、
 * `useCredentialsPage` +10（代码未增）。三条 cap 按格式化后的实际行数收口；**除格式变化外
 * 不许调大**。
 *
 * 减小了就把数字改小（改小永远是欢迎的）。
 */
const LIMITS: Record<string, number> = {
  'src/products/agent/AgentWindow.tsx': 996,
  'src/features/import/DataVersionPreview.tsx': 1296,
  'src/features/modeling/JoinCanvas.tsx': 1093,
  'src/features/modeling/CompositeDatasetWizard.tsx': 2044,
  // Prettier 换行越过 400 线的两个（代码未增；拆分后和 structure.test 的 BASELINE 一起删）
  'src/products/canvas/useCanvasEditor.tsx': 472,
}

/** 已经拆出去的那几个文件：不许被"顺手并回去"。 */
const EXTRACTED: Record<string, string> = {
  'src/products/agent/MessageRow.tsx':
    'AgentWindow 的消息行（UserMessage / AssistantMessage / ErrorRow）',
  'src/products/agent/useAgentComposer.ts': 'AgentWindow 的输入卡状态（草稿 / 发送 / 回车 / 粘贴）',
  'src/features/import/PreviewProfile.tsx':
    'DataVersionPreview 的列画像（PctRow / ColumnProfile / RatioChart）',
  'src/features/import/columnWidth.ts': 'DataVersionPreview 的列宽估算（纯函数，可单测）',
  'src/features/modeling/JoinCards.tsx': 'JoinCanvas 的胶囊与来源卡片（JoinPill / SourceCard）',
  'src/features/modeling/CompositeSummaryStep.tsx': '向导的确认页',
}

function lines(rel: string): number {
  // 与 `wc -l` 同口径：数换行符，末尾那个换行不算多一行
  const text = readFileSync(resolve(process.cwd(), rel), 'utf8')
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
}

describe('大文件只许变小（#7 的棘轮）', () => {
  it('大文件都不许超过拆分后的行数', () => {
    const grown = Object.entries(LIMITS)
      .map(([rel, limit]) => ({ rel, limit, now: lines(rel) }))
      .filter((r) => r.now > r.limit)
      .map((r) => `${r.rel}: ${r.now} 行（上限 ${r.limit}）`)
    expect(
      grown,
      '这些文件只许变小。新东西请放进已经拆出来的子文件，或者再拆一刀后把上限调小',
    ).toEqual([])
  })

  it('拆出去的子文件还在，且不是空壳', () => {
    for (const [rel, why] of Object.entries(EXTRACTED)) {
      expect(existsSync(resolve(process.cwd(), rel)), `${rel} 不见了（${why}）`).toBe(true)
      expect(lines(rel), `${rel} 空得可疑（${why}）`).toBeGreaterThan(20)
    }
  })
})
