import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * 守卫清单：`src/styles/*.test.ts` + 下面这些结构 / 边界 / 规模类守卫。
 * `guardAudit.test.ts` 拿它对 `docs/ENGINEERING.md` §9 的守卫表。
 */
const STYLES = resolve(process.cwd(), 'src/styles')

/** 结构 / 边界 / 规模类守卫（不在 `src/styles` 下，但同样算"守卫"）。 */
const OTHER_GUARDS = [
  'src/structure.test.ts',
  'src/ipcBoundary.test.ts',
  'src/pageWiring.test.ts',
  'src/productBoundary.test.ts',
  'src/functionSize.test.ts',
  'src/testFileSize.test.ts',
  'src/inlineStyleTokens.test.ts',
  'src/components/controls/primitives.test.ts',
  'src/products/canvas/dashboardBuilder.test.ts',
  'src/products/canvas/workbenchControls.test.ts',
  'src/docs/designSystemGuards.test.ts',
  'src/app/resilienceWiring.test.ts',
  'src/app/tauriConfig.test.ts',
  'src/docs/deliveryProcess.test.ts',
  'src/docs/workspaceInvariants.test.ts',
]

export const INVENTORY = [
  ...readdirSync(STYLES)
    .filter((f) => f.endsWith('.test.ts'))
    .map((f) => `src/styles/${f}`),
  ...OTHER_GUARDS,
].sort()
