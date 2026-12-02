/** 工具注册表的唯一存储（生产 / testkit 共享）。 */
import type { RegisteredTool } from './toolRegistry'

export const toolRegistry = new Map<string, RegisteredTool>()
