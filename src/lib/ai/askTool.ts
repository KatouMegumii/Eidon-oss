/**
 * `ask_user_question` 的工具定义（2026-11-12 从 `askUser.ts` 拆出）。
 *
 * 为什么单独一个文件：**通道**（谁在等、超时、暂停、怎么回答）和**工具**（参数 schema、
 * 模型看到什么）是两件事，凑在一起已经顶到 400 行的新文件上限。状态全在 `askUser.ts`。
 */
import { Type, type Static } from 'typebox'
import type { EidonTool } from './tools'
import {
  ASK_TIMEOUT_MS,
  askUser,
  MAX_OPTIONS,
  MAX_QUESTIONS,
  normalizeQuestions,
  type AskUserAnswer,
  type AskUserQuestion,
} from './askUser'

const askParams = Type.Object({
  questions: Type.Array(
    Type.Object({
      header: Type.Optional(Type.String({ description: '一行小标题（如「选数据源」），可省略' })),
      question: Type.String({ description: '要问用户的问题（一句，具体）' }),
      options: Type.Optional(
        Type.Array(
          Type.Object({
            label: Type.String({ description: '选项文字（短语，不是句子）' }),
            description: Type.Optional(Type.String({ description: '选项的补充说明' })),
          }),
          { description: `可选项（≤${MAX_OPTIONS} 个）。不给就是自由回答` },
        ),
      ),
      multi_select: Type.Optional(Type.Boolean({ description: '是否允许多选（默认单选）' })),
    }),
    { description: `要问的问题（1–${MAX_QUESTIONS} 个）` },
  ),
})

type AskParams = Static<typeof askParams>

export interface AskUserResult {
  questions: AskUserQuestion[]
  answers: AskUserAnswer[]
}

export const askUserQuestionTool: EidonTool<typeof askParams, AskUserResult> = {
  name: 'ask_user_question',
  label: '向你提问',
  description:
    '停下来问用户一个问题（可带 2–6 个可选项，也允许自由回答），等用户答完再继续。' +
    '用于**真的必须知道、又推不出来**的选择：用哪个数据集 / 哪种口径 / 要不要落地这一批改动。' +
    '能从当前界面或工具结果读出来的不要问；一次最多问 3 个问题，问题要具体、选项要是短语。' +
    '用户可以「跳过」（你会拿到空 answers）或取消（那时是一个错误）—— 都别换个问法再问一遍，先把能做的做了。',
  parameters: askParams,
  // 提问不改任何东西，只读档也应该能问。
  permission: 'auto',
  execute: async (toolCallId, params) => {
    const questions = normalizeQuestions((params as AskParams | undefined)?.questions)
    if (questions.length === 0) throw new Error('没有问题可问（questions 为空或格式不对）')
    const answers = await askUser(toolCallId, questions, { timeoutMs: ASK_TIMEOUT_MS })
    if (answers === null) {
      // 取消与超时在这里是同一种结局（用户没答），所以用一句中性的话：不把"取消"说成
      // "没等够 120 秒"。模型该做的事也一样 —— 别再问一遍，先做能做的。
      throw new Error(
        `用户没有回答（可能走开了、取消了这一轮，或等太久）——` +
          `别换个问法再问一遍，先把能做的做了，或者直接说明你在等他确认什么。`,
      )
    }
    const result: AskUserResult = { questions, answers }
    return {
      content: [{ type: 'text', text: JSON.stringify(result) }],
      details: result,
    }
  },
}
