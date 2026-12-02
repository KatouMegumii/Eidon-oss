/**
 * 顶栏的「导出项目」（2026-11-17，Step 08）。
 *
 * 导出成一个 `.eidon-project` zip；默认**带上引用的数据集**（换机 / 分享才是自包含的），
 * 也可以取消勾选只导项目骨架。文件选择走系统保存对话框，导出过程没有假进度，
 * 成功之后只说"多大了、几个数据集"。
 */
import { useState } from 'react'
import { save } from '@tauri-apps/plugin-dialog'
import { Download } from 'lucide-react'
import { Button } from '../../components/controls/Button'
import { Switch } from '../../components/controls/Switch'
import { Modal } from '../../components/modals/Modal'
import { useToast } from '../../components/notifications/useToast'
import { invokeErrorDetail } from '../../lib/invoke'
import { projectTransferApi } from '../../lib/projectTransferApi'
import type { Project } from '../../lib/projectApi'

function mb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function ProjectExportAction({ project }: { project: Project | undefined }) {
  const { notify } = useToast()
  const [open, setOpen] = useState(false)
  const [includeData, setIncludeData] = useState(true)
  const [busy, setBusy] = useState(false)

  if (!project) return null

  const run = async () => {
    const path = await save({
      defaultPath: `${project.name}.eidon-project`,
      filters: [{ name: 'Eidon 项目', extensions: ['eidon-project'] }],
    })
    if (typeof path !== 'string' || !path) return
    setBusy(true)
    try {
      const result = await projectTransferApi.exportProject(project.id, path, includeData)
      notify(
        'success',
        '项目已导出',
        `${mb(result.bytes)}${result.datasets > 0 ? ` · ${result.datasets} 个数据集` : ''}`,
      )
      setOpen(false)
    } catch (err) {
      notify('error', '导出项目失败', invokeErrorDetail(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        className="topbar-icon-btn"
        data-tooltip="导出项目"
        aria-label="导出项目"
        onClick={() => setOpen(true)}
      >
        <Download size={16} />
      </button>

      {open && (
        <Modal title="导出项目" onClose={() => (busy ? undefined : setOpen(false))}>
          <div className="modal-form">
            <p className="modal-form__hint">
              导出一个 <code>.eidon-project</code> 文件，换一台机器可以在「设置 → 工作区」里导入。
            </p>
            <div className="modal-form__field modal-form__switch-row">
              <div className="modal-form__labels">
                <span className="modal-form__label">包含数据集</span>
                <span className="modal-form__hint">
                  连 parquet 一起打包；数据集大时导出会慢，文件也会很大。
                </span>
              </div>
              <Switch checked={includeData} onChange={setIncludeData} label="包含数据集" />
            </div>
            <div className="modal-form__actions">
              <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>
                取消
              </Button>
              <Button variant="primary" onClick={() => void run()} disabled={busy}>
                {busy ? '导出中…' : '选择位置并导出'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
