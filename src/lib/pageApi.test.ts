import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./invoke', () => ({ invoke: vi.fn() }))

import { invoke } from './invoke'
import { pageApi } from './pageApi'

const mockInvoke = vi.mocked(invoke)

beforeEach(() => {
  vi.clearAllMocks()
  mockInvoke.mockResolvedValue(undefined as never)
})

/**
 * IPC 契约：命令名 + **参数键名**。
 *
 * 为什么值得单独钉住：这一层出错只会在真机上炸（单测都 mock 掉 api），而且症状是
 * 一句纯英文的框架报错。踩过一次——`list_pages` 少了 `rename_all = "snake_case"`，
 * Tauri 按默认的 camelCase 去找 `projectId`，于是页面一打开就是
 * `command list_pages missing required key projectId`。
 *
 * 本仓约定：Rust 命令参数用 snake_case，命令上加
 * `#[tauri::command(rename_all = "snake_case")]`（见 `src-tauri/src/commands/*.rs`），
 * 前端就按 snake_case 传键。
 */
describe('pageApi · IPC 契约', () => {
  it('create：`args` 里的字段是 snake_case', async () => {
    await pageApi.create('p1')
    expect(mockInvoke).toHaveBeenCalledWith('create_page', {
      args: { project_id: 'p1', name: null },
    })
    await pageApi.create('p1', '  经营看板  ')
    expect(mockInvoke).toHaveBeenLastCalledWith('create_page', {
      args: { project_id: 'p1', name: '经营看板' }, // 前后空白去掉
    })
  })

  it('list：project_id（不是 projectId）', async () => {
    await pageApi.list('p1')
    expect(mockInvoke).toHaveBeenCalledWith('list_pages', { project_id: 'p1' })
  })

  it('rename / remove', async () => {
    await pageApi.rename('pg1', '经营看板')
    expect(mockInvoke).toHaveBeenCalledWith('rename_page', {
      args: { id: 'pg1', name: '经营看板' },
    })
    await pageApi.remove('pg1')
    expect(mockInvoke).toHaveBeenCalledWith('delete_page', { id: 'pg1' })
  })

  it('reveal：page_id（在 Finder 中显示那个库文件）', async () => {
    await pageApi.reveal('pg1')
    expect(mockInvoke).toHaveBeenCalledWith('page_reveal', { page_id: 'pg1' })
  })
})
