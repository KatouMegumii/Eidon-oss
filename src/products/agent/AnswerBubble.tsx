/**
 * 回答气泡：一次**已经答完的提问**，落成一条右对齐的用户气泡（P7 · 2026-11-12）。
 *
 * 为什么要有它（用户："第五条，也做"）：答完之后，卡片从输入卡上方消失了，
 * 而对话里那条工具行在标准档下被收进过程组头 —— 用户再也看不见自己当时选了什么。
 * 照 DSH：每批问答各落一条右对齐气泡，逐题列出问题与当时的回答，只落一次。
 *
 * 复用用户气泡的样式（`.ai-msg--user` + `.ai-msg__text`）：它本来就是"我说的话"，
 * 不该另起一套气泡皮；区别只在里面分两行 —— 问题浅一点、答案正常。
 */
import type { ToolCardView } from '../../lib/ai/transcript'
import { asAskAnswersView } from '../../lib/ai/toolViews'

export function AnswerBubble({ tool }: { tool: ToolCardView }) {
  const view = asAskAnswersView(tool.details)
  if (view === null) return null

  return (
    <div className="ai-msg ai-msg--user agent-answer">
      <div className="ai-msg__text">
        {view.items.map((item, index) => (
          <div className="agent-answer__item" key={`${item.question}-${index}`}>
            <div className="agent-answer__question">{item.question}</div>
            <div className="agent-answer__value">
              {[...item.selected, ...(item.custom === null ? [] : [item.custom])].join('、')}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
