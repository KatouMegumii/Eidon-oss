import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 「预览与字段」这一步**只有一份实现**。
 *
 * 为什么用源码断言而不是渲染断言：这一步在每个导入来源（文件/粘贴/复合数据集，以及插件的导入向导）
 * 里长得一模一样，历史上是**五份复制粘贴的 JSX**——每加一个来源就再抄一遍，
 * 于是"和另外四个一致"全靠人自觉（复合数据集那版就漂过一次，用户当场发现）。
 * 现在结构只有一份：`ImportPreviewStep`。
 *
 * 这条测试钉的就是"别再抄一份"：五个来源都必须 import 它，
 * 且不许再出现自己那套 `.wizard__split` 结构（那是复制粘贴的指纹）。
 */
/** 插件的导入向导（`connectors-internal/web/import/*Import.tsx`）：目录不在（公开版）就只验内核那几份。 */
const PLUGIN_DIR = 'connectors-internal/web/import'
const PLUGIN_WIZARDS = existsSync(resolve(process.cwd(), PLUGIN_DIR))
  ? readdirSync(resolve(process.cwd(), PLUGIN_DIR))
      .filter((f) => /Import\.tsx$/.test(f))
      .map((f) => `${PLUGIN_DIR}/${f}`)
  : []

const SOURCES = [
  'src/features/import/CreateDatasetWizard.tsx',
  ...PLUGIN_WIZARDS,
  'src/features/modeling/CompositeDatasetWizard.tsx',
]

function read(path: string): string {
  return readFileSync(resolve(process.cwd(), path), 'utf8')
}

describe('「预览与字段」步 · 只有一份实现', () => {
  it('四个使用方都复用 ImportPreviewStep（含复合数据集）', () => {
    for (const path of SOURCES) {
      const src = read(path)
      expect(src, `${path} 应该用共用的预览步`).toContain('ImportPreviewStep')
      expect(src, `${path} 不该自己搭 .wizard__split`).not.toContain('className="wizard__split"')
    }
  })

  it('共用组件自己就是"左字段右预览"那一套结构', () => {
    const shared = read('src/features/import/ImportWizardSteps.tsx')
    expect(shared).toContain('file-import-dialog__meta')
    expect(shared).toContain('wizard__split')
    expect(shared).toContain('SchemaFieldList')
    expect(shared).toContain('FieldFormatPreviewTable')
    expect(shared).toContain('<div className="wizard__box-title">字段</div>')
  })

  it('字段区也只有一份：没人再传"改名/改类型"那两个 props（那会切到另一套可编辑表格）', () => {
    for (const path of SOURCES) {
      const src = read(path)
      expect(src, `${path} 不该再给预览步传 onRename`).not.toMatch(
        /ImportPreviewStep[\s\S]{0,400}onRename/,
      )
      expect(src, `${path} 不该再给预览步传 onDtypeChange`).not.toMatch(
        /ImportPreviewStep[\s\S]{0,400}onDtypeChange/,
      )
    }
  })

  it('最后一页的核对卡也只有一份（ImportConfirmDialog）：四个使用方都得挂上它', () => {
    for (const path of SOURCES) {
      const src = read(path)
      expect(src, `${path} 应该用共用的核对卡`).toContain('ImportConfirmDialog')
      /**
       * 点「导入」是"先摊出来核对"，不是直接提交。
       *
       * ⚠️ 这条负断言**只认这一种写法**：`onClick={() => void handleImport()}` 这种形状。
       * 把处理函数改个名、或写成别的形状，它就不再拦得住（假阴性）。
       * 之所以留成源码层：jsdom 里点一下"导入"再断言"核对卡出现了"需要把整个导入流程 mock 掉，
       * 成本远大于收益；而"绕过核对卡"这种事一旦发生，用户点一下就看得见。
       * 2026-09-22 逐条审过这个文件：其余断言都是"必须 import 共用组件"这类结构性约束，
       * 是防止"五个来源各抄一份"的唯一保险（历史上真漂过一次），所以整个文件保留。
       */
      expect(src, `${path} 的「导入」按钮不该绕过核对卡直接提交`).not.toMatch(
        /onClick=\{\(\) => void (handleImport|handleConfirm|confirmCreate)\(\)\}/,
      )
      expect(src, `${path} 应该用 confirmOpen 开关这张卡`).toContain('setConfirmOpen(true)')
      // 卡上的「确认」才是真的提交
      expect(src, `${path} 的核对卡要把确认接到真正的提交上`).toMatch(
        /onConfirm=\{\(\) => void \w+\(\)\}/,
      )
    }
  })

  it('后台任务一起来就自己关掉导入页（用户："点击确认后，自动关闭导入页面"）', () => {
    // 文件/粘贴与插件的导入向导：任务入队紧接着关窗
    for (const path of ['src/features/import/CreateDatasetWizard.tsx', ...PLUGIN_WIZARDS]) {
      expect(read(path), `${path} 提交完应该自己关掉`).toMatch(
        /onImportStarted\(job\)[\s\S]{0,400}onClose\(\)/,
      )
    }
    // 复合数据集：建完交给宿主（宿主 onCreated 里关窗 + 跳转），自己不重复关
    const composite = read('src/features/modeling/CompositeDatasetWizard.tsx')
    expect(composite).toMatch(/onCreated\(created\.dataset\.id\)/)
  })

  it('确认页的摘要行也只有一份（ImportSummaryRow）', () => {
    const shared = read('src/features/import/ImportWizardSteps.tsx')
    expect(shared).toContain('export function ImportSummaryRow')
    for (const path of SOURCES) {
      const src = read(path)
      if (path.endsWith('CompositeDatasetWizard.tsx')) {
        // 复合数据集的确认页 2026-10-22 拆成了 `CompositeSummaryStep`（大文件拆分）：
        // 摘要行仍然只有一份，只是从"向导直接用"变成"摘要步组件用"。
        expect(src, `${path} 应该渲染共用的摘要步`).toContain('<CompositeSummaryStep')
        const step = read('src/features/modeling/CompositeSummaryStep.tsx')
        expect(step, 'CompositeSummaryStep 应该用共用的摘要行').toContain('ImportSummaryRow')
        continue
      }
      expect(src, `${path} 应该用共用的摘要行`).toContain('ImportSummaryRow')
    }
  })
})
