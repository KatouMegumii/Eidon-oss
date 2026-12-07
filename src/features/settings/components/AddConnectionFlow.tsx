import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { listConnectionTypes } from '../../../lib/connectorRegistry'
import {
  CONNECTOR_LABEL,
  dataConnectionApi,
  type ConnectorKind,
  type DataConnection,
  type SaveDataConnectionRequest,
} from '../../../lib/dataConnectionApi'
import { queryScopes } from '../../../lib/queryKeys'
import { CONNECTOR_BRAND } from '../../../components/icons/autoIcon'
import { BrandIcon } from '../../../components/icons/RowIcon'
import { ConnectionEditor } from './ConnectionEditor'
import { PluginTypeOptions, TypePicker, type TypeOption } from './TypePicker'

/** 类型格子里内核的五种（插件的排在后面）。 */
const KINDS: { kind: ConnectorKind; hint?: string }[] = [
  { kind: 'postgres' },
  { kind: 'mysql', hint: 'StarRocks / Doris' },
  { kind: 'sqlite' },
  { kind: 'mcp' },
  { kind: 'http' },
]

/**
 * 新增一条连接（S2 的「先选类型 → 表单」，S5 起设置页与导入菜单共用）。
 *
 * 存好后 `onSaved(那一条)`，并刷新 `dataConnections` 这份缓存（设置页、导入菜单读的是同一份）。
 * `withPlugins`：插件类型也列进格子（设置页要；导入菜单里插件有自己的入口，不重复）。
 */
export function AddConnectionFlow({
  onClose,
  onSaved,
  withPlugins = false,
  onLocatePlugin,
}: {
  onClose: () => void
  onSaved?: (connection: DataConnection) => void
  withPlugins?: boolean
  /** 选了一个已连上的单例插件：定位到它那一行 */
  onLocatePlugin?: (rowId: string) => void
}) {
  const queryClient = useQueryClient()
  const [kind, setKind] = useState<ConnectorKind | null>(null)

  const save = async (request: SaveDataConnectionRequest) => {
    const saved = await dataConnectionApi.save(request)
    await queryClient.invalidateQueries({ queryKey: queryScopes.dataConnections })
    onSaved?.(saved)
    return saved
  }

  if (kind) {
    return (
      <ConnectionEditor kind={kind} onBack={() => setKind(null)} onClose={onClose} onSave={save} />
    )
  }
  return (
    <PluginTypeOptions
      types={withPlugins ? listConnectionTypes() : []}
      onPicked={onClose}
      onLocate={(rowId) => {
        onClose()
        onLocatePlugin?.(rowId)
      }}
    >
      {(pluginOptions) => (
        <TypePicker
          title="添加连接"
          onClose={onClose}
          options={[
            ...KINDS.map(({ kind: k, hint }): TypeOption => ({
              id: k,
              label: CONNECTOR_LABEL[k],
              hint,
              icon: <BrandIcon brand={CONNECTOR_BRAND[k]} size={20} />,
              onPick: () => setKind(k),
            })),
            ...pluginOptions,
          ]}
        />
      )}
    </PluginTypeOptions>
  )
}
