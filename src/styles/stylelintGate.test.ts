import stylelint from 'stylelint'
import { describe, expect, it } from 'vitest'

/**
 * 视觉值只有一个来源 —— **Stylelint 版**（2026-11-02）。
 *
 * 换掉了原来 `visualValues.test.ts`（128 行 `readFileSync` + 正则）。规则本身搬进了
 * `stylelint.config.mjs`（四条口径逐条注释在那里），所以这里只剩两件事：
 *
 * ① **零违规**：把 Stylelint 真跑一遍，把它的 warnings 当成断言。跟 CLI 是同一份配置 ——
 *    不存在"测试绿的、编辑器红的"两套。
 * ② **扫描地板**：断言它确实扫到了足够多的样式表。这条是从旧守卫里**特意保留**的：
 *    配置写坏 / glob 写错 / 规则被误设成 null 时，warnings 数组同样是空的 ——
 *    "少扫"和"通过"在输出上没区别（2026-10-10 踩过：正则删段把判据删了，探针照样全绿）。
 *
 * 为什么还需要它，CLI 不是已经跑了吗：`pnpm guards` / CI 跑 CLI 是**门禁**，这条测试是
 * **地板**。两者同一个配置、不重复维护。
 */
const FLOOR_FILES = 14

describe('视觉值只有一个来源（Stylelint + 扫描地板）', () => {
  it('零违规，且真的扫到了足够多的样式表', async () => {
    const result = await stylelint.lint({ files: 'src/**/*.css', allowEmptyInput: false })
    const problems = result.results
      .flatMap((file) => file.warnings.map((w) => `${file.source}:${w.line}:${w.column} ${w.text}`))
      .sort()
    expect(problems, '视觉值请从 tokens.css 取（规则见 stylelint.config.mjs）').toEqual([])

    // 配置写坏 / glob 写错时上面那条会"假绿"，所以地板必须断言。
    expect(
      result.results.length,
      `Stylelint 只扫到 ${result.results.length} 个样式表，配置或 glob 大概坏了`,
    ).toBeGreaterThanOrEqual(FLOOR_FILES)
  }, 60_000)
})
