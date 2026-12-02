import type { ReactNode } from 'react'
import { SETTINGS_STATS_CONTENT_WIDTH } from '../../lib/settingsLayout'
import {
  listAccountLinks,
  listCredentialCards,
  listSettingsProviders,
  type SettingsSection as SectionId,
} from '../../lib/connectorRegistry'
import { LocalProfileCard } from './components/LocalProfileCard'
import { ModelApiSection } from './components/ModelApiSection'
import { DataConnectionsSection } from './components/DataConnectionsSection'
import { SettingsSection } from './components/SettingsSection'
import { UsageSection } from './components/UsageSection'
import { SecretStorageRow } from './components/SecretStorageRow'

/**
 * 设置 · 账户与连接（2026-11-17 起的默认页）。四块，分块靠版式（`SettingsSection`），不靠说明文字：
 *
 * 1. **账户**：本机资料（内核）+ 已关联账号（插件注册，例如企业账号）+ 密钥存哪儿。
 * 2. **模型**：内核的端点列表；插件在下面补卡（内部版的 Coding Plan）。公开版只靠这一块就能对话。
 * 3. **数据**：内核的数据连接（PostgreSQL / MySQL / SQLite / MCP，OS-04b）+ 插件的卡。
 * 4. **用量**：本机用户自己的 Token 用量。
 *
 * 页面不认识任何来源名：卡都来自 `lib/connectorRegistry`，按注册顺序画。插件的卡要共用的状态
 * 由插件自己的 `Provider` 建（`registerSettingsProvider`），套在最外层。
 */
function SectionCards({ section }: { section: SectionId }) {
  return (
    <>
      {listCredentialCards(section).map(({ id, Card }) => (
        <Card key={id} />
      ))}
    </>
  )
}

function WithPluginProviders({ children }: { children: ReactNode }) {
  return listSettingsProviders().reduceRight<ReactNode>(
    (inner, { id, Provider }) => <Provider key={id}>{inner}</Provider>,
    children,
  )
}

export default function SettingsStatsPage() {
  return (
    <div
      className="settings-page stats-page"
      style={{
        maxWidth: SETTINGS_STATS_CONTENT_WIDTH,
        width: '100%',
        margin: '0 auto',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--sp-8)',
      }}
    >
      <WithPluginProviders>
        <SettingsSection title="账户">
          <LocalProfileCard />
          {listAccountLinks().map(({ id, Card }) => (
            <Card key={id} />
          ))}
          <SecretStorageRow />
        </SettingsSection>

        <ModelApiSection>
          <SectionCards section="model" />
        </ModelApiSection>

        <DataConnectionsSection>
          <SectionCards section="data" />
        </DataConnectionsSection>

        <UsageSection />
      </WithPluginProviders>
    </div>
  )
}
