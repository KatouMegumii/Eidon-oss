import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * `@eidon/connectors` 指向哪一份（OS-05）：`connectors-internal/web/index.ts` 在、且没设
 * `EIDON_PUBLIC=1` 时是内部版，否则是公开版的空注册 `src/connectors/none.ts`。
 * `vite.config.ts` 与 `vitest.config.ts` 共用这一处判断；`tsconfig.json` 的 `paths` 按"先找内部、
 * 找不到再回落"写同一条别名（类型检查两份都过，签名一致）。
 */
export function internalConnectorsEnabled(root: string): boolean {
  return (
    existsSync(resolve(root, 'connectors-internal/web/index.ts')) &&
    process.env['EIDON_PUBLIC'] !== '1'
  )
}

export function connectorsEntry(root: string): string {
  return internalConnectorsEnabled(root)
    ? resolve(root, 'connectors-internal/web/index.ts')
    : resolve(root, 'src/connectors/none.ts')
}
