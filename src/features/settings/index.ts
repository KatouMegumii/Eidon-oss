/**
 * 设置（账户 / 模型 / 数据 / 用量、记忆、工作区、快捷键）。插件的卡经 `lib/connectorRegistry` 注册进来。
 *
 * 公共面：三个路由页。**外壳件不在这里** —— 设置左侧导航是外壳的一部分
 * （`components/layout/SettingsSidebar`），因为它在非设置路由上也要判断模式。
 *
 * 域逻辑仍在 `lib/settingsLayout` / `lib/shortcuts` / `lib/editor`：它们同时被
 * 代码编辑器（Monaco）用，不是这个功能的私产。
 */
export { default as SettingsPage } from './SettingsPage'
export { default as SettingsStatsPage } from './SettingsStatsPage'
export { default as SettingsMemoryPage } from './SettingsMemoryPage'
export { default as SettingsWorkspacePage } from './SettingsWorkspacePage'
export { default as SettingsShortcutsPage } from './SettingsShortcutsPage'
