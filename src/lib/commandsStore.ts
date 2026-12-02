/**
 * Command registry 的**唯一存储**。
 *
 * 生产侧 `commands.ts` 只负责注册 / 执行 / 注销；`hasCommand` / `listCommands` /
 * `clearCommands` 是测试面向的查询与清理，放在 `commands.testkit.ts`。
 * 两边共享同一张 Map，测试看到的就是生产正在用的注册表，不是第二份。
 */
import type { CommandEntry, CommandId } from './commands'

export const commandRegistry = new Map<CommandId, CommandEntry>()
