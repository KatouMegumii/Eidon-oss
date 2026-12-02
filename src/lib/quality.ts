/**
 * 一等的「数据不完整」标记（P5）。
 *
 * 为什么要有这一层：数据不完整有好几个来源——查询撞上我们的行数上限、**数据源**自己
 * 截断过、Profile 没覆盖全部字段。以前它们各说各话（报表导入弹窗里一个临时图标、
 * VersionProfile 里一堆只存在于后端、界面上看不见的 `warnings`），用户看到的是"一份
 * 完整的数据"。现在只有一个形状（`QualityNote`）和一句统一的话：有标记就不是完整结果。
 *
 * 代码值与 Rust `QualityCode` 一一对应（snake_case）。
 */

export type QualityCode =
  /** 结果被我们的行数上限截断（本次查询）。 */
  | 'row_limit'
  /** 数据源按自身上限截断（来源快照的 `source_truncated`）——导入时就已经少了行。 */
  | 'source_limit'
  /** Profile 没能覆盖全部字段（如某个字段在数据文件里不存在）。 */
  | 'profile_incomplete'

export interface QualityNote {
  code: QualityCode
  message: string
}

/** 角标短文案：一眼能看出"哪一类不完整"。 */
export const QUALITY_LABELS: Record<QualityCode, string> = {
  row_limit: '结果已截断',
  source_limit: '数据源已截断',
  profile_incomplete: 'Profile 不完整',
}

/** 未知代码的兜底文案（后端新增代码时不至于显示成空白）。 */
export const QUALITY_FALLBACK_LABEL = '数据不完整'

/** 角标文案：单一代码用它的名字，多种混在一起就说"数据不完整"。 */
export function qualityLabel(notes: QualityNote[]): string {
  const codes = new Set(notes.map((n) => n.code))
  if (codes.size !== 1) return QUALITY_FALLBACK_LABEL
  const code = notes[0]?.code as QualityCode | undefined
  return (code && QUALITY_LABELS[code]) || QUALITY_FALLBACK_LABEL
}

/** 完整文案：所有说明一行一条（给 title / 详情用）。 */
export function qualityDetail(notes: QualityNote[]): string {
  return notes.map((n) => n.message).join('\n')
}

/** 数据源截断：源端不给被砍掉的行数，所以不编造数字。 */
export function sourceLimitNote(): QualityNote {
  return {
    code: 'source_limit',
    message: '数据源按自身上限截断，该数据集不是全量数据',
  }
}

/**
 * 一个版本层面的质量标记：数据源截断（持久化在来源快照里）+
 * Profile 不完整（profile 时才知道）。两者都成立时都要说。
 */
export function versionQualityNotes(
  source: { source_truncated?: boolean } | null | undefined,
  profile: { quality?: QualityNote[] } | null | undefined,
): QualityNote[] {
  const notes: QualityNote[] = []
  if (source?.source_truncated) notes.push(sourceLimitNote())
  if (profile?.quality?.length) notes.push(...profile.quality)
  return notes
}
