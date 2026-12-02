/**
 * Unified Command Model (desktop shell refactor, Phase 2).
 *
 * Commands are the single shared vocabulary for app-level actions. Every
 * entry point (sidebar, topbar, page header, keyboard shortcut, macOS app
 * menu, Windows menu) invokes the SAME command so behavior is consistent —
 * macOS/Windows never re-implement business logic, only placement
 * (design doc §16, Phase 2 acceptance).
 *
 * A command is a lightweight action descriptor + handler registration.
 * Handlers are registered by the surfaces that own the real behavior (e.g.
 * the sidebar registers CreateProject with its modal). This keeps commands
 * UI-agnostic and testable.
 */

/** All known commands — stable identifiers shared across platforms. */
export const COMMANDS = {
  createProject: 'createProject',
  createDataset: 'createDataset',
  createPage: 'createPage',
  newSession: 'newSession',
  /**
   * 侧栏改过某段对话（改名 / 归档 / 置顶 / 分叉）后广播一次。
   *
   * 外壳只认 `lib/agentSessionApi`，碰不到对话的 store（`productBoundary.test.ts`）——
   * 用命令总线让产品自己把列表与"当前这段"的标题重新对一遍，别让顶栏停在旧名字上。
   */
  sessionsChanged: 'sessionsChanged',
  toggleSidebar: 'toggleSidebar',
  back: 'back',
  forward: 'forward',
  refresh: 'refresh',
  export: 'export',
} as const

export type CommandId = (typeof COMMANDS)[keyof typeof COMMANDS]

export interface CommandContext {
  /** Optional project scope (e.g. CreatePage inside a project). */
  projectId?: string
}

/** Registry entry — label is the menu/button text; run is the real behavior. */
export interface CommandEntry {
  id: CommandId
  label: string
  run: (ctx?: CommandContext) => void
}

import { commandRegistry } from './commandsStore'

/** Register a command handler (idempotent — last registration wins). */
export function registerCommand(entry: CommandEntry): void {
  commandRegistry.set(entry.id, entry)
}

/** Invoke a command if a handler exists. Returns false when unregistered. */
export function runCommand(id: CommandId, ctx?: CommandContext): boolean {
  const entry = commandRegistry.get(id)
  if (!entry) return false
  entry.run(ctx)
  return true
}

/** Remove a handler (e.g. a page unregistering its scoped command on unmount). */
export function unregisterCommand(id: CommandId): void {
  commandRegistry.delete(id)
}
