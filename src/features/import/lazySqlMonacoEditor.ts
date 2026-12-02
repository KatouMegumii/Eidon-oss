import { lazy } from 'react'

/**
 * Monaco SQL 编辑器（6MB 级 chunk）的**唯一懒加载入口**。
 *
 * 为什么不能从 `features/import/index.ts` 直接 `export { SqlMonacoEditor }`：
 * 那会让 index 静态 import 整个 `monaco-editor`，于是**任何**消费者（数据集页、
 * 复合向导）都会把它拖进首屏，测试里也会因为解析不到 monaco 而整片失败
 * （2026-10-22 切片时踩到）。公共面只暴露这个 `lazy()` 包装。
 */
export const LazySqlMonacoEditor = lazy(() =>
  import('./SqlMonacoEditor').then((m) => ({ default: m.SqlMonacoEditor })),
)

let preloaded = false

/** 提前把 chunk 拉下来（打开编辑器前的那一下"预热"），不会触发渲染。 */
export function preloadSqlMonaco(): void {
  if (preloaded) return
  preloaded = true
  void import('./SqlMonacoEditor')
}
