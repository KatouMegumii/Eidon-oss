/**
 * 对话正文的 Markdown 渲染（回复与思考共用）。
 *
 * 按 DSH 的 `MarkdownText` / `AssistantMarkdown` 口径收在一处：
 *   · 正文 14/24、段落 16px、标题 21/19/18/14；
 *   · 表格 13/22，表头 500、单元格 10×16，只有横线（0.5px），第一列/最后一列
 *     贴齐正文缘；列多的表在**自己的横向滚动层**里滚，不把整页撑宽；
 *   · 代码块 11/19、圆角 16 那套视觉（Eidon 取最大一档圆角），banner 常驻、
 *     sticky、复制是 icon；
 *   · 行内代码 0.875em + 0.5px 细边；
 *   · 链接常态无下划线，hover / focus 才虚线。
 *
 * 思考用的是同一个渲染器，只是 `variant="compact"`（13/20、次级色、段落 4px），
 * 这样思考里的 Markdown 也**是 Markdown**，而不是一段等宽 JSON 似的纯文本。
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
// `lib/common`（约 40 种常用语言）而不是全量入口：旧面板用 `highlightAuto` 把整套语言
// 都拖进了包（实测 ~586 kB）。这里够用，且 `highlightAuto` 的兜底也还在。
import hljs from 'highlight.js/lib/common'
import { Check, Copy } from 'lucide-react'
import { tableLayout, type TableLayout } from '../../lib/ai/tableLayout'

/**
 * 表格（照 DSH 的 `TableWrapper` + `.md-table-wide`）。
 *
 * 宽度不是"数几列"猜出来的，是**实测**的：
 *   ① 自然宽度装得下正文列 ⇒ 铺满（`width:100%`）；
 *   ② 装不下 ⇒ 伸进正文列两侧的留白，仍装不下才在自己这层横向滚。
 *
 * 量法：临时把表格按 `max-content` 排一次拿到自然宽度，量完立刻还原内联样式；
 * 判断交给纯函数 `tableLayout`（可单测），这里只负责量与环境。
 */
function TableBlock({ children }: { children?: React.ReactNode }) {
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const signatureRef = useRef('')
  const [layout, setLayout] = useState<TableLayout>({ mode: 'fill', bleed: 0 })

  useLayoutEffect(() => {
    const wrap = wrapRef.current
    const table = wrap?.firstElementChild as HTMLElement | null
    const column = wrap?.closest('.agent__column') as HTMLElement | null
    const body = wrap?.closest('.agent__body') as HTMLElement | null
    if (!wrap || !table || !column || !body) return

    // 只在"列宽 / 正文区宽 / 表格文字量"变了时重量：流式时每个字都会重渲染。
    const signature = `${column.clientWidth}:${body.clientWidth}:${table.textContent?.length ?? 0}`
    if (signature === signatureRef.current) return
    signatureRef.current = signature

    // 量自然宽度：临时按 max-content 排一次（量完立刻还原，不把内联样式留在 DOM 上）。
    const previousWidth = table.style.width
    const previousMaxWidth = table.style.maxWidth
    table.style.width = 'max-content'
    table.style.maxWidth = 'max-content'
    const natural = table.getBoundingClientRect().width
    table.style.width = previousWidth
    table.style.maxWidth = previousMaxWidth

    const computed = getComputedStyle(body)
    const paddingX =
      (Number.parseFloat(computed.paddingLeft) || 0) +
      (Number.parseFloat(computed.paddingRight) || 0)
    const next = tableLayout({
      natural,
      column: column.clientWidth,
      bodyInner: Math.max(0, body.clientWidth - paddingX),
    })
    setLayout((previous) =>
      previous.mode === next.mode && previous.bleed === next.bleed ? previous : next,
    )
    // `children` 每帧都是新节点（流式时每帧都会重渲染）；真正的重复测量由上面的
    // 签名守卫挡掉，所以这里显式声明依赖、不写空数组。
  }, [children])

  const bleed = layout.mode === 'bleed' ? layout.bleed : 0

  return (
    <div
      ref={wrapRef}
      className={`ai-table-wrap${layout.mode === 'bleed' ? ' ai-table-wrap--bleed' : ''}`}
      /* 伸进两侧留白：负外边距 + 等量加宽（留白是实测的，窗口窄时会是 0）。 */
      /* 只借**右侧**留白（照 DSH 的 `.md-table-wide`）：左缘必须跟正文对齐，
         两侧对称伸展会把整张表往左推。用 `marginRight` 而不是 `marginInline`
         简写 —— 后者在 jsdom 里写不进 `style`，老引擎也不一定支持。 */
      style={bleed > 0 ? { marginRight: -bleed, width: `calc(100% + ${bleed}px)` } : undefined}
    >
      <table>{children}</table>
    </div>
  )
}

function CodeBlock({ children, className }: { children?: React.ReactNode; className?: string }) {
  const [copied, setCopied] = useState(false)
  const text = String(children ?? '')
  const language = /language-(\w+)/.exec(className ?? '')?.[1] ?? 'text'

  const html = useMemo(() => {
    try {
      if (language !== 'text' && hljs.getLanguage(language)) {
        return hljs.highlight(text, { language, ignoreIllegals: true }).value
      }
      return hljs.highlightAuto(text).value
    } catch {
      return null
    }
  }, [text, language])

  const copy = () => {
    const pending = navigator.clipboard?.writeText(text)
    // 没有剪贴板 API 时不要假装复制成功。
    if (!pending) return
    void pending
      .then(() => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1200)
      })
      .catch(() => undefined)
  }

  return (
    <div className="ai-code">
      {/* 照 DSH 的 `bannerWrap`：sticky 的是**不透明**的外层，语言/复制在里层。
          只给 header 自己 sticky + 半透明底色时，滚动的代码会从它下面透出来，
          看起来像一片浮在代码上的圆角药丸（用户 2026-10-20 的截图）。 */}
      <div className="ai-code__banner">
        <div className="ai-code__header">
          <span className="ai-code__lang">{language}</span>
          <button
            type="button"
            className="ai-code__copy"
            aria-label={copied ? '已复制' : '复制代码'}
            data-tooltip={copied ? '已复制' : '复制'}
            onClick={copy}
          >
            {copied ? (
              <Check size={14} strokeWidth={1.8} aria-hidden="true" />
            ) : (
              <Copy size={14} strokeWidth={1.8} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
      <pre className="ai-code__pre">
        {html === null ? <code>{text}</code> : <code dangerouslySetInnerHTML={{ __html: html }} />}
      </pre>
    </div>
  )
}

/**
 * 渲染器表与插件必须**提到模块级**：`components` 里的每个函数都是 React 组件类型，
 * 内联写在 JSX 里会让身份每帧都变 —— react-markdown 把它们当"换了组件"，
 * 整棵子树（代码块、表格）被卸载重挂载：流式时每帧丢一次复制状态、重跑一次高亮。
 */
const REMARK_PLUGINS = [remarkGfm]

const COMPONENTS: Components = {
  // 代码块由 `CodeBlock` 自己画 banner + pre，外层不再套一个 `<pre>`。
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children }) =>
    className?.includes('language-') || String(children).includes('\n') ? (
      <CodeBlock className={className}>{children}</CodeBlock>
    ) : (
      <code className="ai-inline-code">{children}</code>
    ),
  // 照 DSH 的 `TableWrapper`：先量自然宽度，装得下就铺满，装不下才伸进留白 / 横向滚。
  table: ({ children }) => <TableBlock>{children}</TableBlock>,
}

export type MarkdownVariant = 'reply' | 'compact'

export function MarkdownBody({
  text,
  variant = 'reply',
}: {
  text: string
  /** `compact` = 思考正文：13/20、次级色、更紧的段落间距。 */
  variant?: MarkdownVariant
}) {
  return (
    <div className={`ai-md${variant === 'compact' ? ' ai-md--compact' : ''}`}>
      <Markdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
        {text}
      </Markdown>
    </div>
  )
}
