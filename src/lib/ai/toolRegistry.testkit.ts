/** `toolRegistry` 的测试口：清空重来；生产模块不再导出 reset。 */
import { toolRegistry } from './toolRegistryStore'

export function resetToolRegistry(): void {
  toolRegistry.clear()
}
