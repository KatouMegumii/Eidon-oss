/**
 * 公开版的插件 fixture：空表（内部版的同名入口在 `connectors-internal/e2e/fixtures.ts`）。
 * 经别名 `@eidon/e2e-fixtures` 引入，见 `vite.e2e.config.ts`。
 */
export function pluginFixtures(
  _core: Record<string, (args?: Record<string, unknown>) => unknown>,
): Record<string, (args?: Record<string, unknown>) => unknown> {
  return {}
}
