import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { INVENTORY } from './guardInventory.testkit'

/**
 * 守卫清单与真实守卫文件的同步（2026-10-29 立，交付计划 ②「判据↔守卫可指认」）。
 *
 * `docs/ENGINEERING.md` §9 的守卫表必须**不漏**（每个守卫文件都登记、只登记一次）、
 * **不空**（表里的路径都存在）。新加的守卫没登记，下一个人就不知道它在守什么。
 */

const ROOT = process.cwd()
const ENGINEERING = resolve(ROOT, 'docs/ENGINEERING.md')

/** 表格里第一格是 `` `src/...test.ts` `` 的行 → 守卫路径。 */
function listedGuards(text: string): string[] {
  const out: string[] = []
  for (const line of text.split('\n')) {
    const cells = line.split('|').map((c) => c.trim())
    if (cells.length < 4 || !cells[1].startsWith('`src/')) continue
    const path = cells[1].replace(/^`|`$/g, '')
    if (/\.test\.tsx?$/.test(path)) out.push(path)
  }
  return out
}

function expectSameAsInventory(listed: string[], doc: string) {
  const dup = listed.filter((p, i) => listed.indexOf(p) !== i)
  const missing = INVENTORY.filter((p) => !listed.includes(p))
  const unknown = [...new Set(listed)].filter((p) => !INVENTORY.includes(p))
  expect(dup.sort(), `同一个守卫在 ${doc} 里登记了两次`).toEqual([])
  expect(missing.sort(), `这些守卫没在 ${doc} 里登记`).toEqual([])
  expect(unknown.sort(), `${doc} 里有守卫清单之外的文件（或路径拼错）`).toEqual([])
  const dead = [...new Set(listed)].filter((p) => !existsSync(resolve(ROOT, p)))
  expect(dead.sort(), `${doc} 在指不存在的文件`).toEqual([])
}

describe('守卫清单 —— ENGINEERING §9 与真实守卫同步', () => {
  it('守卫清单不是空的（否则后面几条是假绿）', () => {
    expect(INVENTORY.length, '扫不到守卫文件，扫描逻辑大概坏了').toBeGreaterThanOrEqual(30)
  })

  it('每个守卫文件都在 §9 登记、只登记一次、路径都存在', () => {
    const text = readFileSync(ENGINEERING, 'utf8')
    const start = text.indexOf('## 9. Guards')
    expect(start, 'ENGINEERING.md 里找不到 §9').toBeGreaterThan(-1)
    expectSameAsInventory(listedGuards(text.slice(start)), 'docs/ENGINEERING.md §9')
  })
})
