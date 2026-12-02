/**
 * 输入卡上那枚 `+`：把 AttachMenu 接到当前档位上。
 *
 * 「计划」那一行要读 / 写档位（进 / 出计划模式），而档位在 store 里 —— 让这一层去接，
 * `AgentWindow` 就只传一个"选文件"的回调（那个函数已经贴着巨函数上限）。
 */
import { useAgentStore } from '../../store/agentStore'
import { setGoalEditing } from '../../lib/ai/goal'
import { AttachMenu } from './AttachMenu'

export function ComposerAttach({ onPickFile }: { onPickFile: () => void }) {
  const mode = useAgentStore((s) => s.mode)
  const setMode = useAgentStore((s) => s.setMode)
  return (
    <AttachMenu
      onPickFile={onPickFile}
      mode={mode}
      onTogglePlan={() => setMode(mode === 'plan' ? 'approve' : 'plan')}
      onGoal={() => setGoalEditing(true)}
    />
  )
}
