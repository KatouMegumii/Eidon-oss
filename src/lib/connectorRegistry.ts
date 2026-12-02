import { useEffect } from 'react'
import type { ComponentType, ReactNode } from 'react'
import type { DatasetSourceDetail } from './datasetApi'
import type { ImportConfig } from './fileIngestApi'

/**
 * 连接器注册表（OS-01，`docs/ENGINEERING.md` §7）。
 *
 * 内核只认 文件 / 粘贴 / 复合 三种来源；其余来源（导入向导、血缘 / 用途渲染、设置页凭证卡、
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
  onClose: () => void
  /** 任务提交后刷新列表。 */
  onImported: () => void
  onCreated: (datasetId: string) => void
}

export interface ImportSourceRegistration {
  id: string
  label: string
  icon: ReactNode
  Wizard: ComponentType<ImportWizardProps>
  /** 向导要整屏宽的浮层（`modal--wizard`）。 */
  wide?: boolean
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

// ── 设置首页的卡 + 启动恢复 ──────────────────────────────────────────────

/**
 * 设置首页里插件能补卡的两块（OS-04）：模型 / 数据。账户一块走「已关联账号」
 * （`registerAccountLink`），不走这里。
 */
export type SettingsSection = 'model' | 'data'

export interface CredentialCardRegistration {
  id: string
  /** 画在哪一块（缺省 `data`：OS-01 时注册的都是数据来源的凭证卡）。 */
  section?: SettingsSection
  /** 设置首页上的那张卡；自己取数，不吃 props。 */
  Card: ComponentType
  /** 外壳挂载时跑一次；返回值是卸载时的清理。 */
  restoreOnBoot?: () => void | (() => void)
}

// ── 已关联账号（设置 → 账户，OS-05） ────────────────────────────────────

/** 已关联账号的状态。`profile` 给得出时，本机资料卡可以一键用它的名字。 */
export interface AccountLinkStatus {
  linked: boolean
  profile?: { name: string } | null
}

/**
 * 「已关联账号」（`docs/ENGINEERING.md` §7）：内核的账户只有本机资料，
 * 身份插件（例如企业账号）注册成一条关联 —— 自己的卡（登录 / 续期 / 断开）画在本机资料下面。
 */
export interface AccountLinkRegistration {
  id: string
  /** 名词，如「企业账号」：用在「用企业账号资料填充」这类动作名里。 */
  label: string
  Card: ComponentType
  /** 在 React 里调（是个 hook）；读插件自己的全局状态，不依赖设置页的 context。 */
  useStatus?: () => AccountLinkStatus
}

/**
 * 设置首页外面包一层插件自己的状态（OS-05）：插件的几张卡要共用一份连接状态、确认框与顶栏动作，
 * 由插件的 `Provider` 建一次、自己发给自己的卡。内核只负责按注册顺序套上，不认识里面是什么。
 */
export interface SettingsProviderRegistration {
  id: string
  Provider: ComponentType<{ children: ReactNode }>
}

const importSources = new Map<string, ImportSourceRegistration>()
const sourceRenderers = new Map<string, SourceRendererRegistration>()
const credentialCards = new Map<string, CredentialCardRegistration>()
const accountLinks = new Map<string, AccountLinkRegistration>()
const settingsProviders = new Map<string, SettingsProviderRegistration>()

export function registerImportSource(entry: ImportSourceRegistration): void {
  importSources.set(entry.id, entry)
}

export function registerSourceRenderer(entry: SourceRendererRegistration): void {
  sourceRenderers.set(entry.kind, entry)
}

export function registerCredentialCard(entry: CredentialCardRegistration): void {
  credentialCards.set(entry.id, entry)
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

/** 按注册顺序；给了 `section` 就只回那一块的。 */
export function listCredentialCards(section?: SettingsSection): CredentialCardRegistration[] {
  const all = [...credentialCards.values()]
  return section ? all.filter((c) => (c.section ?? 'data') === section) : all
}

/** 外壳挂载时跑一遍所有连接器的 `restoreOnBoot`，卸载时逐个清理。 */
export function useConnectorBoot(): void {
  useEffect(() => {
    const cleanups = listCredentialCards().map((c) => c.restoreOnBoot?.())
    return () => {
      for (const cleanup of cleanups) cleanup?.()
    }
  }, [])
}
