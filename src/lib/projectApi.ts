import { invoke } from './invoke'

export interface Project {
  id: string
  name: string
  description: string
  created_at: string
  updated_at: string
  last_opened_at: string | null
}

export const projectApi = {
  create: (name: string, description: string) =>
    invoke<Project>('create_project', { args: { name, description } }),

  list: () => invoke<Project[]>('list_projects'),

  open: (id: string) => invoke<Project>('open_project', { id }),

  rename: (id: string, name: string) => invoke<Project>('rename_project', { args: { id, name } }),

  delete: (id: string) => invoke<void>('delete_project', { id }),
}
