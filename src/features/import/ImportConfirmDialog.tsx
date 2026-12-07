import { Upload } from 'lucide-react'
import type { ReactNode } from 'react'
import { ImportSummaryRow } from './ImportWizardSteps'
import { Button } from '../../components/controls/Button'
import { Modal } from '../../components/modals/Modal'

/**
 * 五个导入来源共用的一张「按下导入之后再确认一次」的核对卡。
 *
 * 为什么要有它：向导最后一页本身就是一张表单（填名字 + 一堆摘要），用户在那一页点下"导入"时
 * 视线多半停在输入框上；而导入是个**后台任务**，提交完就把窗口关了。所以最后一刻再把三件
 * 最关键的事摊出来核对一遍：**数据集名称 / 来源 / 规模**——错了就是一份叫错名字、来源不对、
 * 规模不对的数据落库（而且版本不可变，只能重导）。
 *
 * 内容用左边那一栏（`.wizard__summary` + `ImportSummaryRow`）——与最后一页同一套行结构，
 * 不另发明版式；取消回最后一页，确认才真的提交。
 */
export function ImportConfirmDialog({
  name,
  sources,
  scale,
  targetName = null,
  busy = false,
  error = null,
  onCancel,
  onConfirm,
}: {
  /** 要建的数据集名（空着也照实显示，别在这里补默认值）。 */
  name: string
  /** 来源：一行一条（文件路径 / 粘贴 / 查询 / 报表 / 若干数据集）。 */
  sources: string[]
  /** 规模：`37 行 · 16 列`（或"还在算"这类实话）。 */
  scale: ReactNode
  /** 重新导入：这批数据要进哪个已有数据集（会新增一个版本，不改原版本）。 */
  targetName?: string | null
  busy?: boolean
  error?: string | null
  onCancel: () => void
  onConfirm: () => void
}) {
  const title = targetName ? '确认重新导入' : '确认导入'
  return (
    <Modal
      title={title}
      className="modal--import-confirm"
      ariaLabel={title}
      icon={<Upload size={14} aria-hidden="true" />}
      onClose={onCancel}
      closeOnEsc={!busy}
      closeDisabled={busy}
    >
      {/* 三件事装进一个浅底的「事实块」：三行字浮在白底上会跟下面那句说明混成一片，
          装进一个方块才一眼看清"我在核对什么"。 */}
      <div className="import-confirm__facts">
        <div className="wizard__summary">
          <ImportSummaryRow label="数据集名称">
            <span className="wizard__summary-value">{name.trim() || '（还没填名字）'}</span>
          </ImportSummaryRow>
          {targetName && (
            <ImportSummaryRow label="目标数据集">
              <span className="wizard__summary-value">{targetName}</span>
            </ImportSummaryRow>
          )}
          <ImportSummaryRow label="来源">
            <ul className="wizard__summary-list">
              {sources.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </ImportSummaryRow>
          <ImportSummaryRow label="规模">
            <span className="wizard__summary-value">{scale}</span>
          </ImportSummaryRow>
        </div>
      </div>
      {error && <p className="modal-form__error">{error}</p>}
      <p className="modal-form__hint">
        {targetName
          ? '将为这个数据集新增一个版本；原有版本不受影响，进度在任务中心。'
          : '导入会作为后台任务跑，进度在任务中心；提交后这个窗口会自己关掉。'}
      </p>
      {/* 按钮留在正文里（不是塞在卡片外沿）：这样它跟标题栏那个 ✕、跟上面的文字同一条
          内边距，不会挤在圆角上。 */}
      <div className="modal-form__actions">
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
          取消
        </Button>
        <Button type="button" variant="primary" disabled={busy} onClick={onConfirm}>
          {busy ? '提交中…' : '确认'}
        </Button>
      </div>
    </Modal>
  )
}
