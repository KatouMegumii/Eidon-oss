/**
 * Stylelint：只做**值**的守卫，不接管格式（格式仍是 Prettier 的活）。
 *
 * 2026-11-02 之前，这批规则写在 `src/styles/visualValues.test.ts` 里，用
 * `readFileSync` + 正则扫 CSS 文本。换成 Stylelint 的三个理由：
 *  ① 编辑器里就能看见（不用等 `pnpm guards`）；
 *  ② 它按 **AST** 走，不是按行正则 —— 注释里、字符串里的假匹配不会误报，
 *     多行声明也不会漏；
 *  ③ 不用自己维护扫描器，也就**不再需要**"断言扫到了多少个对象"这种自证补丁。
 *
 * 口径与 `visualValues.test.ts` 完全一致（四条，先做等价替换，不加新规则）：
 *  1. 除 `tokens.css` 外，任何颜色字面量都算违规：`#rgb` / `rgb()` / `rgba()` / `hsl()` / `hsla()`；
 *  2. `box-shadow` 必须是 `none` 或含 `var(--`（挡住 `0 8px 24px black` 这类命名色）；
 *  3. `font-family` 只许 `var(--font-*)` 或 `inherit`（不许把字面量藏进 `var()` 的兜底里）；
 *  4. `transition` 的时长必须走 `--dur-*`；`0s` / `0ms` 是延迟不是时长，放行。
 *     `animation` 不在此列（加载器 / 一次性入场不是交互反馈）。
 *
 * `tokens.css` 是唯一可以写字面量的地方 —— 它就是这些值的定义处。
 */
export default {
  rules: {
    'color-no-hex': true,
    'function-disallowed-list': ['rgb', 'rgba', 'hsl', 'hsla'],
    'declaration-property-value-allowed-list': {
      'box-shadow': ['none', /var\(--/],
      'font-family': ['inherit', /^var\(--font-[\w-]+\)$/],
    },
    'declaration-property-value-disallowed-list': {
      '/^(transition|transition-duration)$/': [/(?!0(?:\.0+)?m?s)\b\d+(?:\.\d+)?m?s\b/],
    },
  },
  overrides: [
    {
      /**
       * 子产品（画布 / AI 对话）**只许有自己的密度档，不许有自己的圆角梯与字号梯** ——
       * 契约在 `docs/ENGINEERING.md` §4.4。这两个目录实测已经是 0 字面量，
       * 所以这条是"钉住现状"而不是"清理存量"；`calc(var(--r-xs) / 2)` 这类派生值照样合法。
       */
      files: ['src/products/canvas/**/*.css', 'src/products/agent/**/*.css'],
      rules: {
        'declaration-property-value-disallowed-list': {
          // 只抓**绝对单位**的字面量：`0` / `50%` / `calc(var(--r-xs) / 2)` 都合法；
          // `em` 也放行 —— 行内代码那种"跟随上下文"的相对字号不是字号梯上的档位。
          'border-radius': [/^\d+(?:\.\d+)?(?:px|rem)\b/],
          'font-size': [/^\d+(?:\.\d+)?(?:px|rem)\b/],
          font: [/^\d+(?:\.\d+)?(?:px|rem)\b/],
        },
      },
    },
    {
      files: ['src/styles/tokens.css'],
      rules: {
        'color-no-hex': null,
        'function-disallowed-list': null,
        'declaration-property-value-allowed-list': null,
      },
    },
  ],
}
