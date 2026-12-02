/**
 * 输入卡左下角那枚 `+` 的菜单（用户 2026-10-19 给的样式，照 DSH）。
 *
 * 原本 `+` 只干一件事：弹文件选择器。但同一个位置在别的 harness 里是"往这一轮里
 * 加东西"的总入口 —— 文件、目标、计划、反馈。这里按同一套列出来。
 *
 * **没实现的就置灰并标「待接入」**：这是本仓的硬规矩（"unimplemented features
 * looking clickable" 明令禁止）。等 agent 能力补齐后把 `ready` 改成 `true` 即可，
 * 不留半分"看起来能点、点下去没反应"的假象。
 */
import { useRef, useState } from 'react'
import { CircleDashed, FileText, MessageSquarePlus, Target, Plus } from 'lucide-react'
import { Menu } from '../../components/controls/Menu'
import type { AgentMode } from '../../lib/ai/modes'

interface AttachItem {
  id: string
  label: string
  hint: string
  icon: typeof FileText
  ready: boolean
}

const ITEMS: AttachItem[] = [
  { id: 'file', label: '文件', hint: '添加图片', icon: FileText, ready: true },
  { id: 'goal', label: '目标', hint: '设置或查看长期任务目标', icon: Target, ready: true },
  { id: 'plan', label: '计划', hint: '进入或退出计划模式', icon: CircleDashed, ready: true },
  {
    id: 'feedback',
    label: '反馈',
    hint: '发送关于当前会话的反馈',
    icon: MessageSquarePlus,
    ready: false,
  },
]

export function AttachMenu({
  onPickFile,
  mode,
  onTogglePlan,
  onGoal,
}: {
  onPickFile: () => void
  /** 当前档位：计划那一行的说明跟着它变（进入 / 退出）。 */
  mode: AgentMode
  onTogglePlan: () => void
  /** 打开「目标」编辑卡。 */
  onGoal: () => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  return (
    <div className="agent__picker agent__attach-menu" ref={rootRef}>
      <button
        type="button"
        className="agent__attach"
        aria-label="添加内容"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Plus size={16} strokeWidth={1.8} />
      </button>

      {/* 往上开、左缘对齐 `+`（输入卡贴底；点外面 / Esc 关在 `Menu` 里） */}
      <Menu
        anchor={rootRef}
        open={open}
        onClose={() => setOpen(false)}
        className="agent__picker-menu agent__attach-menu__panel"
        side="above"
        sideOffset={8}
        ariaLabel="添加内容"
      >
        {ITEMS.map((item) => {
          const Icon = item.icon
          const hint =
            item.id === 'plan' ? (mode === 'plan' ? '退出计划模式' : '进入计划模式') : item.hint
          return (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className="agent__attach-row"
              disabled={!item.ready}
              onClick={() => {
                if (!item.ready) return
                setOpen(false)
                if (item.id === 'plan') onTogglePlan()
                else if (item.id === 'goal') onGoal()
                else onPickFile()
              }}
            >
              <Icon size={14} className="agent__attach-row__icon" aria-hidden="true" />
              <span className="agent__attach-row__label">{item.label}</span>
              <span className="agent__attach-row__hint">{item.ready ? hint : '待接入'}</span>
            </button>
          )
        })}
      </Menu>
    </div>
  )
}
