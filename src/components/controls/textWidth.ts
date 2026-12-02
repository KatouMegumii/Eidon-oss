/**
 * 量一段文字渲染出来有多宽（px）。
 *
 * 用来给浮层算一个"至少要这么宽"的下限：下拉里最长的那条选项不能被自己的省略号截掉
 * （用户截图：操作符下拉里「大于或等于」显示成「大于…」）。CSS 这边算不出来——
 * 选项文字是 `flex: 1 + min-width: 0 + text-overflow: ellipsis`，浮层又被触发器的
 * 宽度钉住，谁都不会主动变宽。
 *
 * 走 canvas 的 `measureText`（不碰布局，量多少次都不触发重排）；没有 2D 上下文时
 * （jsdom / 极端环境）退回**按字符估算，宁可估宽一点**——估宽只是浮层略胖，估窄就会截字。
 */
function estimateWidth(text: string, fontSize: number): number {
  // 全角（中日韩、全角标点）按 1em，其余按 0.6em
  let units = 0
  for (const ch of text)
    units +=
      /[\u1100-\u115f\u2e80-\ua4cf\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(
        ch,
      )
        ? 1
        : 0.6
  return units * fontSize
}

let ctx: CanvasRenderingContext2D | null | undefined

function context(): CanvasRenderingContext2D | null {
  if (ctx !== undefined) return ctx
  try {
    ctx = document.createElement('canvas').getContext('2d')
  } catch {
    ctx = null
  }
  return ctx
}

/**
 * `font` 要传完整的 CSS font（例如 `'13px -apple-system, "PingFang SC", sans-serif'`，
 * 直接从 `getComputedStyle(el).font` 拿）。
 */
export function textWidth(text: string, font: string): number {
  if (text === '') return 0
  const c = context()
  if (!c) {
    // 兜底：从 font 串里抠出字号（`13px …`），抠不到就按 13px 算
    const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 13)
    return estimateWidth(text, size)
  }
  const prev = c.font
  c.font = font
  const w = c.measureText(text).width
  c.font = prev
  return w
}
