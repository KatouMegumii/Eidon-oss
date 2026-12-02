import type { Project } from './projectApi'
import { invoke } from './invoke'

/** 项目导出结果（一个 `.eidon-project` zip）。 */
export interface ProjectExportSummary {
  path: string
  bytes: number
  datasets: number
  include_data: boolean
}

/** 项目导入结果；`missing_dataset_ids` = 包里没带、工作区也没有的数据集引用。 */
export interface ProjectImportSummary {
  project: Project
  pages: number
  sessions: number
  datasets_imported: number
  missing_dataset_ids: string[]
}

export const projectTransferApi = {
  exportProject: (
    projectId: string,
    path: string,
    includeData: boolean,
  ): Promise<ProjectExportSummary> =>
    invoke<ProjectExportSummary>('export_project', {
      project_id: projectId,
      path,
      include_data: includeData,
    }),

  importProject: (path: string): Promise<ProjectImportSummary> =>
    invoke<ProjectImportSummary>('import_project', { path }),
}
