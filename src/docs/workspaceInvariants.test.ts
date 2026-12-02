import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 工作区不变量（2026-11-17，Step 01–09）。
 *
 * 这些规则**看不出来坏了**：删除退化成 `remove_dir_all`、列表退回全量重放、
 * 快照不再保留 7 份 —— 测试还是绿的，数据却已经开始丢 / 慢。所以按源码扫描钉住：
 *
 * 1. 项目 / 页面 / 对话的删除**只能**经 `services::trash`，不许直接 `remove_dir_all` / `remove_file`；
 * 2. 会话列表走索引对账（`reconcile_index`），不再自己扫目录重放整份 JSONL；
 * 3. 启动快照保留 7 份且只认自己的目录名；
 * 4. 工作区启动不再静默回退（`bootstrap_at` 里没有 "falling back to discovery"）。
 *
 * 反向验证：把 `project.rs` 的 `trash::put_project` 换成 `fs::remove_dir_all`、
 * 把 `list` 里的 `reconcile_index` 删掉 → 都会红。
 */

const ROOT = process.cwd()
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

/** 去掉 `#[cfg(test)] mod tests {}`，只看生产代码。 */
function withoutTests(source: string): string {
  const at = source.indexOf('#[cfg(test)]')
  return at === -1 ? source : source.slice(0, at)
}

describe('工作区 · 删除只进回收站', () => {
  it('删项目走 trash::put_project，不再直接 remove_dir_all', () => {
    const src = withoutTests(read('src-tauri/src/services/project.rs'))
    expect(src).toContain('trash::put_project')
    expect(src).not.toMatch(/remove_dir_all\(&dir\)/)
  })

  it('删页面 / 删对话都走 trash', () => {
    const pages = withoutTests(read('src-tauri/src/services/page_store.rs'))
    expect(pages).toContain('trash::put_page')
    const sessions = withoutTests(read('src-tauri/src/services/session_store.rs'))
    expect(sessions).toContain('trash::put_session')
  })

  it('回收站条目带 entry.json 版本号；格式只增不改', () => {
    const domain = read('src-tauri/src/domain/trash.rs')
    expect(domain).toContain('ENTRY_SCHEMA_VERSION')
    expect(domain).toContain('ENTRY_FILE')
    const svc = read('src-tauri/src/services/trash.rs')
    // 读到更大的版本必须拒绝，而不是猜着恢复
    expect(svc).toMatch(/entry\.schema_version\s*>\s*ENTRY_SCHEMA_VERSION/)
  })
})

describe('工作区 · 列表走索引', () => {
  it('会话列表先对账再查索引（不再自己扫目录）', () => {
    const src = withoutTests(read('src-tauri/src/services/session_store.rs'))
    const listBody = src.slice(
      src.indexOf('pub fn list('),
      src.indexOf('pub fn ', src.indexOf('pub fn list(') + 10),
    )
    expect(listBody).toContain('reconcile_index')
    expect(listBody).toContain('SqliteSessionIndexRepo')
  })

  it('页面列表同样先对账', () => {
    const src = withoutTests(read('src-tauri/src/services/page_store.rs'))
    const listBody = src.slice(src.indexOf('pub fn list('), src.indexOf('pub fn lookup('))
    expect(listBody).toContain('reconcile_project')
  })
})

describe('工作区 · 启动快照与启动安全', () => {
  it('快照只保留 7 份，且只认自己的目录名', () => {
    const src = read('src-tauri/src/services/workspace_backup.rs')
    expect(src).toContain('pub const KEEP_SNAPSHOTS: usize = 7')
    expect(src).toContain('is_snapshot_name')
    expect(src).toContain('prune(&dir, KEEP_SNAPSHOTS)')
  })

  it('配置的工作区打不开时不再悄悄回退到默认目录', () => {
    const src = withoutTests(read('src-tauri/src/services/workspace.rs'))
    expect(src).not.toContain('falling back to discovery')
    expect(src).toContain('上次打开的工作区不见了')
  })

  it('启动失败走原生恢复对话框，不再 panic', () => {
    const lib = read('src-tauri/src/lib.rs')
    expect(lib).toContain('startup::bootstrap_or_recover')
    const startup = read('src-tauri/src/startup.rs')
    expect(startup).toContain('pick_folder')
  })
})
