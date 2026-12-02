/**
 * 密钥存储（2026-12-02）：主密钥在系统密钥库（钥匙串 / 凭据管理器 / Secret Service），
 * 不可用时退回本机文件。前端只问"在哪儿"，拿不到任何密钥。
 */
import { invoke } from './invoke'

export type SecretProtection = 'system' | 'local_file'

export const secretStorageApi = {
  status: (): Promise<SecretProtection> => invoke<SecretProtection>('secret_storage_status'),
}
