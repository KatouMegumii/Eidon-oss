import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 测试文件规模棘轮（2026-10-23，Batch 1）。
 *
 * 2026-10-23 实测：8 个测试文件 >800 行，其中 5 个 >1000（最大
 * `PageEditorPage.test.tsx` 3,411 行）。测试多不是问题，**单个文件长到几千行**才是：
 * 一个 describe 里塞了几十个场景，改一处要先滚三屏。
 *
 * cap 是**上限**：涨了红；缩了不用急着改 cap（降到 1000 以下才必须删条目）。
 * 拆的时候按行为切（画布手势 / 预览 / 图层树…），别按"前半段 / 后半段"切。
 */

const ROOT = process.cwd()
const SRC = resolve(ROOT, 'src')
const TEST = /\.test\.(ts|tsx)$/

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (TEST.test(entry.name)) out.push(full)
  }
  return out
}

const rel = (p: string) => relative(ROOT, p).split(sep).join('/')
const FILES = walk(SRC).map(rel).sort()

const BASELINE: Record<string, number> = {}

const LIMIT = 1000
const lines = (p: string) => readFileSync(resolve(ROOT, p), 'utf8').split('\n').length - 1

describe('测试 · 单文件规模', () => {
  it(`测试文件不超过 ${LIMIT} 行（历史欠账见 BASELINE）`, () => {
    const offenders = FILES.filter((p) => lines(p) > LIMIT)
      .filter((p) => BASELINE[p] === undefined || lines(p) > BASELINE[p])
      .map((p) => `${p}（${lines(p)} 行）`)
    expect(offenders.sort(), '测试文件涨了：按行为拆开，别继续往里堆').toEqual([])
  })

  it('降到上限以下后必须删条目（棘轮只许变短）', () => {
    const stale = Object.keys(BASELINE).filter((p) => lines(p) <= LIMIT)
    expect(stale.sort(), '这些测试文件已经 ≤1000 行：删掉条目，让棘轮收一格').toEqual([])
  })
})
