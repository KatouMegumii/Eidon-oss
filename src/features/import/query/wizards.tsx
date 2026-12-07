import type { ImportWizardProps } from '../../../lib/connectorRegistry'
import { QueryImport } from './QueryImport'

/** 注册表里的向导签名 → 同一个查询向导的三种口径（数据库 / MCP / HTTP API）。注册在 `./register`。 */
export function DatabaseWizard(props: ImportWizardProps) {
  return <QueryImport family="database" {...props} />
}

export function McpWizard(props: ImportWizardProps) {
  return <QueryImport family="mcp" {...props} />
}

export function HttpWizard(props: ImportWizardProps) {
  return <QueryImport family="http" {...props} />
}
