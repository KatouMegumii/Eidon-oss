import { invoke } from './invoke'
import type { QueryPlan } from './queryPlan'
import type { ImportJob } from './importJobApi'

/**
 * 模型（加工）API（手册 §4A G1）。
 *
 * 心智：模型 = 一段 SELECT 的一等公民实体。它和 QueryPlan 的分工是——
 * QueryPlan 答"**看什么**"（一次分析的取数），Model 答"**怎么加工**"
 * （一次变换，产物是**新的 DatasetVersion**）。
 *
 * 与分析的 SQL 作者面共用同一套约定：`source_version_ids` 的顺序就是 SQL 里
 * `v1`/`v2`… 的顺序（多表 join 靠它）。**SQL 正文由后端只读守卫把关**，
 * 前端不提交文件路径、不提交任意 SQL 执行。
 */
export type ModelKind = 'query' | 'sql'

/** 最近一次运行的状态（没跑过是 `null`）。 */
export type ModelRunStatus = 'running' | 'succeeded' | 'failed'

export interface ModelLastRun {
  status: ModelRunStatus
  /** 失败原因（面向用户的中文说明）；成功或运行中为 `null`。 */
  error: string | null
  at: string
}

/**
 * 输出字段投影的一项（§4A G2 Stage 2）：产物里的这一列**从内层 SQL 的哪一列来、叫什么**。
 *
 * `visible: false` = 这一列不要（中间过程的辅助列、join 出来的重复列都不该出现在
 * 别人要用的数据集里）。`source` 是内层 SQL 产出的列名，`name` 是输出名。
 */
export interface ModelOutputField {
  source: string
  name: string
  visible: boolean
  /**
   * 这一列被用户配过的**显示格式**（第二步的 FormatEditor）；`undefined` = 没配过。
   *
   * "没配过"与"配成默认值"是两件事：没配过时由后端按「继承来源列 → dtype 默认」来定。
   */
  display?: FieldDisplayConfig | null
}

/** 一列的显示格式（与后端 `domain::model::FieldDisplayConfig` 一一对应）。 */
export interface FieldDisplayConfig {
  display_format: 'plain' | 'thousands' | 'percent' | 'scientific'
  display_decimals: number
  display_thousands: boolean
  null_display: string
  display_align: 'auto' | 'left' | 'center' | 'right'
  display_valign: 'top' | 'center' | 'bottom'
  display_max_len: number
  display_prefix: string
  display_suffix: string
  display_wrap: boolean
  display_unit: string
  display_negative: string
  display_date_format: string
  display_boolean_style: string
  display_boolean_true: string
  display_boolean_false: string
  display_as_text: boolean
}

/** 一列的来源（界面「来源」列）：`别名.列`；没标出来就不显示这一条。 */
export interface OutputOrigin {
  /** 内层 SQL 产出的列名（**投影改名之前**的名字）。 */
  name: string
  origin: { alias: string; column: string }
}

export interface ModelDefinition {
  kind: ModelKind
  /** `kind === 'sql'` 时的 SQL 正文。 */
  sql?: string | null
  /** `kind === 'query'` 时的结构化配置。 */
  plan?: QueryPlan | null
  /** 输出字段投影（改名/隐藏）。`null`/缺省 = 不投影，SQL 原样执行。 */
  output?: ModelOutputField[] | null
}

export interface Model {
  id: string
  /** 挂在哪份数据上；产物也是这个数据集的新版本。 */
  dataset_id: string
  name: string
  definition: ModelDefinition
  /** 定义引用的版本——血缘的来源端。 */
  source_version_ids: string[]
  /** SQL 里能引用的表名，与 `source_version_ids` 按下标对齐（空 = 默认 `v1`、`v2`…）。 */
  source_aliases: string[]
  /** 最近一次运行物化出来的版本（没跑过/失败为 `null`）。 */
  produced_version_id: string | null
  last_run: ModelLastRun | null
  created_at: string
  updated_at: string
}

/** 新建/更新时提交的定义（`id` 缺省 = 新建）。 */
export interface SaveModelInput {
  id?: string | null
  dataset_id: string
  name: string
  definition: ModelDefinition
  source_version_ids: string[]
  /** SQL 里要用的表名（与 `source_version_ids` 按下标对齐；空 = 默认 v1、v2…）。 */
  source_aliases: string[]
  /** 输出字段投影（改名/隐藏列；不传 = 不投影）。可视化模型不接受它。 */
  output?: ModelOutputField[] | null
}

/** 一次运行：后台任务 + 要物化成的版本 id。 */
export interface ModelRunHandle {
  job: ImportJob
  version_id: string
}

/** 建复合数据集的入参（数据来源 = 别的数据集的版本）。 */
export interface CreateCompositeInput {
  /** 新数据集的名字（也是定义名的默认值）。 */
  name: string
  /** 定义名（缺省与数据集同名）。 */
  model_name?: string | null
  /** 建完引用到哪个项目（缺省 = 只建工作区数据集）。 */
  project_id?: string | null
  /** 自定义 SQL（单条只读 SELECT；表名 = 数据集名或 `名字_vN`）。 */
  sql: string
  /** 来源版本（顺序 = SQL 里表名的顺序）。 */
  source_version_ids: string[]
  /** SQL 里要用的表名（默认取数据集名）。 */
  source_aliases: string[]
  /** 输出字段投影（改名/隐藏列；不传 = 不投影，SQL 原样执行）。 */
  output?: ModelOutputField[] | null
}

/** 一个复合数据集：新建的数据集 + 它的定义。 */
export interface CompositeDataset {
  dataset: { id: string; name: string }
  model: Model
}

export const modelApi = {
  /** 某个数据集下的模型（最近改动的在前）。 */
  listForDataset: (datasetId: string): Promise<Model[]> =>
    invoke<Model[]>('list_models', { dataset_id: datasetId }),

  save: (input: SaveModelInput): Promise<Model> => invoke<Model>('save_model', { input }),

  remove: (modelId: string): Promise<boolean> =>
    invoke<boolean>('delete_model', { model_id: modelId }),

  /** 运行加工：后端起后台任务（进度/取消在任务中心），产物是一个新的数据集版本。 */
  run: (modelId: string): Promise<ModelRunHandle> =>
    invoke<ModelRunHandle>('run_model', { model_id: modelId }),

  /**
   * 建一个**复合数据集**：数据不是导进来的，而是由别的数据集的版本算出来的。
   *
   * 一个命令而不是"前端先建数据集再存定义"：中途失败会留下一份既没有定义也没有版本的
   * 空数据集（后端会保证不留半成品）。
   */
  createComposite: (input: CreateCompositeInput): Promise<CompositeDataset> =>
    invoke<CompositeDataset>('create_composite_dataset', { args: input }),

  /**
   * 读一段（内层）SQL 的**输出列来源**：`别名.列`。
   *
   * 纯文本扫描，不执行 SQL。判不出来的列（表达式、`*`、说不清是哪张表的裸列名）不会
   * 出现在结果里——界面按列名查不到就显示「—」，**不猜**。
   */
  /**
   * 这些输出列**能从来源列继承到什么显示格式**（复合数据集第二步用）。
   *
   * 与物化时同一份解析（看来源版本已落库的 `dataset_fields`）；用户自己配过的那些由前端
   * 覆盖在这一层之上，所以"第二步看到的 = 落库的"。
   */
  outputDisplays: (
    sql: string,
    sourceVersionIds: string[],
    sourceAliases: string[],
  ): Promise<Record<string, FieldDisplayConfig>> =>
    invoke<Record<string, FieldDisplayConfig>>('resolve_output_displays', {
      sql,
      source_version_ids: sourceVersionIds,
      source_aliases: sourceAliases,
    }),

  outputOrigins: (sql: string, sourceAliases: string[]): Promise<OutputOrigin[]> =>
    invoke<OutputOrigin[]>('model_output_origins', {
      sql,
      source_aliases: sourceAliases.length > 0 ? sourceAliases : null,
    }),
}

/**
 * 一个可以当来源的版本（跨数据集 join 的价值就在这份清单里）。
 *
 * 2026-09-22：原来它住在 `components/model/ModelSourcePicker.tsx` 里，而那个**组件**
 * （勾选 + 标 `v1`/`v2` 的来源选择器）唯一的调用方是同样没人用的 `ModelEditorDialog` ——
 * 两个一起删掉，只把类型挪到这里（`CompositeSourcePicker` 与 `useWorkspaceModelSources` 在用）。
 */
export interface ModelSourceOption {
  versionId: string
  datasetName: string
  versionLabel: string
  /**
   * 这份版本属于哪份数据集（选择数据源时按它去重）。
   *
   * 三个字段都是**可选**的：加工编辑器那条路只传前三样就能用；拿不到时
   * `groupModelSources` 按名字分组、按标签里的版本号定"最新"，不做猜测。
   */
  datasetId?: string
  /** 版本号（`v3` → 3）。 */
  versionNum?: number
  /** 是不是这份数据集的最新 ready 版本（加进来时默认用它）。 */
  latest?: boolean
}
