import { Select } from '../../components/controls/Select'
import type { ImportConfig } from '../../lib/fileIngestApi'
import { HeaderRowControls } from './ImportFieldConfig'

const ENCODINGS = [
  { label: 'UTF-8', value: 'utf-8' },
  { label: 'GBK（简体中文）', value: 'gbk' },
  { label: 'GB18030', value: 'gb18030' },
]

/**
 * 文件来源的配置行：编码（CSV/TSV）+ 表头行。
 * JSON 的键就是表头，没有这两项；XLSX 没有编码但有表头行。
 */
export function FileConfigControls({
  isXlsx,
  isJson,
  config,
  onEncoding,
  onHeaderRow,
  onDataStartRow,
}: {
  isXlsx: boolean
  isJson: boolean
  config: ImportConfig
  onEncoding: (encoding: string) => void
  onHeaderRow: (row: number) => void
  onDataStartRow: (row: number) => void
}) {
  if (isJson) return null
  return (
    <div className="import-config__row">
      {!isXlsx && (
        <>
          <label className="import-config__label">编码</label>
          <Select
            className="import-config__select"
            value={config.encoding ?? 'utf-8'}
            options={ENCODINGS}
            onChange={onEncoding}
            ariaLabel="编码"
          />
        </>
      )}
      <HeaderRowControls
        config={config}
        onHeaderRowChange={onHeaderRow}
        onDataStartRowChange={onDataStartRow}
      />
    </div>
  )
}
