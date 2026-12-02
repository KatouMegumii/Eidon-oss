import { Suspense, useEffect, useState } from 'react'
import { Check, Copy, X } from 'lucide-react'
import { LazySqlMonacoEditor as SqlMonacoEditor } from '../import/index'
import { IconButton } from '../../components/controls/IconButton'
import { DialogLayer } from '../../components/modals/DialogLayer'
/**
 * 「查看 SQL」弹窗：把**配置生成的那段 SQL** 摊开给人看。
 *
 * 为什么要一个弹窗而不是跳到「自定义 SQL」那个页签：那个页签里放的是**用户自己写的那份 SQL**，
 * 两条路是并行的（互不写入）。点"查看 SQL"想看的显然是"我这套可视化关联会变成什么 SQL"，
 * 跳到另一个模式去会让人以为"这就是我要写的东西"——语义完全不同。
 *
 * 只读、可选中可复制、带行号（就是 Monaco 本体，所以观感与编辑器完全一致），
 * 但不给编辑：这里展示的是**生成结果**，不是输入框。
 *
 * 字段清单里那一句（点行里的 SQL 打开的那个）用的是**同一个组件、同一个尺寸**——
 * 用户看过"跟着内容走"的那版，说不好看："字段 sql 语句预览那个窗口，完全跟配置生成的 SQL
 * 这个样式一毛一样吧"。唯一不同的是那一格里放的是一段**表达式**，所以关掉语句级诊断
 * （按整条语句解析会把裸表达式整段标红），编辑器外观照旧。
 */
export function GeneratedSqlDialog({
  sql,
  title = '配置生成的 SQL',
  expression = false,
  onClose,
}: {
  sql: string
  /** 头部那行字。默认就是「配置生成的 SQL」；字段清单那一档传字段名。 */
  title?: string
  /** 这一格里是**一段表达式**（不是整条语句）：关掉语句级诊断（外观与整段 SQL 那档完全一致）。 */
  expression?: boolean
  onClose: () => void
}) {
  const [copied, setCopied] = useState(false)

  // 复制成功的提醒：2 秒后自己收回去（不然那个对号会一直挂着，像"复制按钮坏了"）
  useEffect(() => {
    if (!copied) return
    const id = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(id)
  }, [copied])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(sql)
      setCopied(true)
    } catch {
      // 复制失败就**不装成功**：按钮不变成对号，用户自己会再点一次或手动选
      setCopied(false)
    }
  }

  return (
    <DialogLayer
      overlayClassName="dlg-overlay"
      className="sqlpeek"
      onClose={onClose}
      ariaLabel={title}
    >
      <div className="sqlpeek__head">
        <span className="sqlpeek__title">{title}</span>
        <IconButton
          label={copied ? '已复制' : '复制 SQL'}
          title={copied ? '已复制' : '复制'}
          onClick={() => void copy()}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </IconButton>
        {/* 关闭用"危险"那一档图标按钮：hover 红底红字（与"移除来源"的 ✕ 同一种语义） */}
        <IconButton variant="danger" label="关闭" title="关闭" onClick={onClose}>
          <X size={13} />
        </IconButton>
      </div>
      <div className="sqlpeek__body">
        <Suspense fallback={<p className="preview-empty">正在加载…</p>}>
          <SqlMonacoEditor
            value={sql}
            onChange={() => {}}
            readOnly
            diagnostics={!expression}
            tabId={expression ? 'field-sql-snippet' : 'composite-generated-sql'}
          />
        </Suspense>
      </div>
    </DialogLayer>
  )
}
