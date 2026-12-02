import { describe, expect, it } from 'vitest'
import styles from './tasks.module.css'

/**
 * CSS Modules 试点守卫（2026-11-02）。
 *
 * 为什么需要它：`import styles from './x.module.css'` 在**没被处理**时会拿到**空对象**，
 * 于是组件 className 全部变成 `undefined` —— 而绝大多数测试是文本断言，照样绿。
 * 也就是说"CSS Modules 失效"这件事本身是**静默**的。
 *
 * 所以这里断言两件事：
 *  ① 模块真的被处理了（键的数量够）；
 *  ② 组件真正用到的键都在，且是真类名（不是 undefined / 空串）。
 *
 * 注入验证：把 `vitest.config.ts` 的 `test.css.include` 改回 `[]`，这条会红。
 */
const REQUIRED = [
  'jobItem',
  'jobItemRow',
  'jobItemLabel',
  'jobItemRows',
  'jobItemMeta',
  'jobItemDataset',
  'jobItemTime',
  'jobItemProgressTrack',
  'jobItemProgressFill',
  'jobItemError',
  'jobItemWarnings',
  'jobItemWarning',
  'jobItemCancelBtn',
  'jobItemRetryBtn',
  'jobItemStatusIcon',
  'jobItemStatusIconOk',
  'jobItemStatusIconError',
  'jobItemStatusIconMuted',
  'jobItemStatusIconWarn',
  'jobItemStatusIconRunning',
] as const

describe('任务中心 · CSS Modules 导出', () => {
  it('模块被处理过：键的数量对得上（为空说明 CSS 没被解析）', () => {
    expect(
      Object.keys(styles).length,
      'CSS Modules 没被处理 —— 检查 vitest.config.ts 的 test.css.include',
    ).toBeGreaterThanOrEqual(REQUIRED.length)
  })

  it('组件用到的每个键都存在且是真类名', () => {
    const missing = REQUIRED.filter((key) => {
      const value = (styles as Record<string, string>)[key]
      return typeof value !== 'string' || value.length === 0
    })
    expect(missing).toEqual([])
  })

  it('类名仍是 BEM 形态（`non-scoped` 策略：测试里可读、便于断言）', () => {
    expect(styles.jobItem).toBe('job-item')
    expect(styles.jobItemMeta).toBe('job-item__meta')
  })
})
