import type { ImportWizardProps } from '../../../lib/connectorRegistry'
import { QueryImport } from './QueryImport'

/** 注册表里的向导签名 → 同一个查询向导的两种口径（数据库 / MCP）。注册在 `./register`。 */
export function DatabaseWizard(props: ImportWizardProps) {
  return <QueryImport family="database" {...props} />
}

export function McpWizard(props: ImportWizardProps) {
  return <QueryImport family="mcp" {...props} />
}
