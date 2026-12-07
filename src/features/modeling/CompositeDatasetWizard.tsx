import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Braces,
  CodeXml,
  FunnelPlus,
  LayersMinus,
  Loader2,
  Play,
  SquareFunction,
} from 'lucide-react'
import { GeneratedSqlDialog } from './GeneratedSqlDialog'
import { FragmentListDialog, type FragmentListKind } from './FragmentListDialog'
import { CompositeOutputFieldsPanel, type OutputFieldRow } from './CompositeOutputFieldsPanel'
import { groupModelSources } from '../../lib/sourceGroups'
import { CompositeSourceAdder } from './CompositeSourcePicker'
import { CompositeJoinPanel, type CardField } from './CompositeJoinPanel'
import type { NodePos, ViewState } from './JoinCanvas'
import { TableRelationDialog, type RelationTable } from './TableRelationDialog'
import { ImportPreviewStep } from '../import/index'
import { CompositeSummaryStep } from './CompositeSummaryStep'
import { ImportConfirmDialog } from '../import/index'
import { ConfirmDialog } from '../../components/modals/ConfirmDialog'
import { FieldFormatDialog } from '../import/index'
import { firstNonNullValue } from '../../lib/fieldSample'
import { Select } from '../../components/controls/Select'
import {
  LazySqlMonacoEditor as SqlMonacoEditor,
  preloadSqlMonaco,
  type SqlMonacoEditorHandle,
} from '../import/index'
import { useWorkspaceModelSources } from '../../hooks/useWorkspaceModelSources'
import { resolveAliases } from '../../lib/modelAliases'
import {
  buildSql,
  joinPlan,
  tableAlias,
  type FieldRule,
  type FieldRules,
  type Fragment,
  type JoinMap,
  type JoinSpec,
} from '../../lib/joinBuilder'
import { fragmentCount } from '../../lib/fragmentSources'
import {
  indexSourceNames,
  outerSelectIsStar,
  resolveSqlDeclaration,
  type SqlSourceRef,
} from '../../lib/sqlSources'
import { orderedSources } from '../../lib/sourceGroups'
import { useSourceColumns } from '../../hooks/useSourceColumns'
import {
  modelApi,
  type FieldDisplayConfig,
  type ModelOutputField,
  type OutputOrigin,
} from '../../lib/modelApi'
import { sqlApi } from '../../lib/sqlApi'
import type { AnalysisRun } from '../../lib/queryPlan'
import type { SchemaField } from '../../lib/fileIngestApi'
import { displayConfigOf } from '../../lib/fieldFormat'
import { Splitter } from '../../components/controls/Splitter'
import { customFieldsOf, outputFieldRows } from '../../lib/compositeOutput'
import { DataPreviewTable } from '../import/index'
import { Button } from '../../components/controls/Button'
import { Tabs } from '../../components/controls/Tabs'

/**
 * Monaco **按需加载**：它是 6MB 级的 chunk，而"新建复合数据集"默认是可视化关联模式，
 * 根本用不到编辑器。静态 import 会让整个弹窗等它下载/解析完才出现——用户实测到的现象是
 * "先出现一个灰色的长缝，卡一会才进配置"。
 */
/** 编辑器还没到位时的占位（不是空白：让人知道在等什么）。 */
function EditorFallback() {
  return <p className="empty-hint">正在加载编辑器…</p>
}

/** 预览行数：只是"看一眼形状对不对"，不是把数据拉过来。 */
const DEFAULT_PREVIEW_LIMIT = 200

/** 预览行数（原型里那个下拉：走我们的 Select，不用浏览器默认控件）。 */
/** 输出区高度的兜底边界与键盘步长（量得到容器高度时按容器算，见下面的 clamp）。 */
const OUTPUT_MIN_H = 120
const OUTPUT_MAX_H = 600
const OUTPUT_STEP_H = 24
/**
 * 数据预览占"配置区可用高度"的默认比例（170 / 455 ≈ 0.37，1280×820 那个窗口下的观感）。
 * 原来是 0.44（200px 高）：把模式切换与动作收进页头、顶行去掉之后，这个比例下预览显得偏高，
 * 用户要求"适当减少 15%" → 0.44 × 0.85 ≈ 0.374。
 *
 * 为什么是比例而不是固定 200px：窗口一放大，固定值就让预览区变成贴着底部的一条细带，
 * 上面那块工作区吃掉全部新增空间——用户实测反馈"视觉观感太奇怪"。改成按比例之后，
 * 窗口多大预览就多大（拖动改过的值也按同一比例缩放）。
 */
const OUTPUT_DEFAULT_RATIO = 0.374
/** 配置区（上半）最小高度：拖到极端也不能把工作区压没了。 */
const WORKSPACE_MIN_H = 200
/** 补全索引最多索引多少个版本（字段是逐个版本拉的，工作区数据集特别多时兜个上限）。 */
const INDEX_VERSION_MAX = 200

/** 拖动条自己占的宽度（1px）：夹取上限里要把它扣掉，否则面板会把中间那列挤到负数。 */
const SPLITBAR_W = 1
const COL_STEP_W = 24
/** 输出字段列（右侧）的默认 / 最小宽度，中间至少留多少。 */
const FIELDS_DEFAULT_W = 320
const FIELDS_MIN_W = 240
const MID_MIN_W = 360

const PREVIEW_LIMIT_OPTIONS = [10, 50, 100, 200].map((n) => ({
  value: String(n),
  label: `前 ${n} 行`,
}))

/** 输出字段名的长度上限（与后端 `MAX_OUTPUT_NAME_LEN` 一致）。 */
const MAX_OUTPUT_NAME_LEN = 64

/**
 * 产物列名能不能用（与后端 `is_safe_output_name` 同一套规矩：不能为空、不含引号与控制字符、
 * 长度受限）。
 *
 * 为什么要在这里也判一遍：名字现在**直接写进那段 SQL**（`AS "名字"`），跑之前就得拦住；
 * 后端那一条留着是给"旧定义 / 别的入口"兜底。
 */
function isSafeOutputName(name: string): boolean {
  const text = name.trim()
  if (text === '' || text.length > MAX_OUTPUT_NAME_LEN) return false
  return [...text].every((ch) => ch.charCodeAt(0) >= 32 && ch !== '"')
}

/** 样例值截断长度：一行里看清"是什么形状"就够，不铺开整段文本。 */
const SAMPLE_MAX = 40

/** 与文件 / 粘贴 / 插件来源完全一致的三个步骤。 */
const STEP_LABELS = ['配置', '预览与字段', '确认'] as const

/**
 * SQL 编辑器里最初的内容：**空的**（用户点名不要默认代码）。
 *
 * 为什么不给模板：手写 SQL 是用户自己的东西，编辑器里先摆一段"不是你写的"SQL 只会让人
 * 分不清哪些是自己的、还得先删掉再写。要写什么由补全（表名 + 列名）和下面那句提示交代。
 */
const SQL_STARTER = ''

/**
 * 复合数据集向导：**数据从别的数据集算出来**，产物是一份新的数据集。
 *
 * 走的是和文件 / 粘贴 / 插件来源**同一条三段式管线**：配置 → 预览与字段 → 确认。
 * 为什么必须拉齐：用户在任何一个来源下都该先看清"会进来什么"再落库；复合最容易出错的地方
 * （关联列写错、别名对不上）恰好只能在预览里看见——"一步创建"等于让他闭着眼睛建数据。
 *
 * 与其它来源的唯一区别是**产物形态**：它们导入的是文件/接口数据，复合建的是
 * `derived` 数据集（能被项目引用、被分析、上页面，版本由定义重跑产出）。
 */
export function CompositeDatasetWizard({
  projectId,
  onClose,
  onCreated,
}: {
  /** 从项目里发起时带上：建完自动引用到该项目。 */
  projectId?: string | null
  onClose: () => void
  onCreated: (datasetId: string) => void
}) {
  /** 两条入口的键（草稿按它分开存：来源/关联/片段是可视化自己的，SQL 文本是另一份）。 */
  type ModeKey = 'visual' | 'sql'

  const [step, setStep] = useState(1)
  const [name, setName] = useState('')
  const [sql, setSql] = useState(SQL_STARTER)
  const [selected, setSelected] = useState<string[]>([])
  /** 主表（关联的基准表）：显式的，不是"排第一的那个"。 */
  const [primaryId, setPrimaryId] = useState<string | null>(null)
  /**
   * 去重：给生成的这段 SELECT 加一个 `DISTINCT`（画布右上角那枚开关）。
   * 只管"完全相同的行只留一行"，不做"按某些列去重"那种花样。
   */
  const [distinct, setDistinct] = useState(false)
  /** 用户改过的别名（按版本 id 存：调换顺序不会丢名字）。 */
  const [aliasOverrides, setAliasOverrides] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 建好了但第一次运行没起来：如实说，并给一条"去这份数据集"的路。 */
  const [runWarning, setRunWarning] = useState<string | null>(null)
  /**
   * 预览结果**按模式各存一份**：可视化那份来自"关联配置生成的 SQL"，SQL 那份来自用户写的文本。
   * 共用一份的话，切回可视化时会出现"画布说还差一个数据源，下面的预览却在显示 SQL 的结果"——
   * 两个定义的产物混在一屏里（用户实测反馈）。
   */
  const [previews, setPreviews] = useState<Record<ModeKey, AnalysisRun | null>>({
    visual: null,
    sql: null,
  })
  const [previewing, setPreviewing] = useState(false)
  const [previewLimit, setPreviewLimit] = useState(DEFAULT_PREVIEW_LIMIT)
  /**
   * 输出区高度：可拖上下调整（与查询导入同一种交互：可见 1px 线、交互区加大）。
   * 配置区与预览区谁更需要空间随任务而变，所以让用户自己拉。
   */
  const [outputHeight, setOutputHeight] = useState(200)
  /** 拖拽时高亮那条分隔线（平时几乎看不见，拖的时候才给点提示）。 */
  const [dragging, setDragging] = useState<'row' | 'col' | 'colFields' | null>(null)
  /** 左中一块的高度（= 上半工作区 + 分隔条 + 数据预览），上下夹取按它算。 */
  const stackRef = useRef<HTMLDivElement>(null)
  const topRef = useRef<HTMLDivElement>(null)
  const splitRef = useRef<HTMLDivElement>(null)
  const [workSize, setWorkSize] = useState({ h: 0, w: 0 })
  const [previewErrors, setPreviewErrors] = useState<Record<ModeKey, string | null>>({
    visual: null,
    sql: null,
  })
  /**
   * 「选字段」的状态：**每份来源里每一列的**"进不进产物 / 叫什么"。
   *
   * 键是（版本 id → 列名），不是（内层列名）：两张表有同名列时它们各管各的，也不会
   * 跨"删掉来源 → 重新加回来"活下来（用户："删了再加，应该是回复默认"）。
   * 它**只属于可视化那一支**——那张卡片字段列表就是它；手写 SQL 那一支的列由 SQL 正文决定。
   */
  const [fieldStates, setFieldStates] = useState<Record<string, Record<string, FieldRule>>>({})
  /** 输出列的来源（`别名.列`）；扫不出来的列不在这里，界面显示「—」。 */
  const [origins, setOrigins] = useState<Record<string, OutputOrigin['origin']>>({})
  /**
   * 用户在这一列上配过的**显示格式**（按内层列名，按模式各存一份，与输出投影同一套规矩）。
   * 没配过就不在这里 —— 那时交给"继承来源列 / dtype 默认"。
   */
  const [outputDisplays, setOutputDisplays] = useState<
    Record<ModeKey, Record<string, FieldDisplayConfig>>
  >({ visual: {}, sql: {} })
  /** 从来源列**继承**来的显示格式（问后端要：看的是来源版本已落库的 fields）。 */
  const [inheritedDisplays, setInheritedDisplays] = useState<
    Record<ModeKey, Record<string, FieldDisplayConfig>>
  >({ visual: {}, sql: {} })
  /** 正在配格式的那一列（第二步字段行点开 FormatEditor）。 */
  const [formatOrdinal, setFormatOrdinal] = useState<number | null>(null)
  /** 「查看 SQL」弹窗：展示**配置生成**的那段 SQL（只读，不是编辑器里那份）。 */
  const [showGeneratedSql, setShowGeneratedSql] = useState(false)
  /** 最后一页点「导入」之后的核对卡（名称 / 来源 / 规模）。 */
  const [confirmOpen, setConfirmOpen] = useState(false)
  /** 「筛选 / 新建字段」两个列表弹窗（可视化那一格页头里的两枚按钮）。 */
  const [listDialog, setListDialog] = useState<FragmentListKind | null>(null)
  /**
   * 待确认的"换主表"（版本 id）。
   *
   * 换主表 = 重连：新的根不挂任何人下面，而原来挂在它下面的那些声明就没主了（条件得重配）。
   * 所以点卡片徽章先问一句（用户："点击 badge 切换主表时，弹一个弹窗：确认切换 x 为主表吗？
   * 将失去所有已配置的关联关系"）。没配过任何关联时没什么可失去的，就直接换、不打扰。
   */
  const [primarySwapTo, setPrimarySwapTo] = useState<string | null>(null)
  /** 只显示哪份数据的字段（由左侧面板"点一行"设置；`null` = 全部）。 */
  const [activeSourceId, setActiveSourceId] = useState<string | null>(null)
  const [fieldsWidth, setFieldsWidth] = useState(FIELDS_DEFAULT_W)
  /**
   * 两条入口（§4A G2）：可视化关联（低代码）与自定义 SQL。SQL 是规范实体，
   * 可视化配置是它的**生成器**——单向，见下面的同步状态。
   */
  const [mode, setMode] = useState<'visual' | 'sql'>('visual')

  /**
   * 当前模式的那一份预览 / 错误 / 显示格式，以及它们的写入助手。
   * 所有读写都走这几个东西，避免有人不小心又去动"另一条路"的那份。
   */
  const userDisplays = outputDisplays[mode]
  const inheritedForMode = inheritedDisplays[mode]
  const preview = previews[mode]
  const previewError = previewErrors[mode]
  const setPreview = useCallback(
    (next: AnalysisRun | null) => setPreviews((prev) => ({ ...prev, [mode]: next })),
    [mode],
  )
  const setPreviewError = useCallback(
    (next: string | null) => setPreviewErrors((prev) => ({ ...prev, [mode]: next })),
    [mode],
  )
  /**
   * 改一份来源里某一列的产物状态（进不进 / 叫什么）。
   *
   * **两件事各改各的**：`{...rules[column]}` 先把这一列现有的状态铺上再打补丁——不然"勾掉一列"
   * 只带 `visible`，会把这一列**改过的名字一起抹掉**（用户实测："勾上再取消，字段重命名会取消，
   * 这个不符合预期"）。勾选与改名是同一个来源同一列上的两个独立事实，谁也不该顺手清掉另一个。
   */
  const patchField = useCallback((versionId: string, column: string, patch: Partial<FieldRule>) => {
    setFieldStates((prev) => {
      const rules = prev[versionId] ?? {}
      const before = rules[column]
      return {
        ...prev,
        [versionId]: {
          ...rules,
          [column]: { ...before, visible: before?.visible ?? true, ...patch },
        },
      }
    })
  }, [])
  /**
   * 用户**自己配的**关联：键 = **子表**的版本 id，值是"它挂到哪张表、怎么挂"。
   *
   * **不再自动连**（用户："应该不是自动连，而是点击卡片，对某个数据表编辑他的关联关系"）：
   * 选中的来源默认都没接上，点卡片开弹窗配（弹窗里会给一份按同名列的默认条件，点一下就好）。
   * 键用**版本 id** 而不是别名：中间删一个来源、换主表打乱了顺序时，用户配过的关联不会串到
   * 别人身上；别名只是展示层的东西。
   */
  const [joinEdits, setJoinEdits] = useState<Record<string, JoinSpec>>({})
  /** 正在配置关联的那张表（画布上的卡片点一下打开，别名）。 */
  const [relationFor, setRelationFor] = useState<string | null>(null)
  /** 预设片段（筛选 / 类型转换 / 派生列 / 去重），与关联一起决定生成的 SQL。 */
  const [fragments, setFragments] = useState<Fragment[]>([])
  /**
   * SQL 草稿：**只属于用户**。可视化那条路一个字都不往里写，所以也不需要"是否被改过"这种标记。
   */
  const editorRef = useRef<SqlMonacoEditorHandle>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const createdRef = useRef<string | null>(null)

  const { sources, loading, error: sourcesError } = useWorkspaceModelSources({ enabled: true })

  // 名称在确认页填：进那一页就把光标放进去，省一次点击
  useEffect(() => {
    if (step !== 3) return
    window.setTimeout(() => nameRef.current?.focus(), 0)
  }, [step])

  /**
   * 量工作区尺寸（上下分隔条与左侧宽度的边界都按它算）。
   *
   * jsdom 没有 `ResizeObserver`：那时保持 0，边界退回固定值——所以测试里不会因为
   * "量不到尺寸"而失去夹取逻辑，只是按兜底值夹。
   */
  useEffect(() => {
    const stack = stackRef.current
    const split = splitRef.current
    if (!stack || !split || typeof ResizeObserver === 'undefined') return
    const measure = () => setWorkSize({ h: stack.clientHeight, w: split.clientWidth })
    const ro = new ResizeObserver(measure)
    ro.observe(stack)
    ro.observe(split)
    measure()
    return () => ro.disconnect()
  }, [step])

  // `ordered` 与别名都固定引用：它们变一次，下面的 effect（起手式、预览）就重跑一次——
  // 不固定的话，预览会随着每次渲染反复触发（实测：一次进预览步跑了 3 次）。
  // **按 `selected` 的顺序**（= 用户点选的顺序 = 定义里存的顺序）：它决定 SQL 里的表别名 a/b/c，
  // 也决定"谁是主表"。以前按工作区的顺序排，用户点选的先后等于白点（也换不了主表）。
  const ordered = useMemo(() => orderedSources(sources ?? [], selected), [sources, selected])
  /** SQL 里的表名：默认取数据集名（同名加 _2），用户改过的优先。 */
  const { effective: aliases } = useMemo(
    () => resolveAliases(ordered, aliasOverrides),
    [ordered, aliasOverrides],
  )

  /**
   * 表名（来源别名）改了 → 关联条件里的 `表名.列` **跟着改**。
   *
   * 不跟着改会同时坏两件事（用户实测："左边修改数据集名称后，可视化页面没有同步更新，
   * 而且原来的关联关系也丢掉了，还需我手动再选择一遍"）：
   * - 画布上"哪几个字段是关联键"是拿 `ref.split('.')[0] === 表名` 认出来的，表名一改就
   *   一个都对不上，胶囊退回「设关联」、卡片退回「未设键」——**数据还在，只是认不出来**；
   * - 生成 SQL 时表名换了、条件里还写着旧名字 → 一句跑不通的 SQL。
   *
   * 为什么用 effect 看**生效后的别名**而不是在输入框里就地改写：`resolveAliases` 会去重
   * （重名加 `_2`）、空串回退到数据集名，输入过程中还会经过"清空"这种中间态；拿生效值来比较，
   * 改的才正好是 SQL 里真正用的那个名字。`lastAlias` 记的是上一次生效值，所以连打几个字符
   * 也能一段一段接上。
   */
  const lastAliasRef = useRef<Record<string, string>>({})
  useEffect(() => {
    const renamed: Array<[string, string]> = []
    ordered.forEach((source, i) => {
      const now = aliases[i] ?? ''
      const before = lastAliasRef.current[source.versionId]
      if (before !== undefined && before !== '' && now !== '' && before !== now) {
        renamed.push([before, now])
      }
      lastAliasRef.current[source.versionId] = now
    })
    if (renamed.length === 0) return
    // 条件里引用的是 `别名.列`：改名之后必须一起搬，否则那条关联会指向一个不存在的表名。
    const rewrite = (ref: string) => {
      for (const [before, now] of renamed) {
        if (ref === before) return now
        if (ref.startsWith(`${before}.`)) return `${now}${ref.slice(before.length)}`
      }
      return ref
    }
    setJoinEdits((prev) =>
      Object.fromEntries(
        Object.entries(prev).map(([key, join]) => [
          key,
          {
            ...join,
            conditions: join.conditions.map((c) => ({
              ...c,
              left: rewrite(c.left),
              right: rewrite(c.right),
            })),
          },
        ]),
      ),
    )
  }, [aliases, ordered])

  /**
   * SQL 模式的来源声明：**由正文推出来**（手写 SQL 的人不该先勾一遍来源）。
   * 规则见 `lib/sqlSources.ts`：`FROM/JOIN 名字` → 声明那个版本；`名字_vN` 指定版本；
   * 裸名取该数据集最新的 ready 版本；对不上的名字如实报出来。
   */
  const sqlDeclaration = useMemo(
    () => (mode === 'sql' ? resolveSqlDeclaration(sql, sources ?? [], aliasOverrides) : null),
    [aliasOverrides, mode, sources, sql],
  )

  /** 这一步真正生效的来源：可视化模式 = 手选的（别名按顺序算），SQL 模式 = 正文里引用到的。 */
  const activeRefs: SqlSourceRef[] = useMemo(
    () =>
      mode === 'sql'
        ? (sqlDeclaration?.refs ?? [])
        : ordered.map((source, i) => ({ versionId: source.versionId, alias: aliases[i] ?? '' })),
    [aliases, mode, ordered, sqlDeclaration],
  )
  const activeVersionIds = useMemo(() => activeRefs.map((r) => r.versionId), [activeRefs])
  const activeAliases = useMemo(() => activeRefs.map((r) => r.alias), [activeRefs])

  /**
   * 补全索引的版本清单：**工作区里所有 ready 版本**（不只是选中的那几个）。
   * 手写 SQL 时"能查什么"取决于 SQL，所以补全得先知道全部名字。
   */
  const indexVersionIds = useMemo(
    () =>
      Array.from(
        new Set([
          ...(sources ?? []).slice(0, INDEX_VERSION_MAX).map((s) => s.versionId),
          ...activeVersionIds,
        ]),
      ),
    [activeVersionIds, sources],
  )
  /** 字段名（列名补全用）：索引里的**所有**版本都拉；读不到就不补全，不影响其它功能。 */
  const sourceColumns = useSourceColumns(indexVersionIds)
  /** 版本 id → 可见字段名（补全与卡片字段列表都用它）。 */
  const columnsByVersion = sourceColumns.columns

  /** 别名按**版本 id**取（不是按下标）：可视化那边会按主表重排，下标对不上。 */
  const aliasByVersion = useMemo(
    () => new Map(ordered.map((s, i) => [s.versionId, aliases[i] ?? ''])),
    [aliases, ordered],
  )

  /**
   * 主表：**显式状态**，与行的排序无关。
   *
   * 用户："排序不用动了，不要做成点击主表就跑上面去。" 所以左列的行序就按选中的顺序摆着不动，
   * 主表只是"关联以谁为基准（生成的 SQL 里 FROM 哪张表、画布上谁是左边的基准节点）"。
   * 没设过（或设过的那份已经被移除）就退回第一个来源。
   */
  const primaryVersionId = useMemo(() => {
    if (primaryId && ordered.some((s) => s.versionId === primaryId)) return primaryId
    return ordered[0]?.versionId ?? null
  }, [ordered, primaryId])

  /** 可视化关联的输入：**主表在前**（其余保持行序），带上别名与字段。 */
  const visualSources = useMemo(() => {
    const inVisualOrder = primaryVersionId
      ? [
          ...ordered.filter((s) => s.versionId === primaryVersionId),
          ...ordered.filter((s) => s.versionId !== primaryVersionId),
        ]
      : ordered
    // 卡片上要能就地换版本：把这份数据集的其他 ready 版本一起带上（只有一个版本就不摆下拉）
    const groups = groupModelSources(sources ?? [])
    return inVisualOrder.map((s) => {
      const group = groups.find((g) => g.key === (s.datasetId ?? s.datasetName))
      const list = (group?.versions ?? [s]).map((v) => ({
        value: v.versionId,
        label: v.versionLabel,
      }))
      return {
        versionId: s.versionId,
        alias: aliasByVersion.get(s.versionId) ?? '',
        datasetName: s.datasetName,
        versionLabel: s.versionLabel,
        versions: list,
        columns: columnsByVersion[s.versionId] ?? [],
        // 列类型：界面用它把算不了的置灰（文本列不给求和/平均值）
        dtypes: sourceColumns.dtypes[s.versionId] ?? {},
      }
    })
  }, [aliasByVersion, columnsByVersion, ordered, primaryVersionId, sourceColumns, sources])

  /**
   * 生效的关联（**别名**为键，给画布与生成 SQL 用）：只包含用户真的配过的那些。
   *
   * 没配过的来源不必补一条空记录：`joinPlan` 把每一份非主表来源都当成"一条还没设条件的线"
   * （界面说"没设条件"、「下一步」按住），连线本身是**自动挂**出来的。
   */
  const joins = useMemo<JoinMap>(() => {
    const out: JoinMap = {}
    for (const source of visualSources) {
      const spec = joinEdits[source.versionId]
      if (spec) out[source.alias] = spec
    }
    return out
  }, [joinEdits, visualSources])

  /** 卡片上那份"选字段"按**别名**喂给 `buildSql`（生成的 SQL 只认别名）。 */
  const fieldRules = useMemo<FieldRules>(() => {
    const out: FieldRules = {}
    for (const source of visualSources) {
      const rules = fieldStates[source.versionId]
      if (rules) out[source.alias] = rules
    }
    return out
  }, [fieldStates, visualSources])

  /** 生成结果：SQL + 名字撞了还没起名的列 + 一列都没勾 + 没接上的来源 + 缺条件 + 没生效的片段。 */
  const built = useMemo(
    () => buildSql(visualSources, joins, fragments, fieldRules, { distinct }),
    [distinct, fieldRules, fragments, joins, visualSources],
  )

  /**
   * 关联配置弹窗要的那一份来源清单：多了"数据集·版本"副标题与 **SQL 里的表别名**。
   *
   * 别名跟着**链的顺序**算（与生成的 SQL 完全一致）：中间插一层之后 `c` 可能变成 `b`，
   * 卡片上写的就是 SQL 里真在用的那个字母。
   */
  const relationTables = useMemo<RelationTable[]>(() => {
    const plan = joinPlan(visualSources, joins)
    const letters = new Map<string, string>()
    if (plan.root) letters.set(plan.root.alias, tableAlias(0))
    plan.order.forEach((planned, i) => letters.set(planned.source.alias, tableAlias(i + 1)))
    return visualSources.map((source, i) => ({
      alias: source.alias,
      columns: source.columns,
      subtitle: `${source.datasetName} · ${source.versionLabel}`,
      tableAlias: letters.get(source.alias) ?? '—',
      primary: i === 0,
    }))
  }, [joins, visualSources])

  /**
   * 条件**不自动补**（用户："切换主表后，反而出现了条件"）。
   *
   * 连线是自动挂的（每份非主表来源一条线到主表），但**怎么连是用户的事**：两份来源一加进来，
   * 每条线都是「未设条件」，点连线上那枚胶囊进去配（弹窗里会按同名列给一份现成的草稿，
   * 见 `TableRelationDialog`）。这样"哪条线配过、哪条没配"与界面看到的完全一致——
   * 自动补条件会让用户配过的条件在换主表 / 重选来源之后被悄悄替换掉。
   */

  /**
   * 关联配置弹窗点「保存」时整份传回（键是**别名**）→ 落回 `joinEdits`（键是版本 id）。
   *
   * 别名 ↔ 版本 id 的换算就放在这一处：草稿那层只认能看的名字，状态那层只认稳的 id。
   */
  const byVersionId = useCallback(
    (next: JoinMap): Record<string, JoinSpec> => {
      const out: Record<string, JoinSpec> = {}
      for (const source of visualSources) {
        const spec = next[source.alias]
        if (spec) out[source.versionId] = spec
      }
      return out
    },
    [visualSources],
  )

  /** 断开一条关联：这份来源不再挂在任何表下面（就不进 FROM 链，界面会说实话）。 */

  /** 弹窗正在配的那张表（别名 → 展示信息）；表没了就是 null（下面那个 effect 会关掉弹窗）。 */
  const relationTable = useMemo(
    () => relationTables.find((t) => t.alias === relationFor) ?? null,
    [relationFor, relationTables],
  )

  /**
   * 弹窗开着的那张表没了（来源被移除 / 别名被改）：把弹窗收起来，别对着一个不存在的表配置。
   * 别名是用户随时可改的展示名，所以这一步不能省。
   */
  useEffect(() => {
    if (relationFor === null) return
    // 表没了（被移除 / 改名），或者已经只剩一份来源（单主表模式没有关联可配）：都收起来
    if (relationTables.length >= 2 && relationTables.some((t) => t.alias === relationFor)) return
    setRelationFor(null)
  }, [relationFor, relationTables])

  /**
   * 两个列表弹窗能不能用：**要有能挑的字段**（没有数据源、或者字段还没读出来时不能点
   * ——用户："没有数据集，他也不应该是可用的"）。
   *
   * 弹窗里每一行都得选字段（筛选挑字段、改类型挑字段、公式靠字段名拼表达式），没有字段的话
   * 点开只会看到一堆空下拉；按钮与其让人点进去发现做不了，不如在门口就说清原因。
   */
  const listFieldsTip = useMemo(() => {
    if (visualSources.some((s) => s.columns.length > 0)) return null
    if (visualSources.length === 0) return '先选数据源'
    return '数据源的字段还没读出来'
  }, [visualSources])

  /**
   * 加/删一个来源（面板上的 `+` 与来源行的 ✕ 共用这一份逻辑）。
   *
   * **移除 = 这一次选择结束**：跟着这次选择产生的东西（改过的表名、这条关联的条件、以及
   * 字段的"进不进产物 / 叫什么"）一起清掉
   * （用户："删掉选中的数据集，重选数据集，然后还会保留上一次的 rename，这个应该是不符合预期的，
   * rename 只在被选中时生效，重新选中就应该重置了"；补一句："数据集选了对应字段，删了再加，
   * 应该是回复默认，而不是按上一次删的来"）。不清的话，重选同一份数据会带着上次的名字，
   * 用户改过表名这件事就变成了"粘"在版本上的记忆——而他只是想重来一次。
   */
  const toggleSource = useCallback(
    (versionId: string) => {
      const at = ordered.findIndex((s) => s.versionId === versionId)
      const removing = at >= 0
      const alias = removing ? aliases[at] : undefined
      setSelected((prev) =>
        prev.includes(versionId) ? prev.filter((v) => v !== versionId) : [...prev, versionId],
      )
      if (!removing) return
      setAliasOverrides((prev) => {
        if (!(versionId in prev)) return prev
        const next = { ...prev }
        delete next[versionId]
        return next
      })
      /**
       * 字段的草稿也跟着清（进不进产物 / 改成叫什么）：重选同一份数据时字段回到**默认**
       * （全选、原名）。状态是按版本 id 存的，直接整份删掉——同名列也不会误伤别的表。
       */
      setFieldStates((prev) => {
        if (!(versionId in prev)) return prev
        const next = { ...prev }
        delete next[versionId]
        return next
      })
      setJoinEdits((prev) => {
        const kept: typeof prev = {}
        for (const [key, join] of Object.entries(prev)) {
          if (key === versionId) continue // 这条关联属于已经不在了的那张表
          // 条件里引用到它的列：那个引用已经不成立了（留着会生成跑不通的 SQL）
          const conditions = join.conditions.filter(
            (c) =>
              alias === undefined ||
              (!c.left.startsWith(`${alias}.`) && !c.right.startsWith(`${alias}.`)),
          )
          kept[key] = conditions.length === join.conditions.length ? join : { ...join, conditions }
        }
        return kept
      })
      setActiveSourceId((cur) => (cur === versionId ? null : cur))
      setPrimaryId((cur) => (cur === versionId ? null : cur))
      delete lastAliasRef.current[versionId]
    },
    [aliases, ordered],
  )

  /**
   * 设为主表：只记"以谁为基准"，**不动来源的排序**（用户："不要做成点击主表就跑上面去"）。
   * 星标只有一枚是结构保证的：主表是**一个 id**，不是"排第一的那个"。
   */
  const makePrimary = useCallback((versionId: string) => {
    setPrimaryId(versionId)
    /**
     * 换主表 = 换 `FROM` 那张表（画布上所有线都从它出发）。原来那些连线的条件指向的是**旧主表
     * 的列**，换过之后没有一条还成立——所以整份作废（用户确认弹窗里那句"将失去所有已配置的
     * 关联关系"就是这个意思）。
     *
     * **不补默认条件**：用户报过"切换主表后，反而出现了条件"——换完就是一张干净的星形
     * （每条线都是「未设条件」，画布也按新主表重新排一次），配哪条线由用户点胶囊决定。
     */
    setJoinEdits({})
  }, [])

  /**
   * 换某个来源的版本（来源行上的版本 badge）。
   *
   * 三件事必须一起做，否则"换了版本"会留下一堆按旧版本算出来的东西：
   * 1. **原地换**（`map` 而不是"删了再加"）：`selected` 的顺序就是 SQL 里的表别名 a/b/c，
   *    换版本不该把这张表挪到最后；
   * 2. 别名跟着搬（表名是"这份来源"的名字，不是某个版本的名字；用户改过就别丢）；
   * 3. 引用它的关联条件**清掉**（新版本的列可能已经不一样，留着旧列名会生成跑不通的 SQL；
   *    清掉之后界面会如实说"还没设关联键"，下一步也走不了——比悄悄生成错的 SQL 好）。
   */
  const swapSourceVersion = useCallback(
    (oldVersionId: string, newVersionId: string) => {
      if (oldVersionId === newVersionId) return
      const alias = aliasOverrides[oldVersionId]
      setSelected((prev) =>
        prev.includes(oldVersionId)
          ? prev.map((id) => (id === oldVersionId ? newVersionId : id))
          : [...prev, newVersionId],
      )
      setAliasOverrides((prev) => {
        if (!(oldVersionId in prev)) return prev
        const next = { ...prev, [newVersionId]: alias }
        delete next[oldVersionId]
        return next
      })
      setJoinEdits((prev) => {
        const touches = (ref: string) => alias !== undefined && ref.startsWith(`${alias}.`)
        const next: typeof prev = {}
        for (const [key, join] of Object.entries(prev)) {
          if (key === newVersionId) continue
          if (key === oldVersionId) continue
          const kept = join.conditions.filter((c) => !touches(c.left) && !touches(c.right))
          next[key] = kept.length === join.conditions.length ? join : { ...join, conditions: kept }
        }
        return next
      })
      setActiveSourceId((cur) => (cur === oldVersionId ? newVersionId : cur))
      setPrimaryId((cur) => (cur === oldVersionId ? newVersionId : cur))
      /**
       * 字段状态跟着搬（与别名同一套：它是"这份来源"的，不是某个版本的）。新版本里没有的列
       * 用不上（`buildSql` 只看这个版本真有的列），留着也不影响。
       */
      setFieldStates((prev) => {
        if (!(oldVersionId in prev)) return prev
        const next = { ...prev, [newVersionId]: prev[oldVersionId] }
        delete next[oldVersionId]
        return next
      })
    },
    [aliasOverrides],
  )

  /**
   * 补全用的表：**工作区里所有 ready 版本**，名字用 `indexSourceNames` 的那套
   * （同名数据集的最新版给裸名、其余 `名字_vN`），已在用的名字按用户敲的原样优先。
   * 引用要稳：它变一次，编辑器的 effect 就重跑一次。
   */
  const editorTables = useMemo(() => {
    const declared = new Map(activeRefs.map((r) => [r.versionId, r.alias]))
    const seen = new Set<string>()
    const out: Array<{ name: string; columns: string[] }> = []
    for (const entry of indexSourceNames(sources ?? [])) {
      for (const name of [declared.get(entry.versionId), entry.name]) {
        if (!name || seen.has(name)) continue
        seen.add(name)
        out.push({ name, columns: columnsByVersion[entry.versionId] ?? [] })
      }
    }
    return out
  }, [activeRefs, columnsByVersion, sources])

  /**
   * 可视化草稿现在能不能生成一段可跑的 SQL。
   *
   * 两件事都得满足：有来源（SQL 非空）、**每条关联的条件都设齐了**。来源是自动挂进 FROM 链的，
   * 所以"少一张表"这件事不再存在——只有"这条线还没设条件"。
   */
  const visualReady = built.sql !== '' && built.missingConditions.length === 0

  /**
   * 还差什么（只给**事实**，不给指示）：条件没设齐的那几条线。
   *
   * 话本身要短（用户："不要告诉用户要去哪搞了，用户不是傻子"）：该点什么，画布自己会说话。
   */
  const visualBlocker = useMemo(() => {
    if (built.missingConditions.length > 0) {
      return `${built.missingConditions.join('、')} 的关联条件没设好`
    }
    return null
  }, [built.missingConditions])

  /**
   * **当前这一路要执行的 SQL**（两条路各自算各自的，互不写入）：
   *
   * - 可视化路：由关联 + 预设片段现算。这段 SQL 只在这里内部使用——**不进编辑器**，
   *   用户看不到也不需要看到（他要看的是上面的关联图和下面的结果）；
   * - SQL 路：编辑器里那份文本，永远是用户自己写的，我们一个字都不改。
   */
  const effectiveSql = mode === 'sql' ? sql : visualReady ? built.sql : ''

  /**
   * 能不能进下一步：两条路都要"SQL 非空"——可视化**一份数据源就够**（关联是可选的一步，
   * 一份数据也能是一份产物；用户："其实一个数据集，也应该能预览，不一定非要链接"），
   * 手写 SQL 只要 SQL 里真的引用到了数据集。
   */
  /**
   * 右上角三个动作按钮的可用性（与查询导入工具栏同一套 `.btn--tool` 样式）：
   * 功能用不了就**真的禁用**（`disabled` 属性，点不动、hover 也不上色），
   * 并在 title 里说清为什么——而不是让人点了没反应。
   */
  const canFormat = sql.trim() !== ''
  const canPreview =
    effectiveSql.trim() !== '' &&
    (mode === 'visual' ||
      // SQL 里**写了表名**就允许点：名字对不上时也要让人点一下拿到那句"对不上哪个数据集"，
      // 按钮一禁反而没有反馈（只有"一个表名都没写"时才真的没什么可跑）。
      (sqlDeclaration?.tableNames.length ?? 0) > 0)

  const configReady = effectiveSql.trim() !== '' && activeVersionIds.length >= 1

  /**
   * 切模式：**只切视图，不搬运任何东西**。
   *
   * 可视化与 SQL 是两条平行的入口——可视化选了什么都不会在 SQL 里出现，
   * 反之亦然。谁在用，下一步/预览/落库就按谁生效（见 `effectiveSql`）。
   */
  const switchMode = (next: 'visual' | 'sql') => {
    // 只切视图。"按哪个来源过滤字段"是看的那一屏的事，不是草稿——切过去先清掉，
    // 免得拿着可视化那边选的来源去过滤 SQL 的产物。
    setActiveSourceId(null)
    setMode(next)
  }

  /** 预览：跑一次只读 SQL（同样的超时与行数上限），只看形状不落库。 */
  const runPreview = useCallback(async () => {
    // 这次跑的代号：回来时如果已经不是它了（定义改了），这份结果就不能往屏幕上放。
    const gen = (previewGenRef.current += 1)
    // 手写 SQL：来源是正文推出来的，先把"没引用任何表""表名对不上"这两件事说清楚，
    // 不然用户对着一个必然报错的 SQL 点刷新，只会拿到一句后端的天书。
    if (mode === 'sql') {
      const unknown = sqlDeclaration?.unknown ?? []
      if (unknown.length > 0) {
        setPreview(null)
        setPreviewing(false)
        setPreviewError(`SQL 里的「${unknown.join('」「')}」对不上任何一个数据集/版本的名字`)
        return
      }
      if ((sqlDeclaration?.refs.length ?? 0) === 0) {
        // 刚切到 SQL 模式时必然如此——这是状态不是错误，别拿红字吓人（占位提示在下面）
        setPreview(null)
        setPreviewError(null)
        setPreviewing(false)
        return
      }
    }
    setPreviewing(true)
    setPreviewError(null)
    setPreview(null)
    try {
      // 别名一起发过去：预览与"落库后运行"必须用同一套表名，否则预览会报"表不存在"。
      const res = await sqlApi.run(activeVersionIds, effectiveSql, previewLimit, activeAliases)
      if (gen !== previewGenRef.current) return // 定义已经改过：这份是旧结果，别往屏幕上放
      setPreview(res)
    } catch (e: unknown) {
      if (gen !== previewGenRef.current) return
      setPreviewError(e instanceof Error ? e.message : String(e))
    } finally {
      if (gen === previewGenRef.current) setPreviewing(false)
    }
  }, [
    activeAliases,
    activeVersionIds,
    effectiveSql,
    mode,
    previewLimit,
    setPreview,
    setPreviewError,
    sqlDeclaration,
  ])

  // 进入「预览与字段」步就重跑一次：配置可能已经变了，旧预览会撒谎（与另外四个来源一致）。
  useEffect(() => {
    if (step === 2) void runPreview()
  }, [step, runPreview])

  /**
   * 预览**只在用户按「运行预览」时跑**（用户点名："不要自动预览了，配置好之后运行再有预览"）。
   *
   * 之前这里会自动跑：可视化模式下生成的 SQL 一变就重跑一次。问题是"定义变了但跑不起来"的
   * 时候（例如把来源删到只剩一个 → 生成不出 SQL）自动跑被跳过，屏幕上就留着上一次的结果——
   * 用户实测："先选过数据源，再删除，预览结果还会留着"。留着旧结果比没有结果更糟：同一屏的
   * 行数、输出字段都是按**旧定义**算出来的，看着却像当前的。
   * 现在的规矩：定义一变就把旧结果清掉（连错误一起），要看得按「运行预览」。
   *
   * 另外记一个"代号"：清掉之后，之前已经发出去、还在飞的请求回来时也要作废——它带回来的是
   * 旧定义的结果（异步回来得比清屏晚，这就是"删了来源还冒出一张表"的另一种成因）。
   */
  const previewGenRef = useRef(0)

  /**
   * 记的是**每条路各自**上一次作废时用的定义：切页签也会让"当前定义"换个值（SQL 那边是文本、
   * 可视化那边是生成的 SQL），但那不是定义变了——照那样作废的话，切回去草稿留下的预览没了，
   * 等于把"两条路各留一份草稿"的设计弄坏。
   */
  const lastDefRef = useRef<Record<ModeKey, string | null>>({ visual: null, sql: null })

  useEffect(() => {
    if (lastDefRef.current[mode] === effectiveSql) return
    lastDefRef.current[mode] = effectiveSql
    previewGenRef.current += 1
    setPreviews((prev) => (prev[mode] ? { ...prev, [mode]: null } : prev))
    setPreviewErrors((prev) => (prev[mode] ? { ...prev, [mode]: null } : prev))
    setPreviewing(false)
  }, [effectiveSql, mode])

  /**
   * 行数上限是"预览"自己的控件（不是定义），改了就按新上限重跑一次——前提是用户已经跑过
   * （屏幕上本来就有结果，重新按新上限取一遍才不算骗人；没跑过就什么都别跑）。
   */
  const lastLimitRef = useRef<number | null>(null)
  useEffect(() => {
    if (step !== 1 || previews[mode] === null) {
      lastLimitRef.current = previewLimit
      return
    }
    if (lastLimitRef.current === previewLimit) return
    lastLimitRef.current = previewLimit
    void runPreview()
  }, [mode, previewLimit, previews, runPreview, step])

  /** 确认：建数据集 + 定义（后端保证不留半成品），随后立刻后台跑一次产出 v1。 */
  const confirmCreate = async () => {
    if (!configReady || submitting) return
    if (name.trim() === '') {
      // 名称在确认页填（与另外四个来源一致）：空着就当场说清楚，不要建出一份没名字的数据集
      setError('给这份数据集起个名字')
      nameRef.current?.focus()
      return
    }
    setSubmitting(true)
    setError(null)
    setRunWarning(null)
    try {
      const created = await modelApi.createComposite({
        name: name.trim(),
        model_name: name.trim(),
        project_id: projectId ?? null,
        sql: effectiveSql,
        source_version_ids: activeVersionIds,
        source_aliases: activeAliases,
        // 没改过任何列就不传：旧行为（SQL 原样执行）保持不变。
        output: projectionNeeded ? outputFields : null,
      })
      createdRef.current = created.dataset.id
      try {
        await modelApi.run(created.model.id)
      } catch (e: unknown) {
        // 定义已经建好了——说清"哪一步没成、还能怎么救"，不要整段报错把人吓回去。
        // 核对卡要收起来：那句话在向导页里（卡上的「规模 / 来源」此刻已经没有意义了）。
        setConfirmOpen(false)
        setRunWarning(
          `数据集与定义已经建好，但第一次运行没起来：${
            e instanceof Error ? e.message : String(e)
          }。可以到这份数据集的「复合数据集」手动点运行。`,
        )
        return
      }
      onCreated(created.dataset.id)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSubmitting(false)
    }
  }

  // 界面先出来，编辑器在后台取回来（用户切到 SQL 模式时通常已经就位）
  useEffect(() => {
    preloadSqlMonaco()
  }, [])

  /** 输出区高度上限：容器量得到就"给上半留够 WORKSPACE_MIN_H"，量不到用兜底值。 */
  const outputMax =
    workSize.h > 0 ? Math.max(OUTPUT_MIN_H, workSize.h - WORKSPACE_MIN_H) : OUTPUT_MAX_H
  /** 拖动和键盘都要走同一个夹取，避免两条路径各有一套边界。 */
  const clampOutputHeight = useCallback(
    (h: number) => Math.min(outputMax, Math.max(OUTPUT_MIN_H, Math.round(h))),
    [outputMax],
  )
  const setOutputHeightClamped = useCallback(
    (h: number) => setOutputHeight(clampOutputHeight(h)),
    [clampOutputHeight],
  )

  /**
   * 预览区高度**跟着可用高度等比缩放**（而不是钉死在预设的 200px）。
   *
   * - 第一次量到可用高度：按 `OUTPUT_DEFAULT_RATIO` 给一个默认值（大窗口里打开就是大预览）；
   * - 之后可用高度每变一次：按变化比例缩放当前值 —— 手动拖过的比例也一起保持，
   *   所以"我把它拖到一半高"这件事在放大窗口后依然成立。
   */
  const lastStackH = useRef(0)
  useEffect(() => {
    const h = workSize.h
    if (h <= 0) return // jsdom 里量不到布局：保持固定预设值，行为不变
    const prev = lastStackH.current
    lastStackH.current = h
    setOutputHeight((cur) =>
      clampOutputHeight(prev > 0 ? (cur * h) / prev : h * OUTPUT_DEFAULT_RATIO),
    )
  }, [clampOutputHeight, workSize.h])

  /** 输出字段列的宽度上限：中间那列至少留 MID_MIN_W（还有左列）。 */
  const fieldsMax =
    workSize.w > 0 ? Math.max(FIELDS_MIN_W, workSize.w - MID_MIN_W - SPLITBAR_W) : 560
  const setFieldsWidthClamped = useCallback(
    (w: number) => {
      setFieldsWidth(Math.min(fieldsMax, Math.max(FIELDS_MIN_W, Math.round(w))))
    },
    [fieldsMax],
  )

  /**
   * 两条分隔条：上下（输出区高度）与左右（输出字段列宽）。
   *
   * 手势与标记都归 `<Splitter/>`（2026-11-03）；这里只留本页的夹取与上限（`setOutputHeightClamped` /
   * `setFieldsWidthClamped` / `outputMax` / `fieldsMax`）—— 边界来自这一屏的布局，原语不猜。
   * `dragging` 仍由本页持有：根节点要靠它画整块拖动光标（`.composite-import--drag-*`）。
   */

  /**
   * 画布布局（卡片位置 + 视野）**由向导持有**：切到「自定义 SQL」那一支时画布组件会卸载，
   * 状态放在它自己身上就没了——用户："然后我切换自定义 sql 回来，怎么就不是我之前自己拖动的
   * 布局了，变成重置的默认布局了？"（拖过哪张卡、缩放平移到哪里，都不该被一次切模式抹掉。）
   */
  const [canvasLayout, setCanvasLayout] = useState<{
    nodes: Record<string, NodePos>
    view: ViewState
  }>({ nodes: {}, view: { x: 24, y: 16, k: 1 } })
  /**
   * 视野还是"自动"的吗（拖过画布 / 滚过滚轮就不是）。**和位置、缩放一起持有**：只留住 view
   * 的话，切回来时这个标志又变回 true，画布会当场"自适应"一次，用户拖过的缩放平移就白留了
   * （用户："缩放，位置这些，也都keep…现在你只保存了卡片位置，切回来还是默认自适应"）。
   */
  const canvasAutoViewRef = useRef(true)
  const canvasNodes = canvasLayout.nodes
  const canvasView = canvasLayout.view
  /** 两个 setter 包成**稳定引用**：画布的 effect / useCallback 会把它俩放进依赖里，
      每次渲染都换一个新函数的话那些依赖永远在变（画布会反复重排）。 */
  const setCanvasNodes = useCallback<React.Dispatch<React.SetStateAction<Record<string, NodePos>>>>(
    (next) =>
      setCanvasLayout((prev) => ({
        ...prev,
        nodes:
          typeof next === 'function'
            ? (next as (p: Record<string, NodePos>) => Record<string, NodePos>)(prev.nodes)
            : next,
      })),
    [],
  )
  const setCanvasView = useCallback<React.Dispatch<React.SetStateAction<ViewState>>>(
    (next) =>
      setCanvasLayout((prev) => ({
        ...prev,
        view: typeof next === 'function' ? (next as (p: ViewState) => ViewState)(prev.view) : next,
      })),
    [],
  )

  const previewIssues = preview?.issues ?? []
  const previewData = preview?.data ?? null

  /** 内层 SQL 真的产出的列（顺序就是产物的顺序）。 */
  const previewColumns = useMemo(() => previewData?.columns ?? [], [previewData])

  /**
   * 交给画布的来源清单：在 `visualSources` 上补一份**卡片字段列表**。
   *
   * 每行回答两件事——这一列在产物里叫什么（用户改过的名字）、进不进产物（行首那枚勾）。
   * 顺手把与别人重名、又还没起名字的行标出来（写事实）：那一列**没进产物**。重名的第二张表
   * 尤其要标——它的行与第一张表共用同一个列名，不标出来的话人会以为它已经在产物里了。
   *
   * 判断依据是 `built`（**这段 SQL 真要跑的东西**）而不是上次预览的结果：改了关联之后预览可能
   * 是旧的，而"哪几列会被重名跳过"必须与将要执行的 SQL 一致。
   */
  const cardSources = useMemo(() => {
    const conflictBy = new Map(
      built.conflicts.map((c) => [`${c.alias}\u0000${c.column}`, c.conflictWith]),
    )
    return visualSources.map((source) => ({
      ...source,
      fields: source.columns.map((column): CardField => {
        const conflictWith = conflictBy.get(`${source.alias}\u0000${column}`)
        const rule = fieldStates[source.versionId]?.[column]
        return {
          column,
          name: (rule?.name ?? '').trim() || column,
          visible: rule?.visible ?? true,
          // 与别人同名、又还没起名字：**不猜**，这一列没进产物（标红等人起名字）
          ...(conflictWith !== undefined
            ? { conflict: `与「${conflictWith}」同名，没进产物` }
            : {}),
        }
      }),
    }))
  }, [built.conflicts, fieldStates, visualSources])

  /**
   * 提交给后端的投影：**只剩显示格式**。
   *
   * "进不进产物 / 叫什么"已经写在生成的那段 SQL 里了（`buildSql` 的列清单 + `AS`），
   * 这里不再承担去列/改名——产物列就是预览出来的那些列，一个个原样过去，只带上用户配过的格式。
   */
  const outputFields: ModelOutputField[] = useMemo(
    () =>
      previewColumns.map((c) => ({
        source: c.name,
        name: c.name,
        visible: true,
        // 只带**用户配过**的（没配过的连键都不出现）；没配过的留给后端
        // （继承来源列 → dtype 默认），不然"顺手填个默认值"会把继承来的格式盖掉。
        ...(userDisplays[c.name] ? { display: userDisplays[c.name] } : {}),
      })),
    [previewColumns, userDisplays],
  )

  /** 只有配过显示格式才需要后端再套一层；没配过就一个字符都不加（SQL 原样执行）。 */
  const projectionNeeded = outputFields.some((f) => f.display != null)

  /**
   * 产物列的本地校验（后端仍是权威）：只挑"错了会让人看不懂"的三类——名字撞了、一列都不留、
   * 名字不能这么叫。名字留空不算错（用列名），其余交给后端统一的错误文案。
   */
  const outputError = useMemo<{ kind: 'conflict' | 'empty' | 'name'; text: string } | null>(() => {
    const clash = built.conflicts[0]
    if (clash !== undefined) {
      const where =
        clash.alias === '' ? `派生列「${clash.name}」` : `${clash.alias}.${clash.column}`
      return { kind: 'conflict', text: `输出字段名「${clash.name}」重复：${where} 没进产物` }
    }
    if (built.noColumns) return { kind: 'empty', text: '至少要保留一个输出字段' }
    for (const source of visualSources) {
      for (const column of source.columns) {
        const rule = fieldStates[source.versionId]?.[column]
        if (rule?.visible === false) continue
        const name = (rule?.name ?? '').trim() || column
        if (name.length > MAX_OUTPUT_NAME_LEN) {
          return { kind: 'name', text: `输出字段名「${name}」太长` }
        }
        if (!isSafeOutputName(name)) {
          return { kind: 'name', text: `输出字段名「${name}」不能含引号或换行` }
        }
      }
    }
    return null
  }, [built.conflicts, built.noColumns, fieldStates, visualSources])

  /**
   * 右列上要写的那一句——**同一个事实说一次就够**。
   *
   * 同名那一条不在右列重复：卡片上那一行是红的、悬浮说明写着"与谁同名"，画布左上角那枚警告牌
   * 里也列着（用户："右侧的这个提醒不要了，提醒已经够了"）。另外两条（一列都没留 / 名字不能这么叫）
   * 别处没有说，仍写在右列。
   */
  const outputFieldNote = outputError?.kind === 'conflict' ? null : (outputError?.text ?? null)

  /**
   * 用户动过的两件事（改名 / 去掉）：确认页那一行要如实说。
   *
   * 改名数按**产物里真叫另一个名字的列**算（勾掉的列不算——它压根没进产物）。
   */
  const fieldEditCounts = useMemo(() => {
    let renamed = 0
    let dropped = 0
    for (const source of visualSources) {
      const rules = fieldStates[source.versionId] ?? {}
      for (const column of source.columns) {
        const rule = rules[column]
        if (rule?.visible === false) {
          dropped += 1
          continue
        }
        const name = (rule?.name ?? '').trim()
        if (name !== '' && name !== column) renamed += 1
      }
    }
    return { renamed, dropped }
  }, [fieldStates, visualSources])

  /**
   * 第二步（与四个来源同一页）与配置页下面那张表：**就是预览出来的列**。
   *
   * 以前这里还要按投影再过滤/改名一遍（前端一份、后端 `compile_projection` 一份，两套实现
   * 做同一件事）；"选字段"写进 SQL 之后，这两处都是"照搬产物的列"。
   */
  const step2Schema: SchemaField[] = useMemo(
    () =>
      previewColumns.map((column) => {
        // 显示格式：**用户配的 > 继承来源列**（都没有就留空 → 后端按 dtype 给默认）。
        // 这一步与物化时同一份口径，所以"第二步看到的"就是"落库的"。
        const display = userDisplays[column.name] ?? inheritedForMode[column.name]
        return {
          name: column.name,
          dtype: column.dtype as SchemaField['dtype'],
          nullable: true,
          ...(display ?? {}),
        }
      }),
    [previewColumns, userDisplays, inheritedForMode],
  )
  /** 标准预览表要的是「按列名索引的行」，这里把数组行照上面那份字段表转一次。 */
  const step2Rows = useMemo(() => {
    if (!previewData) return []
    return previewData.rows.map((row) => {
      const record: Record<string, unknown> = {}
      previewColumns.forEach((column, i) => {
        record[column.name] = row[i]
      })
      return record
    })
  }, [previewColumns, previewData])

  /** 配置页预览表要的列与行（列名已经是产物里的名字）。 */
  const previewTable = useMemo(
    () => ({
      columns: previewColumns.map((c) => c.name),
      rows: previewData?.rows ?? [],
    }),
    [previewColumns, previewData],
  )

  /** 每列的样例值：第一条非空（没有就空着，不编）。 */
  const samples = useMemo(() => {
    const out: Record<string, string> = {}
    if (!previewData) return out
    previewColumns.forEach((c, i) => {
      const hit = previewData.rows.find((row) => row[i] !== null && row[i] !== undefined)
      if (hit === undefined) return
      const raw = hit[i]
      const text = raw === null || raw === undefined ? '' : String(raw)
      out[c.name] = text.length > SAMPLE_MAX ? `${text.slice(0, SAMPLE_MAX)}…` : text
    })
    return out
  }, [previewColumns, previewData])

  /** 选中的来源（左面板那一行的高亮 / 画布上那张卡的蓝描边 / 右列的过滤标签，是同一个状态）。 */
  const activeSource = ordered.find((s) => s.versionId === activeSourceId) ?? null
  const activeSourceLabel = activeSource?.datasetName ?? null
  /**
   * 画布上"选中的那张卡"：按**别名**算（卡片以别名为键）。
   *
   * 选中是互斥的（用户："单选，就是一次只能选中一个"）——状态只有一个 `activeSourceId`，
   * 点卡片与点左面板那一行走的是同一条路（两边的高亮永远一致）。
   */
  const selectedAlias = useMemo(
    () => visualSources.find((s) => s.versionId === activeSourceId)?.alias ?? null,
    [visualSources, activeSourceId],
  )

  /**
   * 「来源」的兜底：`SELECT *` 这类**纯星号投影**下，扫描扫不出列级来源（每一列都来自 `*`），
   * 于是界面上整列都是「—」（用户实测问过两次："为什么自定义 SQL 里这样一段，出来的字段不会
   * 显示来源啊"）。
   *
   * 兜底的边界要收得很紧，因为"误标一个来源比不标更糟"：
   * - 只认**纯星号**的选择列表（`SELECT *` / `SELECT a.*`）——有表达式/函数就一律不兜底，
   *   那些列是算出来的，不是"直接来自某张表"；
   * - 只认**唯一命中**：声明的来源里恰好只有一份有同名字段才标；两份都有（join 出来的同名列）
   *   就照旧留「—」。
   */
  const resolvedOrigins = useMemo(() => {
    if (!outerSelectIsStar(effectiveSql)) return origins
    const next = { ...origins }
    for (const column of previewColumns) {
      if (next[column.name]) continue
      const wanted = column.name.toLowerCase()
      const hits = activeRefs.filter((ref) =>
        (columnsByVersion[ref.versionId] ?? []).some((c) => c.toLowerCase() === wanted),
      )
      if (hits.length === 1) {
        next[column.name] = { alias: hits[0].alias, column: column.name }
      }
    }
    return next
  }, [activeRefs, columnsByVersion, effectiveSql, origins, previewColumns])

  /**
   * 「自定义字段」（派生列）：产物里那些**不属于任何一张表**的列。
   *
   * 它们由「新建字段」弹窗里的公式片段产出：名字 = 片段名，引用到哪些来源列 = 表达式里出现的
   * `来源.列`。右列里它的「来源」写 `自定义字段`，**跟着它引用的表一起出现**（用户第 4 点），
   * 卡片里不给它入口（创建/编辑都在那个弹窗里）。
   */
  const customFields = useMemo(
    () => customFieldsOf(fragments, visualSources),
    [fragments, visualSources],
  )

  /**
   * 右侧「输出字段」列要展示的行（**只读**：勾选与改名都在卡片的字段列表上）。
   *
   * **两条路都按"实际跑过的那段 SQL"来**（用户："根据实际跑的 sql 再来预览字段吧，之前不就是
   * 这样的吗"）：列取自**上一次预览的结果**，所以没跑过 / 改了定义之后它就是空的（那一格回到
   * 「待运行预览」）——那正是实情：要看的这几列，是那段 SQL 真的产出什么。
   * 曾经在可视化这一支改成读定义（`build.columns`，勾一下就"当场"变），但那样这一列会比
   * 实际跑出来的东西**先一步**显示（用户："怎么输出字段又显示在了实际跑 sql 之前"），
   * 而且与提交出去的那份产物清单（也是按预览列算的）对不上。
   *
   * 「来源」三种取值：普通列写来源表名（完整 `别名.列` 在悬浮说明上）、派生列写 `自定义字段`
   * （悬浮说明给表达式）、说不清来源的计算列写 `—`。选了一张卡（`只看「X」`）时按来源过滤：
   * 自定义字段看它**引用了哪张表**——引用到哪张就跟着哪张出现（用户第 4 点）。
   */
  const visibleOutputFields: OutputFieldRow[] = useMemo(
    () =>
      outputFieldRows({
        mode,
        alias: activeSource ? (aliases[ordered.indexOf(activeSource)] ?? null) : null,
        previewColumns,
        builtColumns: built.columns,
        outputFields,
        resolvedOrigins,
        samples,
        customFields,
      }),
    [
      activeSource,
      aliases,
      built.columns,
      customFields,
      mode,
      ordered,
      resolvedOrigins,
      outputFields,
      previewColumns,
      samples,
    ],
  )

  // 来源（`别名.列`）：纯文本扫描，不执行 SQL。失败就当作"标不出来源"，不影响别的。
  const aliasKey = activeAliases.join('\u0000')
  useEffect(() => {
    // 步骤 1/2 都要（字段表在配置页上，来源列就得在配置页上取；确认页不再需要）
    if (step > 2 || effectiveSql.trim() === '') {
      setOrigins({})
      return
    }
    let alive = true
    void modelApi
      .outputOrigins(effectiveSql, activeAliases)
      .then((list) => {
        if (!alive) return
        const next: Record<string, OutputOrigin['origin']> = {}
        for (const item of list) next[item.name] = item.origin
        setOrigins(next)
      })
      .catch(() => {
        if (alive) setOrigins({})
      })
    return () => {
      alive = false
    }
    // aliasKey 覆盖了 aliases 的内容变化（数组引用每次渲染都可能是新的）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveSql, step, aliasKey])

  /**
   * 第二步的「显示格式」：来源版本那一列已经落库的格式继承过来（与物化时同一份解析）。
   *
   * 读不到就当没有（只是少一层继承，退回 dtype 默认），不影响别的。
   */
  useEffect(() => {
    if (step !== 2 || effectiveSql.trim() === '' || activeVersionIds.length === 0) {
      return
    }
    let alive = true
    void modelApi
      .outputDisplays(effectiveSql, activeVersionIds, activeAliases)
      .then((map) => {
        if (!alive) return
        setInheritedDisplays((prev) => ({ ...prev, [mode]: map }))
      })
      .catch(() => {
        if (alive) setInheritedDisplays((prev) => ({ ...prev, [mode]: {} }))
      })
    return () => {
      alive = false
    }
    // aliasKey 覆盖了 aliases 的内容变化（数组引用每次渲染都可能是新的）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveSql, step, mode, aliasKey, activeVersionIds.join('\u0000')])

  /**
   * 「怎么创作」的切换（§4A G2 的两条入口：低代码关联图 与 手写 SQL，改的是同一份定义）。
   *
   * 它和这一页的动作一起挂在**中间那格的页头**里（可视化时就是画布上面那一行），
   * SQL 模式没有画布那一格、就单独占一行——用户："按照我画的，移动这两块，然后上面那一行
   * 就不要了；同样的，自定义 SQL 这里就需要多出放这俩的一行。"
   */
  const modeTabs = (
    <Tabs
      className="cwork__modes"
      ariaLabel="创作方式"
      itemClassName="cwork__mode"
      activeClassName="cwork__mode--on"
      value={mode}
      onChange={(m) => {
        if (m !== mode) switchMode(m)
      }}
      items={[
        { id: 'visual', label: '可视化关联' },
        { id: 'sql', label: '自定义 SQL' },
      ]}
    />
  )

  /** 两个列表弹窗里的数量（页头按钮角上那枚小牌子）。 */
  const filterCount = fragmentCount(fragments, 'filter')
  const fieldCount = fragmentCount(fragments, 'field')

  /**
   * 这一页的动作（与查询导入工具栏同一档 `.btn--tool`）：可视化是「新建筛选 / 新建字段 / 查看 SQL /
   * 运行预览」，SQL 模式是「格式化 / 运行预览」。
   *
   * 悬浮说明**就写这几个名字**（用户点名："按钮悬浮的文字说明改一下…依次改成新建筛选、新建字段、
   * 查看 SQL、运行预览"）——原来那些"点它会发生什么"的长句子不再重复一遍，只在**按钮不可点**时
   * 接在后面说清原因（`名称：原因`），因为禁用的按钮除了 title 没别的地方能解释自己。
   * `aria-label` 与 title 保持同一个名字：icon only 的按钮，"看到的说明"和"读屏听到的名字"
   * 不该是两个说法。
   */
  /**
   * 画布右上角那一组动作：**添加数据源 / 新建筛选 / 新建字段**（用户："三样挪到可视化界面右上角"）。
   * 只在可视化这一档（SQL 那边的筛选与派生写在 SQL 正文里，同一条路不需要第二套入口）。
   */
  const visualCornerRef = useRef<HTMLDivElement>(null)

  const visualActions = (
    <>
      <CompositeSourceAdder
        sideAnchorRef={visualCornerRef}
        sources={sources ?? []}
        added={selected}
        onToggle={toggleSource}
        variant="tool"
        emptyHint={loading ? '正在读取工作区里的数据集…' : '工作区里还没有可加的数据集版本'}
      />
      {/* 新建筛选 / 新建字段：都只在可视化这一档（SQL 那边的筛选与派生就写在 SQL 正文里，
        同一条路上不需要第二套入口）。数量露在角上，弹窗关着时也看得见"配过东西"。 */}
      {mode === 'visual' && (
        <>
          <Button
            type="button"
            variant="tool"
            iconOnly
            className="cwork__act"
            onClick={() => setListDialog('filter')}
            disabled={listFieldsTip !== null}
            aria-label="新建筛选"
            title={listFieldsTip ? `新建筛选：${listFieldsTip}` : '新建筛选'}
          >
            <FunnelPlus size={14} />
            {filterCount > 0 && <span className="cwork__act-count">{filterCount}</span>}
          </Button>
          <Button
            type="button"
            variant="tool"
            iconOnly
            className="cwork__act"
            onClick={() => setListDialog('field')}
            disabled={listFieldsTip !== null}
            aria-label="新建字段"
            title={listFieldsTip ? `新建字段：${listFieldsTip}` : '新建字段'}
          >
            <SquareFunction size={14} />
            {fieldCount > 0 && <span className="cwork__act-count">{fieldCount}</span>}
          </Button>
          {/* 去重：这一组的**最后一枚**（用户点名摆在这三个后面），开着时是按下态。
            它只做一件事——给这段 SELECT 加个 `DISTINCT`（不做"按某些列去重"的花样）；
            开着/关着由按下态自己说，hover 只写这四个字（用户："写那么多字干啥？"）。 */}
          <Button
            type="button"
            variant="tool"
            iconOnly
            className={`cwork__act cwork__distinct${distinct ? ' cwork__distinct--on' : ''}`}
            onClick={() => setDistinct((on) => !on)}
            aria-label="去重"
            aria-pressed={distinct}
            title="去重查询"
          >
            <LayersMinus size={14} />
          </Button>
        </>
      )}
    </>
  )

  const pageActions = (
    <>
      {mode === 'visual' ? (
        <Button
          type="button"
          variant="tool"
          iconOnly
          onClick={() => setShowGeneratedSql(true)}
          disabled={built.sql === ''}
          aria-label="查看 SQL"
          title={
            built.sql === ''
              ? '查看 SQL：先选数据源（有来源就有 SQL；关联没配好会如实标出来）'
              : '查看 SQL'
          }
        >
          <CodeXml size={14} />
        </Button>
      ) : (
        <Button
          type="button"
          variant="tool"
          iconOnly
          onClick={() => editorRef.current?.format()}
          disabled={!canFormat}
          aria-label="格式化"
          title={canFormat ? '格式化' : '格式化：写点 SQL 再格式化'}
        >
          <Braces size={14} />
        </Button>
      )}
      <Button
        type="button"
        variant="tool"
        iconOnly
        onClick={() => void runPreview()}
        disabled={previewing || !canPreview}
        aria-label={previewing ? '运行中' : '运行预览'}
        title={
          previewing
            ? '运行中…'
            : canPreview
              ? '运行预览'
              : mode === 'sql'
                ? '运行预览：先写一段引用数据集的 SQL（表名在补全里）'
                : '运行预览：先选数据源（一份数据也能跑；关联没配好会先拦下）'
        }
      >
        {previewing ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
      </Button>
    </>
  )

  /** 页头那一行的内容：左边模式切换、右边这一页的动作。 */
  const headRow = (
    <>
      {modeTabs}
      <span className="phead__spacer" />
      {pageActions}
    </>
  )

  const canMoveToConfirm =
    previewData !== null && previewIssues.length === 0 && !previewing && outputError === null

  return (
    <div
      className={`file-import-dialog wizard composite-import${
        dragging ? ` composite-import--drag-${dragging}` : ''
      }`}
      role="dialog"
      aria-label="新建数据集"
    >
      <div className="wizard__header">
        <span className="wizard__head-title">新建数据集</span>
        <div className="wizard__steps">
          {STEP_LABELS.map((label, i) => (
            <div
              key={label}
              className={`wizard__step ${step > i + 1 ? 'wizard__step--done' : ''} ${
                step === i + 1 ? 'wizard__step--active' : ''
              }`}
            >
              <span className="wizard__step-num">{i + 1}</span>
              <span className="wizard__step-label">{label}</span>
            </div>
          ))}
        </div>
        <button className="wizard__close" onClick={onClose} aria-label="关闭">
          ✕
        </button>
      </div>

      {/* 步骤 1/2 是连续工作区：容器不留白（内容各自的内边距照旧），与插件的查询 / 报表导入
          两个导入页同一套做法；只有步骤 3 那张确认表单才是带内边距的普通弹窗正文。 */}
      {step === 1 && (
        <div className="composite-import__content">
          {/* ── 1. 配置：一个连续工作区（左数据源 / 右 SQL），不包卡片 ───── */}
          {step === 1 && (
            <div className="cwork">
              {/* 用户要的分割：**数据预览横跨整个弹窗宽度**（左列在分隔线处结束），
                  右列「输出字段」整列高、不参与上下分。 */}
              <div
                className="cwork__split"
                ref={splitRef}
                style={{ flex: '1 1 auto', minHeight: 0 }}
              >
                {/* 左中一块 = 上半（数据源 + 工作区）+ 分隔条 + **通宽**的数据预览。
                    预览铺到整宽（含数据源面板下方），左列因此在分隔线处结束；
                    右列（输出字段）是 split 的兄弟，整列高、不参与上下分。 */}
                <div className="cwork__stack" ref={stackRef}>
                  <div className="cwork__top" ref={topRef}>
                    <div className="cwork__mid">
                      {mode === 'visual' ? (
                        <CompositeJoinPanel
                          cornerRef={visualCornerRef}
                          layout={{
                            nodes: canvasNodes,
                            view: canvasView,
                            setNodes: setCanvasNodes,
                            setView: setCanvasView,
                            autoViewRef: canvasAutoViewRef,
                          }}
                          sources={cardSources}
                          joins={joins}
                          onEditTable={(alias) => {
                            // 单主表模式：没有别人可关联，不开那个弹窗
                            if (visualSources.length < 2) return
                            setRelationFor(alias)
                          }}
                          onRemoveSource={(alias) => {
                            // 卡片上的 ✕ 就是移除这份来源
                            const at = visualSources.findIndex((s) => s.alias === alias)
                            const versionId = at >= 0 ? visualSources[at]?.versionId : undefined
                            if (versionId) toggleSource(versionId)
                          }}
                          // 选中的表（画布与左面板同一套）：点卡片 = 选中，再点一下 = 取消
                          selectedAlias={selectedAlias}
                          onSelectTable={(alias) => {
                            // 点空白（`null`）= 取消选中；点卡片 = 选中（再点一下同一张也取消）
                            if (alias === null) {
                              setActiveSourceId(null)
                              return
                            }
                            const versionId = visualSources.find(
                              (s) => s.alias === alias,
                            )?.versionId
                            if (versionId) {
                              setActiveSourceId((cur) => (cur === versionId ? null : versionId))
                            }
                          }}
                          // 点卡片上的徽章 = 换主表（关联以它为基准）。配过关联就先问一句：
                          // 换主表会重连，那些条件都得重配（没配过就直接换）
                          onMakePrimary={(alias) => {
                            const versionId = visualSources.find(
                              (s) => s.alias === alias,
                            )?.versionId
                            if (!versionId) return
                            if (Object.keys(joinEdits).length > 0) setPrimarySwapTo(versionId)
                            else makePrimary(versionId)
                          }}
                          // 卡片标题就地改别名（= SQL 里的表名）
                          onAliasRename={(alias, next) => {
                            const versionId = visualSources.find(
                              (s) => s.alias === alias,
                            )?.versionId
                            if (versionId) {
                              setAliasOverrides((prev) => ({ ...prev, [versionId]: next }))
                            }
                          }}
                          // 卡片上换版本（原地换：顺序决定表别名，不能变）
                          onVersionChange={(alias, nextVersionId) => {
                            const versionId = visualSources.find(
                              (s) => s.alias === alias,
                            )?.versionId
                            if (versionId && versionId !== nextVersionId) {
                              swapSourceVersion(versionId, nextVersionId)
                            }
                          }}
                          // 卡片字段列表：勾/去一列 = 它进不进产物（没勾的列不进 SELECT）；
                          // 点字段名就地改产物里的列名（改过名的列在 SQL 里就是 `AS`）
                          onFieldToggle={(alias, column, visible) => {
                            const versionId = visualSources.find(
                              (s) => s.alias === alias,
                            )?.versionId
                            if (versionId) patchField(versionId, column, { visible })
                          }}
                          onFieldRename={(alias, column, next) => {
                            const versionId = visualSources.find(
                              (s) => s.alias === alias,
                            )?.versionId
                            if (versionId) patchField(versionId, column, { name: next })
                          }}
                          conflicts={built.conflicts}
                          inertFragments={built.inertFragments}
                          /**
                           * 画布那枚警告牌上的补充事实。
                           *
                           * **还没设条件的线**要在这里说一句（用户："应该是允许有链接但条件未配情况啊，
                           * 之前还会有报错呢"）：一条线可以只有链接、没有条件，那时「下一步」按住，
                           * 原因（哪张表没配）就落在这枚牌子上——不然屏幕上只有胶囊上那三个字。
                           *
                           * 读数据集失败同理：来源已经加载完之后走这枚牌子，一份都没加载进来时
                           * 画布上只有空态那一句 —— 那句话也得说清为什么。
                           */
                          extraNotices={[
                            ...(built.missingConditions.length > 0
                              ? [
                                  {
                                    title: `${built.missingConditions.length} 条连线还没设条件`,
                                    groups: [{ label: '', items: built.missingConditions }],
                                    /** 线都没接上，谈不上字段重名：这条排在字段同名前面。 */
                                    rank: 1,
                                  },
                                ]
                              : []),
                            ...(sourcesError
                              ? [{ title: `读取数据集失败：${sourcesError}`, rank: 0 }]
                              : []),
                          ]}
                          emptyHint={sourcesError ? `读取数据集失败：${sourcesError}` : undefined}
                          head={headRow}
                          actions={visualActions}
                        />
                      ) : (
                        <>
                          {/* SQL 模式没有画布那一格：这两块单独占一行（用户点名要的一行） */}
                          <div className="phead cwork__midhead">{headRow}</div>
                          <div className="cwork__editor">
                            <Suspense fallback={<EditorFallback />}>
                              <SqlMonacoEditor
                                ref={editorRef}
                                value={sql}
                                dialect="duckdb"
                                tables={editorTables}
                                onChange={setSql}
                                tabId="composite-new"
                              />
                            </Suspense>
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  <Splitter
                    axis="row"
                    className="cwork__splitter"
                    value={outputHeight}
                    onChange={setOutputHeightClamped}
                    min={OUTPUT_MIN_H}
                    homeValue={outputMax}
                    step={OUTPUT_STEP_H}
                    ariaValueMax={outputMax}
                    label="调整配置与预览区域高度"
                    title="拖动调整高度（也可用 ↑ ↓）"
                    onDraggingChange={(on) => setDragging(on ? 'row' : null)}
                  />

                  {/* 下方只剩数据预览（不再有页签）：标题 + 行数，然后就是表 */}
                  <section className="cwork__output" style={{ height: outputHeight }}>
                    <div className="cwork__output-head">
                      <span className="cwork__output-title">数据预览</span>
                      {previewData && (
                        <span className="cwork__output-meta">
                          前 {previewData.rows.length} 行 · 上限 {previewLimit} 行
                          {previewData.run.status === 'truncated' ? '（已截断）' : ''}
                        </span>
                      )}
                      <Select
                        value={String(previewLimit)}
                        options={PREVIEW_LIMIT_OPTIONS}
                        onChange={(v) => setPreviewLimit(Number(v))}
                        ariaLabel="预览行数"
                        size="sm"
                      />
                    </div>

                    {previewing && <p className="empty-hint">正在预览…</p>}
                    {!previewing && !previewData && previewError === null && (
                      // 一句话就够（用户："这俩都太复杂了，就写一个待运行预览"）：点哪个按钮
                      // 自己会说明，不必在这儿复述一遍
                      <p className="empty-hint">待运行预览</p>
                    )}
                    {previewError && <p className="aerror">{previewError}</p>}
                    {previewIssues.length > 0 && (
                      <div className="aissues">
                        <div className="aissues__title">这段 SQL 还不能跑</div>
                        <ul>
                          {previewIssues.map((issue) => (
                            <li key={`${issue.target}-${issue.code}`}>
                              <code>{issue.target}</code>
                              {issue.message}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {previewData && (
                      <DataPreviewTable
                        columns={previewTable.columns}
                        rows={previewTable.rows}
                        emptyText="无数据"
                        wrapClassName="cwork__preview-wrap"
                        tableClassName="cwork__preview-table"
                      />
                    )}
                  </section>
                </div>

                {/* 右列：输出字段（改名字/去掉列都在这里）。宽度同样可拖。 */}
                <Splitter
                  axis="col"
                  className="cwork__colsplit"
                  value={fieldsWidth}
                  onChange={setFieldsWidthClamped}
                  min={FIELDS_MIN_W}
                  homeValue={FIELDS_DEFAULT_W * 2}
                  step={COL_STEP_W}
                  ariaValueMax={fieldsMax}
                  label="调整输出字段列宽度"
                  title="拖动调整宽度（也可用 ← →）"
                  onDraggingChange={(on) => setDragging(on ? 'colFields' : null)}
                />
                <CompositeOutputFieldsPanel
                  style={{ flex: `0 0 ${fieldsWidth}px` }}
                  fields={visibleOutputFields}
                  filterLabel={activeSourceLabel}
                  onClearFilter={() => setActiveSourceId(null)}
                  error={outputFieldNote}
                  /**
                   * 空着的那一格说什么，看**跑没跑过**（用户截图："已经有运行结果的，但是没有
                   * 来自某个表的字段的时候，你是不是应该显示无字段，而不是待运行预览嘞"）：
                   * - 还没跑过预览 / 改了定义作废了 → 「待运行预览」（那时候确实不知道有什么列）；
                   * - 跑过了，只是这一格（选了某张卡之后）**没有来自它的列** → 「无字段」。
                   *   那种情况下"待运行预览"是假话：预览就在下面摆着。
                   */
                  emptyHint={previewColumns.length > 0 ? '无字段' : '待运行预览'}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── 2. 预览与字段：与文件 / 粘贴 / 插件来源**同一页**（左字段、右数据预览）。
              复合在这里没有自己的东西：SQL 与关联都在上一步，这页只是"再看一眼要落的
              数据长什么样、字段名对不对"。 */}
      {step === 2 && (
        <div className="file-import-dialog__body">
          {previewing && <p className="empty-hint">正在预览…</p>}
          {previewError && <p className="aerror">{previewError}</p>}
          {previewIssues.length > 0 && (
            <div className="aissues">
              <div className="aissues__title">这段 SQL 还不能跑</div>
              <ul>
                {previewIssues.map((issue) => (
                  <li key={`${issue.target}-${issue.code}`}>
                    <code>{issue.target}</code>
                    {issue.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {previewData && (
            <ImportPreviewStep
              sourceName={name.trim() || '复合数据集'}
              meta={`预览前 ${previewData.rows.length} 行 · ${step2Schema.length} 列`}
              schema={step2Schema}
              rows={step2Rows}
              onEditFormat={setFormatOrdinal}
            />
          )}
        </div>
      )}

      {/* ── 3. 确认：与另外四个来源**同一页**（`.wizard__summary` 的摘要行 + 同一个名称输入框）。
          版式在 `CompositeSummaryStep` 里（2026-10-22 拆出），这里只把要展示的数算好。 */}
      {step === 3 && (
        <CompositeSummaryStep
          name={name}
          onNameChange={setName}
          sources={ordered.map((s, i) => ({
            versionId: s.versionId,
            alias: aliases[i],
            datasetName: s.datasetName,
            versionLabel: s.versionLabel,
          }))}
          scale={
            previewData
              ? `${previewData.rows.length.toLocaleString()} 行 · ${step2Schema.length} 列`
              : null
          }
          outputFieldCount={previewColumns.length}
          renamed={fieldEditCounts.renamed}
          dropped={fieldEditCounts.dropped}
          addedToProject={Boolean(projectId)}
          warning={runWarning}
        />
      )}

      {/* 第二步的字段格式编辑器：与文件 / 粘贴 / 插件来源**同一个组件**。
          类型在这里改不了（产物的类型由那段 SQL 决定），所以锁住类型那一栏。 */}
      {formatOrdinal != null && step2Schema[formatOrdinal] && (
        <FieldFormatDialog
          field={step2Schema[formatOrdinal]}
          /* 这一页的类型由那段 SQL 决定：锁住，不给「改名称与类型」的入口 */
          lockDtype
          sampleValue={firstNonNullValue(step2Rows, step2Schema[formatOrdinal].name)}
          onSave={(v) => {
            // 这个编辑器在这一页**只管显示格式**：类型由那段 SQL 决定（所以锁住了），
            // 改名在第一步的「输出字段」那一栏（与另外四个来源的分工一致）。
            const column = previewColumns[formatOrdinal]?.name
            if (column) {
              setOutputDisplays((prev) => ({
                ...prev,
                [mode]: {
                  ...prev[mode],
                  [column]: {
                    ...displayConfigOf(v),
                  },
                },
              }))
            }
            setFormatOrdinal(null)
          }}
          onCancel={() => setFormatOrdinal(null)}
        />
      )}

      {/* 最后一页点「导入」→ 先把名称 / 来源 / 规模摊出来核对一遍（五个来源同一张卡） */}
      {confirmOpen && (
        <ImportConfirmDialog
          name={name}
          sources={ordered.map((s, i) => `${aliases[i]} → ${s.datasetName} · ${s.versionLabel}`)}
          scale={
            previewData
              ? `${previewData.rows.length.toLocaleString()} 行 · ${step2Schema.length} 列`
              : '还没有预览规模'
          }
          busy={submitting}
          error={error}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => void confirmCreate()}
        />
      )}

      {showGeneratedSql && (
        <GeneratedSqlDialog sql={built.sql} onClose={() => setShowGeneratedSql(false)} />
      )}

      {/* 换主表的确认（点卡片徽章时）：换主表 = 重连，已配的关联会没 */}
      {primarySwapTo !== null && (
        <ConfirmDialog
          title="切换主表"
          message={
            <>
              确认切换「
              <strong>
                {ordered.find((s) => s.versionId === primarySwapTo)?.datasetName ?? ''}
              </strong>
              」为主表吗？将失去所有已配置的关联关系。
            </>
          }
          confirmLabel="切换"
          danger
          onClose={() => setPrimarySwapTo(null)}
          onConfirm={() => makePrimary(primarySwapTo)}
        />
      )}

      {/* 关联配置弹窗（点画布上的卡片打开）：一张表挂到哪张表 + 哪些表挂在它下面 */}
      {relationTable && (
        <TableRelationDialog
          table={relationTable}
          tables={relationTables}
          joins={joins}
          onChange={(next) => setJoinEdits(byVersionId(next))}
          onClose={() => setRelationFor(null)}
        />
      )}

      {/* 两个列表弹窗（筛选 / 新建字段）：几何与「查看 SQL」同一个框，见 css 里那对 token */}
      {listDialog !== null && (
        <FragmentListDialog
          key={listDialog}
          kind={listDialog}
          fragments={fragments}
          sources={visualSources}
          sql={sql}
          joins={joins}
          rules={fieldRules}
          onChange={setFragments}
          onClose={() => setListDialog(null)}
        />
      )}

      <div className="file-import-dialog__footer">
        {step > 1 && !runWarning && (
          <Button variant="secondary" onClick={() => setStep((s) => s - 1)} disabled={submitting}>
            上一步
          </Button>
        )}
        {/* 核对卡开着的时候报错就显示在卡上（见 ImportConfirmDialog 的 error），
            免得同一句话在页面和卡上各出现一次。 */}
        {error && !confirmOpen && <p className="modal-form__error">{error}</p>}
        {step === 1 && (
          <Button
            variant="primary"
            disabled={!configReady || outputError !== null}
            onClick={() => setStep(2)}
            title={
              !configReady
                ? mode === 'visual'
                  ? (visualBlocker ?? '还没有数据源')
                  : '需要名称，以及一段引用到数据集的 SQL'
                : (outputError?.text ?? undefined)
            }
          >
            下一步
          </Button>
        )}
        {step === 2 && (
          <Button variant="primary" disabled={!canMoveToConfirm} onClick={() => setStep(3)}>
            下一步
          </Button>
        )}
        {step === 3 &&
          (runWarning && createdRef.current ? (
            <Button variant="primary" onClick={() => onCreated(createdRef.current!)}>
              去这份数据集
            </Button>
          ) : (
            <Button variant="primary" disabled={submitting} onClick={() => setConfirmOpen(true)}>
              导入
            </Button>
          ))}
      </div>
    </div>
  )
}
