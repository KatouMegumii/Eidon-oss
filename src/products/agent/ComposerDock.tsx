/**
 * 输入卡上方的浮窗座位（P7 · 2026-11-12）。
 *
 * 三块东西都长在**输入卡这一侧**，因为它们都是"你现在要处理的事"，不是对话记录：
 *
 * ```
 *   [ 提问 ]      模型停下等你回答（阻塞；答完就消失）
 *   [ 任务 ]      这一轮的计划（默认收起，一行进度）
 *   [ 确认 ]      会改数据的工具在落地前等你点头（干跑预览）
 *   [ 排队 ]      ……
 *   [ 输入卡 ]
 * ```
 *
 * 为什么收在一处：它们各自都要读 store（`pendingApproval` / transcript）并各自
 * 决定"现在要不要出现"。摊在 `AgentWindow` 里会让那个函数继续长（巨函数守卫只许变小），
 * 也会让"输入卡上方有什么"散在三处。这里只做装配，样式与行为各自在自己那一份里。
 */
import { useAgentStore } from '../../store/agentStore'
import { Button } from '../../components/controls/Button'
import { AskDock } from './AskDock'
import { StateDot } from './transcriptPrimitives'
import { TodoDock } from './TodoDock'
import { GoalDock } from './GoalDock'
import { GoalDialog } from './GoalDialog'
import { useGoalSync } from './useGoal'
import { useMemoryLoad } from './useMemoryLoad'

/**
 * 确认卡片：会改东西的工具在真正执行前停在这里等用户点头。
 *
 * 形制照 DSH 的 `ApprovalCard`（`dsh-client-ui-approval`）：
 *
 * ```
 *   ┌───────────────────────────────┐
 *   │ ● 等待审批                     │  ← 警告色条（10/16，13/20）
 *   ├───────────────────────────────┤
 *   │ 修改页面                       │  ← 标题 16/24 · 500
 *   │ 新增 1                         │  ← 说明 13/20 · 次级色
 *   ├───────────────────────────────┤
 *   │                  拒绝   允许   │  ← 动作行靠右（14/16，缝 8）
 *   └───────────────────────────────┘
 * ```
 *
 * 为什么是这张而不是一条横条：它是一次**拦截**，得先看见"在等你"，再看见"要改什么"，
 * 最后才是两枚键。预览是**干跑**出来的（工具自己给），不是"先改了再报告"。
 */
function ApprovalCard({
  label,
  preview,
  onResolve,
}: {
  label: string
  preview: string
  onResolve: (approved: boolean) => void
}) {
  return (
    <section className="agent-dock agent-dock--approve" role="group" aria-label="需要确认的改动">
      <div className="agent-approve__strip">
        <StateDot state="warning" />
        <span>等待审批</span>
      </div>
      <div className="agent-approve__body">
        <div className="agent-approve__title">{label}</div>
        <p className="agent-approve__preview">{preview}</p>
      </div>
      <div className="agent-approve__actions">
        <Button variant="secondary" onClick={() => onResolve(false)}>
          拒绝
        </Button>
        <Button variant="primary" onClick={() => onResolve(true)}>
          允许
        </Button>
      </div>
    </section>
  )
}

export function ComposerDock() {
  // 输入卡是助手的常驻座位：记忆在这里读一次进内存（请求路径上不跑 IPC）。
  useMemoryLoad()
  // 目标跟着会话走：新对话清掉、第一段会话建出来时补存。
  useGoalSync()
  const pendingApproval = useAgentStore((state) => state.pendingApproval)
  const resolveApproval = useAgentStore((state) => state.resolveApproval)
  const mode = useAgentStore((state) => state.mode)
  const setMode = useAgentStore((state) => state.setMode)
  const items = useAgentStore((state) => state.items)
  const streaming = useAgentStore((state) => state.streaming)
  const send = useAgentStore((state) => state.send)
  /**
   * 计划档已经出过方案 = 给用户一个明确的下一步。
   *
   * 否则他只能自己想起来"先切档位、再打一句开始" —— 而切档位这件事，
   * 本来是助手这一侧该替他记住的。
   */
  const planReady =
    mode === 'plan' &&
    !streaming &&
    items.some((item) => item.role === 'assistant' && !item.streaming)

  return (
    <>
      <GoalDock />
      <AskDock />
      <TodoDock />
      {pendingApproval && (
        <ApprovalCard
          label={pendingApproval.label}
          preview={pendingApproval.preview}
          onResolve={resolveApproval}
        />
      )}
      <GoalDialog />
      {planReady && (
        <div className="agent-plan-ready">
          <button
            type="button"
            className="agent__btn agent-plan-ready__go"
            onClick={() => {
              setMode('approve')
              void send('按上面的方案执行')
            }}
          >
            按方案执行
          </button>
        </div>
      )}
    </>
  )
}
