/**
 * 设置 → 工作区 → 回收站（2026-11-17，工作区 P5）。
 *
 * 只做四件事：看、恢复、彻底删除、清空。**没有自动清理**（用户 2026-11-17 拍板：
 * 只要手动清空）；所以这里既不做保留期，也不提示"N 天后删除"。
 *
 * 删除入口在别处（项目菜单 / 页面 ⋯ / 对话 ⋯），这里只消费 `trashApi.list`。
 * 恢复之后把项目 / 页面 / 对话 / 数据集引用这几类缓存一起失效 —— 回收站里恢复的项目
 * 要立刻出现在侧栏，不能等下一次重启。
 */
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FileText, Folder, MessageSquare, Trash2, Undo2 } from 'lucide-react'
import { Button } from '../../../components/controls/Button'
import { IconButton } from '../../../components/controls/IconButton'
import { ConfirmDialog } from '../../../components/modals/ConfirmDialog'
import { useToast } from '../../../components/notifications/useToast'
import { invokeErrorDetail } from '../../../lib/invoke'
import { queryKeys, queryScopes } from '../../../lib/queryKeys'
import { trashApi, type TrashEntryInfo, type TrashKind } from '../../../lib/trashApi'
import { relativeTimeFromSeconds } from '../../../lib/time'
import '../trashPanel.css'

const KIND_LABEL: Record<TrashKind, string> = {
  project: '项目',
  page: '页面',
  session: '对话',
}

function KindIcon({ kind }: { kind: TrashKind }) {
  if (kind === 'project') return <Folder size={15} aria-hidden="true" />
  if (kind === 'page') return <FileText size={15} aria-hidden="true" />
  return <MessageSquare size={15} aria-hidden="true" />
}

export function TrashPanel() {
  const client = useQueryClient()
  const { notify } = useToast()
  // 回收站是"删了就变"的列表：每次打开都要看磁盘现状（别吃 30s 的全局 staleTime，
  // 否则刚删完再进来会看到旧列表 —— 用户 2026-11-17 报的"过了好久才显示"就是这个）。
  const query = useQuery({
    queryKey: queryKeys.trashList(),
    queryFn: trashApi.list,
    staleTime: 0,
    refetchOnMount: 'always',
  })
  const [busy, setBusy] = useState<string | null>(null)
  const [purging, setPurging] = useState<TrashEntryInfo | null>(null)
  const [emptying, setEmptying] = useState(false)

  const entries = query.data ?? []

  /** 恢复 / 删除之后：回收站自己 + 所有可能被影响的列表。 */
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: queryScopes.trash }),
      client.invalidateQueries({ queryKey: queryScopes.projects }),
      client.invalidateQueries({ queryKey: queryScopes.projectPages }),
      client.invalidateQueries({ queryKey: queryScopes.projectSessions }),
      client.invalidateQueries({ queryKey: queryScopes.projectDatasets }),
    ])
  }

  const restore = async (entry: TrashEntryInfo) => {
    setBusy(entry.id)
    try {
      const result = await trashApi.restore(entry.id)
      await refresh()
      const dropped = result.dropped_dataset_ids.length
      notify(
        'success',
        `已恢复「${result.name}」`,
        dropped > 0
          ? `有 ${dropped} 个数据集引用已失效（数据集不在这个工作区里），没有一起恢复。`
          : undefined,
      )
    } catch (err) {
      notify('error', '恢复失败', invokeErrorDetail(err))
    } finally {
      setBusy(null)
    }
  }

  const purge = async () => {
    if (!purging) return
    await trashApi.purge(purging.id)
    await refresh()
    notify('success', `已彻底删除「${purging.name}」`)
  }

  const empty = async () => {
    const count = await trashApi.empty()
    await refresh()
    notify('success', `回收站已清空（${count} 条）`)
  }

  return (
    <section className="ap-section">
      <div className="ap-section-head">
        <span className="ap-section-title">回收站</span>
      </div>

      <div className="ap-rows">
        {query.isPending ? (
          <div className="ap-row">
            <span className="ap-row__desc">读取中…</span>
          </div>
        ) : query.isError ? (
          <div className="ap-row">
            <span className="ap-row__desc">读取回收站失败：{invokeErrorDetail(query.error)}</span>
            <Button variant="secondary" size="sm" onClick={() => void query.refetch()}>
              重试
            </Button>
          </div>
        ) : (
          <>
            {/* 「清空回收站」固定在第一行（用户 2026-11-17）：条目多了也不用滚到底才找得到。
                空回收站没有可清的东西，这一行就不出现。 */}
            {entries.length > 0 && (
              <div className="ap-row">
                <span className="ap-row__label">清空回收站</span>
                <IconButton
                  label="清空回收站"
                  variant="danger"
                  className="wst__danger"
                  hideTitle
                  data-tooltip="清空回收站"
                  onClick={() => setEmptying(true)}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </IconButton>
              </div>
            )}
            {entries.length === 0 && (
              <div className="ap-row">
                <span className="wst__empty">回收站是空的</span>
              </div>
            )}
            {entries.map((entry) => (
              <div key={entry.id} className="ap-row">
                <span className="wst__main">
                  <span className="wst__icon">
                    <KindIcon kind={entry.kind} />
                  </span>
                  <span className="ap-row__labels">
                    <span className="ap-row__label wst__name" title={entry.name}>
                      {entry.name}
                    </span>
                    <span className="ap-row__desc" title={entry.origin}>
                      {KIND_LABEL[entry.kind]}
                      {entry.project_name ? ` · ${entry.project_name}` : ''} ·{' '}
                      {relativeTimeFromSeconds(entry.deleted_at)}删除
                    </span>
                  </span>
                </span>
                <span className="wst__actions">
                  <IconButton
                    label="恢复"
                    hideTitle
                    data-tooltip="恢复"
                    disabled={busy !== null}
                    onClick={() => void restore(entry)}
                  >
                    <Undo2 size={16} aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label="彻底删除"
                    variant="danger"
                    className="wst__danger"
                    hideTitle
                    data-tooltip="彻底删除"
                    disabled={busy !== null}
                    onClick={() => setPurging(entry)}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </IconButton>
                </span>
              </div>
            ))}
          </>
        )}
      </div>

      {purging && (
        <ConfirmDialog
          title="彻底删除"
          message={
            <>
              将永久删除 <strong>&quot;{purging.name}&quot;</strong>。
            </>
          }
          warning="这一步不可撤销，回收站里也不会再留副本。"
          confirmLabel="彻底删除"
          danger
          onClose={() => setPurging(null)}
          onConfirm={purge}
        />
      )}

      {emptying && (
        <ConfirmDialog
          title="清空回收站"
          message={<>将永久删除回收站里的 {entries.length} 条内容。</>}
          warning="这一步不可撤销。"
          confirmLabel="清空"
          danger
          onClose={() => setEmptying(false)}
          onConfirm={empty}
        />
      )}
    </section>
  )
}
