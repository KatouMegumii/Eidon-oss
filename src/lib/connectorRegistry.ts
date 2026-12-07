import { useEffect } from 'react'
import type { ComponentType, ReactNode } from 'react'
import type { DatasetSourceDetail } from './datasetApi'
import type { ImportConfig } from './fileIngestApi'

/**
 * 连接器注册表（OS-01，`docs/ENGINEERING.md` §7）。
 *
 * 内核只认 文件 / 粘贴 / 复合 三种来源；其余来源（导入向导、血缘 / 用途渲染、设置页的身份行、
 * 启动恢复）都由连接器在启动时注册进来，内核按 id 查表，**不再按来源名写分支**。
 * 查不到 = 这个来源的插件没装：数据集照常可读，只是没有入口 / 用通用兜底文案。
 *
 * 注册只在启动时做一次（`app/registerConnectors`，在首帧渲染之前），之后只读；
 * 所以读侧是普通函数，不是订阅。同一 id 再注册一次 = 覆盖（测试与热更新都靠这一条）。
 */

// ── 导入来源 ─────────────────────────────────────────────────────────────

/** 向导拿到的参数：与内核的文件 / 粘贴向导是同一组（重新导入时带目标数据集）。 */
export interface ImportWizardProps {
  projectId?: string
  /** 重新导入：目标数据集（会新建一个版本，不改已有版本）。 */
  existingDatasetId?: string
  initialName?: string
  initialConfig?: ImportConfig | null
  /**
   * 预选的连接（S5：从导入菜单里直接选了一条已存的连接）。向导里的连接下拉照常可以换；
   * 不认识连接的向导（插件的）忽略它。
   */
  initialConnectionId?: string
  onClose: () => void
  /** 任务提交后刷新列表。 */
  onImported: () => void
  onCreated: (datasetId: string) => void
}

export type ImportMethod = 'sql' | 'http'

export interface ImportSourceRegistration {
  id: string
  label: string
  icon: ReactNode
  Wizard: ComponentType<ImportWizardProps>
  /** 向导要整屏宽的浮层（`modal--wizard`）。 */
  wide?: boolean
  /** 归到哪个**导入方式**下：SQL 查询 / HTTP 接口。不填 = 自己占一行。 */
  method?: ImportMethod
}

// ── 来源渲染（血缘 / 用途 / 列表） ───────────────────────────────────────

/** 血缘图上「来源」那一枚节点的内容；`tooltip` 是 HTML，业务值必须先转义。 */
export interface LineageSource {
  name: string
  meta: string
  tooltip: string
}

export interface SourceRendererRegistration {
  /** 落在 `datasets.source_kind` 里的那个字符串。 */
  kind: string
  /** 列表 / 详情头里的来源名。 */
  label: string
  /** 列表行首的来源图标。 */
  icon: ReactNode
  lineage: (detail: DatasetSourceDetail | null) => LineageSource
  /** 「使用情况」里来源节点的名字。 */
  usageLabel: (detail: DatasetSourceDetail | null) => string
}

// ── 设置首页：身份行（账户 / 模型 / 数据，S1） ─────────────────────────────

/**
 * 行右侧的状态：一个点 + 一个短词（已连接 / 需授权 / 未登录 …）。颜色只是辅助，词必须有。
 * `ok` 绿、`warn` 琥珀（要处理）、`busy` 蓝（进行中）、`off` 灰（没连 / 没装）。
 */
export interface RowStatus {
  label: string
  tone: 'ok' | 'warn' | 'busy' | 'off'
}

/** 行上的一个动作。主要动作平时露在行上，其余进 `⋯` 菜单。 */
export interface RowAction {
  id: string
  label: string
  onSelect: () => void
  icon?: ReactNode
  disabled?: boolean
  /** 删除 / 断开 / 清除：危险档 */
  danger?: boolean
}

/**
 * 一条身份行要显示的东西（连接、端点、关联账号都是它）：图标 · 名字 · 一行说明 · 右侧值 · 状态 ·
 * 一个主要动作 + `⋯` 里的其余动作。`detail` 有内容时行可以原地展开（一次一行）。
 */
export interface IdentityRowView {
  icon: ReactNode
  name: string
  description?: string
  /** 名字右边、状态左边的一个值（默认模型、剩余额度） */
  aside?: ReactNode
  status?: RowStatus
  primary?: RowAction
  actions?: RowAction[]
  detail?: ReactNode
}

/**
 * 插件给行的方式：一个组件，把算好的行交给 `children`（render prop）。
 * 用组件而不是 hook，是为了能懒加载（`lazyComponent`）：注册在首帧之前，行要读的插件状态、
 * 详情里的列表与浮层都留在插件自己的分块里，不进首屏包。
 */
export type RowRenderer<P = object> = ComponentType<
  P & { children: (view: IdentityRowView) => ReactNode }
>

/** 「数据」一块里的一条插件连接（与内核的连接同一个列表，排在它们后面）。 */
export interface ConnectionRowRegistration {
  id: string
  Row: RowRenderer
  /** 外壳挂载时跑一次；返回值是卸载时的清理。 */
  restoreOnBoot?: () => void | (() => void)
}

/**
 * 「新增」时类型格子里的一种插件类型（S2）：数据块的 `+` 列出内核的 PostgreSQL / MySQL / SQLite / MCP
 * 加上这些，模型块的 `+` 列出协议与常见服务预设加上这些。
 */
export interface AddTypeRegistration {
  id: string
  label: string
  /** 格子里的图标；注册在首帧之前，所以要么很轻，要么包 `lazyComponent` */
  icon: ReactNode
  /** 选了它：开始插件自己的连接流程（登录 / 授权） */
  onAdd: () => void
  /**
   * 一个应用只有一条的插件（单例）：在 React 里调（是个 hook），已连接时格子标「已连接」，
   * 点它定位到已有的那一行，不再新建。
   */
  useConnected?: () => boolean
  /** 单例已有的那一行：连接行的 `id` / 端点 id（缺省 = `id`） */
  rowId?: string
}

/** 插件给某种托管端点补的东西：状态、额外动作、详情里多出来的一段（例如凭据）。 */
export interface EndpointExtensionView {
  status?: RowStatus
  actions?: RowAction[]
  detail?: ReactNode
}

/**
 * 「模型」一块：`provider` 列等于它的端点，行由内核画，插件只往上补（OS-04c 的模型提供方在后端，
 * 这是它在前端的那一半）。没有扩展的 `provider` 端点显示「未装插件」。
 */
export interface EndpointExtensionRegistration {
  /** 落在 `ai_endpoints.provider` 里的那个字符串。 */
  provider: string
  Extend: ComponentType<{
    endpointId: string
    children: (ext: EndpointExtensionView) => ReactNode
  }>
  restoreOnBoot?: () => void | (() => void)
}

// ── 已关联账号（设置 → 账户，OS-05） ────────────────────────────────────

/** 已关联账号的状态。`profile` 给得出时，本机资料可以一键用它的名字（「填充资料」）。 */
export interface AccountLinkStatus {
  linked: boolean
  profile?: { name: string } | null
}

/**
 * 「已关联账号」（`docs/ENGINEERING.md` §7）：内核的账户只有本机资料，
 * 身份插件（例如企业账号）注册成一条关联 —— 账户卡里本机资料下面的一行（登录 / 续期 / 断开）。
 */
export interface AccountLinkRegistration {
  id: string
  /** 名词，如「企业账号」：用在动作名里。 */
  label: string
  Row: RowRenderer
  /** 在 React 里调（是个 hook）；读插件自己的全局状态，不依赖设置页的 context。 */
  useStatus?: () => AccountLinkStatus
  restoreOnBoot?: () => void | (() => void)
}

/**
 * 设置首页外面包一层插件自己的状态（OS-05）：插件的几条行要共用一份连接状态、确认框与顶栏动作，
 * 由插件的 `Provider` 建一次、自己发给自己的行。内核只负责按注册顺序套上，不认识里面是什么。
 */
export interface SettingsProviderRegistration {
  id: string
  Provider: ComponentType<{ children: ReactNode }>
}

const importSources = new Map<string, ImportSourceRegistration>()
const sourceRenderers = new Map<string, SourceRendererRegistration>()
const connectionRows = new Map<string, ConnectionRowRegistration>()
const connectionTypes = new Map<string, AddTypeRegistration>()
const endpointPresets = new Map<string, AddTypeRegistration>()
const endpointExtensions = new Map<string, EndpointExtensionRegistration>()
const accountLinks = new Map<string, AccountLinkRegistration>()
const settingsProviders = new Map<string, SettingsProviderRegistration>()

export function registerImportSource(entry: ImportSourceRegistration): void {
  importSources.set(entry.id, entry)
}

export function registerSourceRenderer(entry: SourceRendererRegistration): void {
  sourceRenderers.set(entry.kind, entry)
}

export function registerConnectionRow(entry: ConnectionRowRegistration): void {
  connectionRows.set(entry.id, entry)
}

/** 「数据 → +」类型格子里的一种插件连接。 */
export function registerConnectionType(entry: AddTypeRegistration): void {
  connectionTypes.set(entry.id, entry)
}

/** 「模型 → +」类型格子里的一个插件预设（托管端点）。 */
export function registerEndpointPreset(entry: AddTypeRegistration): void {
  endpointPresets.set(entry.id, entry)
}

export function registerEndpointExtension(entry: EndpointExtensionRegistration): void {
  endpointExtensions.set(entry.provider, entry)
}

export function registerAccountLink(entry: AccountLinkRegistration): void {
  accountLinks.set(entry.id, entry)
}

export function registerSettingsProvider(entry: SettingsProviderRegistration): void {
  settingsProviders.set(entry.id, entry)
}

/** 按注册顺序。 */
export function listAccountLinks(): AccountLinkRegistration[] {
  return [...accountLinks.values()]
}

/** 按注册顺序（先注册的在最外层）。 */
export function listSettingsProviders(): SettingsProviderRegistration[] {
  return [...settingsProviders.values()]
}

/** 按注册顺序。 */
export function listImportSources(): ImportSourceRegistration[] {
  return [...importSources.values()]
}

export function getImportSource(id: string): ImportSourceRegistration | undefined {
  return importSources.get(id)
}

export function getSourceRenderer(kind: string): SourceRendererRegistration | undefined {
  return sourceRenderers.get(kind)
}

/** 按注册顺序。 */
export function listConnectionRows(): ConnectionRowRegistration[] {
  return [...connectionRows.values()]
}

/** 按注册顺序。 */
export function listConnectionTypes(): AddTypeRegistration[] {
  return [...connectionTypes.values()]
}

/** 按注册顺序。 */
export function listEndpointPresets(): AddTypeRegistration[] {
  return [...endpointPresets.values()]
}

export function getEndpointExtension(provider: string): EndpointExtensionRegistration | undefined {
  return endpointExtensions.get(provider)
}

/** 外壳挂载时跑一遍所有设置侧注册的 `restoreOnBoot`，卸载时逐个清理。 */
export function useConnectorBoot(): void {
  useEffect(() => {
    const cleanups = [
      ...accountLinks.values(),
      ...endpointExtensions.values(),
      ...connectionRows.values(),
    ].map((entry) => entry.restoreOnBoot?.())
    return () => {
      for (const cleanup of cleanups) cleanup?.()
    }
  }, [])
}
