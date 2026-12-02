/**
 * `commands` 的测试口（testkit）。
 *
 * 生产模块不再导出 `hasCommand` / `listCommands` / `clearCommands`；测试从这里拿，
 * 但读写的仍是 `commandsStore` 里那张生产注册表。
 */
import type { CommandEntry, CommandId } from './commands'
import { commandRegistry } from './commandsStore'

export function hasCommand(id: CommandId): boolean {
  return commandRegistry.has(id)
}

export function listCommands(): CommandEntry[] {
  return [...commandRegistry.values()]
}

export function clearCommands(): void {
  commandRegistry.clear()
}
