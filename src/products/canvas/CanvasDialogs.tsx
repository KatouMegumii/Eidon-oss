import { Button } from '../../components/controls/Button'
import { Modal } from '../../components/modals/Modal'
import { nodeLabel } from '../../lib/pageEditor/nodes'
import type { PageNode } from '../../lib/pageLayoutApi'
import { Input } from '../../components/controls/Input'

/**
 * 工作台的四个二次确认弹窗（2026-10-22，判据 7：渲染进子组件）。
 *
 * 都是**同一套壳**（`.modal`）、同样的两枚按钮（次要在左、主行动在右）：
 * 确认重命名 / 删除页面 / 移除组件 / 组件改名（这个中间揉一个输入框）。
 *
 * 之所以单独一个文件：它们只在"某个确认态为真"时出现，跟画布主体的渲染无关，
 * 混在页面里会把三栏布局的 JSX 冲散。
 */
export function CanvasDialogs({
  page,
  node,
  selectionCount,
  confirmingRename,
  setConfirmingRename,
  setRenaming,
  handleRenameConfirm,
  confirmingRemove,
  setConfirmingRemove,
  removeSelection,
  conflict,
  dismissConflict,
  reloadFromDisk,
  overwriteFromMemory,
  renamingNode,
  setRenamingNode,
  renameDraft,
  setRenameDraft,
  confirmRename,
}: {
  page: { id: string; name: string } | null
  node: PageNode | null
  selectionCount: number
  confirmingRename: string | null
  setConfirmingRename: (v: string | null) => void
  setRenaming: (v: boolean) => void
  handleRenameConfirm: () => void
  confirmingRemove: boolean
  setConfirmingRemove: (v: boolean) => void
  removeSelection: () => void
  /** 非空 = 页面文件在外部被改过；保存已被后端拦下（`CONFLICT`）。 */
  conflict: string | null
  dismissConflict: () => void
  reloadFromDisk: () => Promise<void>
  overwriteFromMemory: () => Promise<void>
  renamingNode: string | null
  setRenamingNode: (v: string | null) => void
  renameDraft: string
  setRenameDraft: (v: string) => void
  confirmRename: () => void
}) {
  return (
    <>
      {confirmingRename && page && (
        <Modal title="确认重命名" onClose={() => setConfirmingRename(null)}>
          <p className="modal-form__hint">
            将「{page.name}」重命名为「{confirmingRename}」？
          </p>
          <div className="modal-form__actions">
            <Button
              variant="secondary"
              onClick={() => {
                setConfirmingRename(null)
                setRenaming(false)
              }}
            >
              取消
            </Button>
            <Button variant="primary" onClick={handleRenameConfirm}>
              重命名
            </Button>
          </div>
        </Modal>
      )}

      {/* 移除组件的二次确认 —— 与改名 / 删页面同一套（`.modal`） */}
      {confirmingRemove && node && (
        <Modal title="移除组件" onClose={() => setConfirmingRemove(false)}>
          <p className="modal-form__hint">
            {selectionCount > 1
              ? `将选中的 ${selectionCount} 个组件移除？`
              : `将「${nodeLabel(node)}」移除？`}
          </p>
          <div className="modal-form__actions">
            <Button variant="secondary" onClick={() => setConfirmingRemove(false)}>
              取消
            </Button>
            <Button variant="danger" onClick={removeSelection}>
              移除
            </Button>
          </div>
        </Modal>
      )}

      {/* 文件冲突（P2）：磁盘上那份和我们保存的修订号对不上 */}
      {conflict && (
        <Modal title="页面文件已在外部修改" onClose={dismissConflict}>
          <p className="modal-form__hint">{conflict}</p>
          <p className="modal-form__hint">
            用磁盘上的版本重新加载（会丢掉当前画布的未保存改动），或者用当前画布覆盖它。
          </p>
          <div className="modal-form__actions">
            <Button variant="secondary" onClick={dismissConflict}>
              取消
            </Button>
            <Button variant="secondary" onClick={() => void overwriteFromMemory()}>
              用我的覆盖
            </Button>
            <Button variant="primary" onClick={() => void reloadFromDisk()}>
              重新加载
            </Button>
          </div>
        </Modal>
      )}

      {/* 组件改名：跟上面那个确认弹窗同一套壳，中间揉一个输入框 */}
      {renamingNode && (
        <Modal title="重命名" onClose={() => setRenamingNode(null)}>
          <Input
            aria-label="组件名字"
            autoFocus
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') confirmRename()
              if (e.key === 'Escape') setRenamingNode(null)
            }}
          />
          <div className="modal-form__actions">
            <Button variant="secondary" onClick={() => setRenamingNode(null)}>
              取消
            </Button>
            <Button variant="primary" onClick={confirmRename}>
              确认
            </Button>
          </div>
        </Modal>
      )}
    </>
  )
}
