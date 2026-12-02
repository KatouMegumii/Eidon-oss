/**
 * 步骤组头（照 DSH 的 `ChatGroupSeat` → `ProcessGroupHeader`）。
 *
 * 组头读的是**这一组过程的摘要**，不是某一行的标题：
 * - 跑完了 → `已完成分析` / `执行了命令` / `已读取数据并修改了页面`（类目拼出来的）
 * - 还在跑 → `正在运行命令`；入参还在流入时是 `准备…`；后面可跟一行明细
 *
 * 视觉：14/24 tertiary、gap 6、无边框；左侧 16px 槽里常态是活动图标，
 * hover / 聚焦 / 展开时换成 chevron（展开向上）；展开时组头下留 8px。
 */
import {
  Bot,
  Brain,
  ChevronDown,
  ChevronUp,
  Code2,
  Eye,
  Globe,
  Image as ImageIcon,
  ListTodo,
  MessageCircleQuestion,
  PencilLine,
  Search,
  Table2,
  Sparkles,
  SquarePen,
  Terminal,
  type LucideIcon,
} from 'lucide-react'
import type { StepActivity } from '../../lib/ai/processGroups'
import { TextShimmer } from './transcriptPrimitives'

/** 类目 → 图标（照 DSH 的 `PROCESS_ICONS`，换成 lucide 的语义名）。 */
const ACTIVITY_ICONS: Record<StepActivity, LucideIcon> = {
  thinking: Brain,
  read: Eye,
  readImage: ImageIcon,
  search: Search,
  query: Table2,
  write: PencilLine,
  edit: SquarePen,
  commands: Terminal,
  code: Code2,
  webSearch: Globe,
  webFetch: Eye,
  subagents: Bot,
  plan: ListTodo,
  questions: MessageCircleQuestion,
  tools: Sparkles,
}

export function StepProcessHeader({
  activity,
  label,
  detail,
  open,
  running,
  grouped = true,
  onToggle,
  bodyId,
}: {
  activity: StepActivity
  label: string
  /** 运行中那一行明细（"· 3 处改动"）；空串就不画。 */
  detail?: string
  open: boolean
  running: boolean
  /** 不分组（完全展开 / 运行中的详细档）：组头整条不画。 */
  grouped?: boolean
  onToggle: () => void
  bodyId?: string
}) {
  if (!grouped) return null
  const Icon = ACTIVITY_ICONS[activity]
  const title = detail !== undefined && detail !== '' ? `${label} · ${detail}` : label

  return (
    <button
      type="button"
      className="step-process"
      data-open={open ? 'true' : undefined}
      data-activity={activity}
      aria-expanded={open}
      aria-controls={bodyId}
      onClick={(event) => {
        // 收起/展开会让内容重排，先把焦点钉在组头上（DSH 同款）。
        event.currentTarget.focus()
        onToggle()
      }}
    >
      <span className="step-process__leading" aria-hidden="true">
        <span className="step-process__activity">
          <Icon size={14} strokeWidth={1.8} />
        </span>
        <span className="step-process__chevron">
          {open ? (
            <ChevronUp size={14} strokeWidth={1.8} />
          ) : (
            <ChevronDown size={14} strokeWidth={1.8} />
          )}
        </span>
      </span>
      <TextShimmer active={running}>
        <span className="step-process__label">{title}</span>
      </TextShimmer>
    </button>
  )
}
