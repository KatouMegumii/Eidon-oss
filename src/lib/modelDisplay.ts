/**
 * 把模型名拆成「名字 / 输入价 / 输出价 / 档位」—— 取色盘之外的**唯一**一份实现。
 *
 * 后端把模型名拼成一句可读文本（例如 `DeepSeek-V4-Flash-yun[1M] ($0.1/$0.2) [M3]`），
 * 界面上要分列展示，就得把它拆回来。原来这段逻辑在 `AiChatPanel` 与 `CredentialsPage`
 * 里**各抄了一份、逐字节相同**（2026-10-14 code review 合并到这里）。
 *
 * 口径：只认**结尾**的 `[M数字]` 与 `(a/b)` 两段；括号里不是两段（没有 `/`）就整段不当价格。
 * 认不出来就返回原串（`name` 为清理掉 `[...]` 之后的剩余部分），**不抛错** ——
 * 名字是后端给的展示文本，格式不认识不是错误。
 */
export interface ModelDisplay {
  name: string
  input: string
  output: string
  level: string
}

export function parseModelDisplay(s: string): ModelDisplay {
  let rest = s.trim()
  let level = ''
  const lm = rest.match(/\[M(\d+)\]\s*$/)
  if (lm) {
    level = `M${lm[1]}`
    rest = rest.slice(0, lm.index).trim()
  }
  let input = ''
  let output = ''
  const pm = rest.match(/\(([^)]*)\)\s*$/)
  if (pm) {
    const parts = pm[1].split('/')
    if (parts.length === 2) {
      input = parts[0].trim()
      output = parts[1].trim()
    }
    rest = rest.slice(0, pm.index).trim()
  }
  const name = rest.replace(/\[[^\]]*\]/g, '').trim()
  return { name, input, output, level }
}

/**
 * 触发器等窄容器里的模型短名：只留第一个 `[` / `(`（含全角）之前的主体。
 *
 * 端点返回的 name 常带一长串元信息（`qwen3.7-max[1M] ($1.8/$5.3) [M3]`），
 * 放进 28px 高的触发器会被截成半截（用户 2026-10-19："不要搞这么长的全名啊"）。
 * 原始全名不丢：界面挂在 `title` 上，hover 才看。
 *
 * 只有元信息、没有主体时**原样返回**，不返回空串。
 */
export function shortModelName(name: string): string {
  const cut = name.search(/[[(（]/)
  const base = cut === -1 ? name : name.slice(0, cut)
  return base.trim() || name.trim()
}
