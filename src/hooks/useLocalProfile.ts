import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { localProfileApi, type LocalProfile } from '../lib/localProfileApi'
import { queryKeys } from '../lib/queryKeys'

/**
 * 本机资料（OS-05）：侧栏账户块与设置「账户」读同一份缓存；改名后直接写回缓存。
 * `profile` 读到之前是 `null`（侧栏画占位，不编一个名字出来）。
 */
export function useLocalProfile(): {
  profile: LocalProfile | null
  rename: (name: string) => Promise<LocalProfile>
  renaming: boolean
} {
  const client = useQueryClient()
  const query = useQuery({ queryKey: queryKeys.localProfile(), queryFn: localProfileApi.get })
  const mutation = useMutation({
    mutationFn: (name: string) => localProfileApi.set(name),
    onSuccess: (saved) => client.setQueryData(queryKeys.localProfile(), saved),
  })
  return {
    profile: query.data ?? null,
    rename: mutation.mutateAsync,
    renaming: mutation.isPending,
  }
}
