import { invoke } from './invoke'

export type JobStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'

export interface ImportJob {
  id: string
  dataset_id: string
  version_id: string
  source_kind: string
  status: JobStatus
  progress: number
  current_step: string | null
  rows_processed: number
  total_rows: number | null
  error_code: string | null
  error_message: string | null
  created_at: string
  started_at: string | null
  finished_at: string | null
  cancelled_at: string | null
  warnings?: string[]
}

/** An import job joined with its dataset name, for the history/task-center. */
export interface ImportJobWithDataset extends ImportJob {
  dataset_name: string
  /**
   * Project context for the job's dataset (workspace model, Step 5):
   * names of the projects currently referencing the dataset. Not an
   * ownership claim — a job may outlive any single project reference.
   */
  project_context?: string[]
}

export interface JobProgressEvent {
  job_id: string
  progress: number
  current_step: string
  rows_processed: number
}

export interface JobTerminalEvent {
  job_id: string
  status: string
  error_code: string | null
  error_message: string | null
  rows_processed: number
  warnings?: string[]
}

export const importJobApi = {
  start: (datasetId: string, versionId: string, sourceKind: string) =>
    invoke<ImportJob>('start_import_job', {
      args: { dataset_id: datasetId, version_id: versionId, source_kind: sourceKind },
    }),

  cancel: (id: string) => invoke<ImportJob>('cancel_import_job', { id }),

  list: (datasetId: string) => invoke<ImportJob[]>('list_import_jobs', { dataset_id: datasetId }),

  listForProject: (projectId: string, limit = 50) =>
    invoke<ImportJobWithDataset[]>('list_project_import_jobs', {
      project_id: projectId,
      limit,
    }),

  /** Workspace-wide job list for the global task center (newest first). */
  listAll: (limit = 50) => invoke<ImportJobWithDataset[]>('list_all_import_jobs', { limit }),

  get: (id: string) => invoke<ImportJob>('get_import_job', { id }),
}
