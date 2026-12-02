import { useQuery } from '@tanstack/react-query'
import { ShieldAlert } from 'lucide-react'
import { queryKeys } from '../../../lib/queryKeys'
import { secretStorageApi } from '../../../lib/secretStorageApi'

/**
 * 设置 → 账户 · 只在**系统密钥库不可用**时出现的一行（多见于没有 Secret Service 的 Linux）。
 * 正常情况下什么都不画：密钥在系统密钥库里是默认，不值得占一行。
 */
export function SecretStorageRow() {
  const status = useQuery({
    queryKey: queryKeys.secretStorage(),
    queryFn: secretStorageApi.status,
    staleTime: Infinity,
  })
  if (status.data !== 'local_file') return null
  return (
    <div className="ap-rows">
      <div className="ap-row">
        <span className="secret-storage-row">
          <ShieldAlert size={16} aria-hidden="true" />
          密钥未受系统密钥库保护，只存在本机文件里
        </span>
      </div>
    </div>
  )
}
