/**
 * 轮末的「本轮改动」卡片 —— DSH 的 ChangedFiles 卡片在 Eidon 里的对应物。
 *
 * DSH 的助手改的是文件，所以它在一轮收尾处列"已编辑 xxx / N 个文件 + 增删行数"；
 * Eidon 的助手改的是**画布组件**（`apply_canvas_patch`），所以同一张卡片的每一行
 * 是一个组件：标题给"已修改「标题」/ 本轮改动 N 个组件"，行里给新增/修改/删除，
 * 点一行在画布上定位到那个组件。
 *
 * 视觉照 DSH 的 `ChangedFiles.module.css`：
 *   · 卡片：0.5px 细边 + 大圆角；
 *   · 头：60px 高、40px 图标块、标题 13/20 / 统计 10/16；
 *   · 行：最小 24px；组件名 12/18，改动类型 10/18 等宽；
 *   · 超过 4 行先收起，展开后从底部收起。
 *
 * 结构上它是**轮末的一部分**：在收尾正文之后、动作行之前（DSH 也是这个位置）。
 */
import { useMemo, useState } from 'react'
import { ChevronDown, LayoutDashboard } from 'lucide-react'
import type { PatchChangeView } from '../../lib/ai/toolViews'
import { getPageBridge } from '../../lib/bridges'

const KIND_LABEL: Record<PatchChangeView['kind'], string> = {
  add: '新增',
  update: '修改',
  remove: '删除',
}

/** 同一条改动被多次 patch 命中时只留最后一条（按 id 去重，保留首次出现的位置）。 */
function dedupe(changes: readonly PatchChangeView[]): PatchChangeView[] {
  const out: PatchChangeView[] = []
  const at = new Map<string, number>()
  for (const change of changes) {
    const index = at.get(change.id)
    if (index === undefined) {
      at.set(change.id, out.length)
      out.push(change)
    } else {
      out[index] = change
    }
  }
  return out
}

export function TurnChangesCard({ changes }: { changes?: readonly PatchChangeView[] }) {
  const [expanded, setExpanded] = useState(false)
  const unique = useMemo(() => dedupe(changes ?? []), [changes])
  if (unique.length === 0) return null

  const counts = unique.reduce<Record<PatchChangeView['kind'], number>>(
    (acc, c) => ({ ...acc, [c.kind]: acc[c.kind] + 1 }),
    { add: 0, update: 0, remove: 0 },
  )
  const countText = (Object.keys(KIND_LABEL) as PatchChangeView['kind'][])
    .filter((kind) => counts[kind] > 0)
    .map((kind) => `${KIND_LABEL[kind]} ${counts[kind]}`)
    .join(' · ')

  const title =
    unique.length === 1
      ? `已修改「${unique[0].label || '组件'}」`
      : `本轮改动 ${unique.length} 个组件`
  const shown = expanded ? unique : unique.slice(0, 4)
  const bridge = getPageBridge()

  return (
    <div className="ai-changes" data-single={unique.length === 1}>
      <div className="ai-changes__header">
        <span className="ai-changes__tile" aria-hidden="true">
          <LayoutDashboard size={20} strokeWidth={1.7} />
        </span>
        <span className="ai-changes__titles">
          <span className="ai-changes__title">{title}</span>
          <span className="ai-changes__stat">{countText}</span>
        </span>
      </div>
      <ul className="ai-changes__list">
        {shown.map((change) => (
          <li key={`${change.id}:${change.kind}`}>
            <button
              type="button"
              className="ai-changes__row"
              data-kind={change.kind}
              disabled={!bridge}
              aria-label={`在画布中定位 ${change.label || change.id}`}
              onClick={() => getPageBridge()?.locate(change.id)}
            >
              <span className="ai-changes__name">{change.label || change.id}</span>
              <span className="ai-changes__kind">{KIND_LABEL[change.kind]}</span>
            </button>
          </li>
        ))}
      </ul>
      {unique.length > 4 && (
        <button
          type="button"
          className="ai-changes__toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          <ChevronDown size={14} strokeWidth={1.8} aria-hidden="true" />
          {expanded ? '收起' : `展开全部 ${unique.length} 个`}
        </button>
      )}
    </div>
  )
}
