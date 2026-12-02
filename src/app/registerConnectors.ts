import { registerConnectors as registerPluginConnectors } from '@eidon/connectors'
import { registerQueryConnectors } from '../features/import/index'

/**
 * 连接器注册入口（OS-01 / OS-05）：首帧渲染之前调一次（`app/main.tsx`）。
 *
 * 内核自己的查询来源（数据库 / MCP，OS-04b）先注册；插件的经 Vite 别名 `@eidon/connectors`：
 * 内部版指 `connectors-internal/web`，公开版指 `src/connectors/none.ts`（空注册）。
 */
export function registerConnectors(): void {
  registerQueryConnectors()
  registerPluginConnectors()
}
