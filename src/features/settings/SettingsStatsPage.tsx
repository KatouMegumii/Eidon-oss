import type { ReactNode } from 'react'
import { listSettingsProviders } from '../../lib/connectorRegistry'
import { AccountSection } from './components/AccountSection'
import { ModelApiSection } from './components/ModelApiSection'
import { DataConnectionsSection } from './components/DataConnectionsSection'
import { SettingsWidePage } from './components/SettingsWidePage'

/**
 * 设置 · 账户与连接（2026-11-17 起的默认页）。三块，分块靠版式（`SettingsSection`），不靠说明文字：
 *
 * 1. **账户**：一张卡 —— 本机资料（内核）+ 已关联账号（插件注册）各一行；密钥存哪儿（只在退回本机文件时出现）。
 * 2. **模型**：每个端点一行；托管端点的插件往它那一行里补（`registerEndpointExtension`）。公开版只靠这一块就能对话。
 * 3. **数据**：内核的连接（PostgreSQL / MySQL / SQLite / MCP）与插件的连接（`registerConnectionRow`）同一个列表。
 *
 * 「用量」2026-12-07 拆到独立页 `/settings/usage`：它回答「我用了多少」，
 * 不是「我怎么配」，放在默认页只会把配置入口往下推。
 *
 * 连接、端点、关联账号都是同一种身份行（`IdentityRow`，S1）。页面不认识任何来源名：插件的行来自
 * `lib/connectorRegistry`，按注册顺序画；它们共用的状态由插件自己的 `Provider` 建（`registerSettingsProvider`），套在最外层。
 */
function WithPluginProviders({ children }: { children: ReactNode }) {
  return listSettingsProviders().reduceRight<ReactNode>(
    (inner, { id, Provider }) => <Provider key={id}>{inner}</Provider>,
    children,
  )
}

export default function SettingsStatsPage() {
  return (
    <SettingsWidePage>
      <WithPluginProviders>
        <AccountSection />
        <ModelApiSection />
        <DataConnectionsSection />
      </WithPluginProviders>
    </SettingsWidePage>
  )
}
