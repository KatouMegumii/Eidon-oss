import { useEffect, useState, type CSSProperties } from 'react'
import type { EditorThemeId } from '../../../lib/editor/editorThemeMeta'
import { MONACO_FONT_FAMILY } from '../../../lib/editor/editorSettings'
import { getThemeData } from '../../../components/editor/themeRegistry'
import { colorizeSql, ensureTextmateReady, type SqlSpan } from '../../../components/editor/textmate'

/**
 * StaticSqlPreview —— 主题「烘焙」预览：不起真实编辑器，直接把示例 SQL 按主题
 * 用 TextMate 分词（VS Code 同款）渲染成纯 HTML。与真实 Monaco 编辑器共用同一份
 * 主题数据与语法，因此所见即所得。
 */

interface Props {
  code: string
  themeId: EditorThemeId
  fontSize: number
}

export function StaticSqlPreview({ code, themeId, fontSize }: Props) {
  const data = getThemeData(themeId)
  const bg = data?.colors['editor.background'] ?? '#1e1e1e'
  const fg = data?.colors['editor.foreground'] ?? '#d4d4d4'
  const [spans, setSpans] = useState<SqlSpan[] | null>(null)

  useEffect(() => {
    let cancelled = false
    void ensureTextmateReady()
      .then(() => {
        if (cancelled || !data) return
        setSpans(colorizeSql(code, data.tokenColors, fg))
      })
      .catch(() => {
        // TextMate 加载失败时保持空白预览，不阻塞设置页
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, themeId])

  return (
    <pre
      aria-label="主题预览"
      style={{
        margin: 0,
        padding: '12px 14px',
        fontSize,
        lineHeight: 1.5,
        background: bg,
        color: fg,
        fontFamily: MONACO_FONT_FAMILY,
        whiteSpace: 'pre',
        overflow: 'hidden',
        minHeight: 96,
      }}
    >
      {spans?.map((s, i) => {
        const textDecoration =
          [s.underline && 'underline', s.strikethrough && 'line-through']
            .filter(Boolean)
            .join(' ') || undefined
        const style: CSSProperties = {}
        if (s.color) style.color = s.color
        if (s.italic) style.fontStyle = 'italic'
        if (s.bold) style.fontWeight = 'bold'
        if (textDecoration) style.textDecoration = textDecoration
        return (
          <span key={i} style={style}>
            {s.text}
          </span>
        )
      })}
    </pre>
  )
}
