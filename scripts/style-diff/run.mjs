/**
 * `pnpm style:diff`：工作区 vs 某个提交的 computed style 逐元素比对（视觉回归，人工触发）。
 *
 *   pnpm style:diff                    # 未提交改动 vs HEAD
 *   pnpm style:diff --base HEAD~1      # 刚提交完：上一次提交 vs 现在
 *   pnpm style:diff --only /datasets --only /chat   # 只跑这几条路由
 *   pnpm style:diff --no-pseudo        # 跳过 :hover / :focus 强制（快很多，但状态样式不比）
 *   pnpm style:diff --keep             # 结束后保留基线 worktree（排查用）
 *   pnpm style:diff --workers 1        # 每边并行页数（默认 3）；怀疑并行带来抖动时用 1 复核
 *
 * 做法：把 base 提交检出到临时 git worktree（node_modules 软链到本仓库），
 * 两边各起一个 e2e mock 的 Vite（`vite.e2e.config.ts`，端口 4180 / 4181），用同一套场景采快照再比。
 * 报告：控制台 + `test-results/style-diff/report.html`（有差异的状态附左右截图）。
 * 退出码：0 无差异，1 有差异，2 场景表过期或运行出错。
 *
 * 它回答"样式**有没有**变、变在哪"，不回答"变得对不对"——改动是有意的，照样要人看一眼。
 * 不比文字内容和 SVG 内部；不进 CI（有意改 UI 很频繁，且 Linux 与 macOS 字体不同）。
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'
import { compare, formatText, writeHtml } from './compare.mjs'
import { snapshot } from './snapshot.mjs'

const REPO = resolve(import.meta.dirname, '../..')
const OUT = join(REPO, 'test-results/style-diff')
const PORT = 4180 // 基线 4180，当前 4181

function parseArgs(argv) {
  const o = { base: 'HEAD', pseudo: true, only: [], keep: false, workers: 3 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--base') o.base = argv[++i]
    else if (a === '--no-pseudo') o.pseudo = false
    else if (a === '--workers') o.workers = Math.max(1, Number(argv[++i]) || 1)
    else if (a === '--only') o.only.push(...argv[++i].split(','))
    else if (a === '--keep') o.keep = true
    else throw new Error(`未知参数：${a}`)
  }
  return o
}

const git = (...args) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8' }).trim()

/** 起一个 e2e mock 的 Vite，跑 fn，再关掉。 */
async function withServer(root, cacheDir, port, fn) {
  const server = await createServer({
    configFile: join(root, 'vite.e2e.config.ts'),
    root,
    cacheDir,
    logLevel: 'error',
    // 基线 worktree 的 node_modules 是软链，依赖解析到真实路径（本仓库下），要放行
    server: { host: '127.0.0.1', port, strictPort: true, fs: { allow: [root, REPO] } },
  })
  await server.listen()
  try {
    return await fn(`http://127.0.0.1:${port}`)
  } finally {
    await server.close()
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const sha = git('rev-parse', '--verify', `${opts.base}^{commit}`)
  const baseRef = `${opts.base} (${sha.slice(0, 8)})`
  try {
    git('diff', '--quiet', sha, '--', 'pnpm-lock.yaml')
  } catch {
    console.warn(
      `⚠ pnpm-lock.yaml 与 ${opts.base} 不同：基线也用当前 node_modules 跑，依赖变化引起的差异不准`,
    )
  }

  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(OUT, { recursive: true })
  // realpath：macOS 的 tmpdir 在 /var（→ /private/var 的软链），Vite 的 root 与解析出的 id 对不上会找不到入口
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'eidon-style-diff-')))
  let cleaned = false
  const cleanup = () => {
    if (cleaned || opts.keep) return
    cleaned = true
    try {
      execFileSync('git', ['worktree', 'remove', '--force', dir], { cwd: REPO, stdio: 'ignore' })
    } catch {
      rmSync(dir, { recursive: true, force: true })
      execFileSync('git', ['worktree', 'prune'], { cwd: REPO, stdio: 'ignore' })
    }
  }
  process.on('SIGINT', () => {
    cleanup()
    process.exit(130)
  })

  const t0 = Date.now()
  try {
    git('worktree', 'add', '--detach', '--quiet', dir, sha)
    symlinkSync(join(REPO, 'node_modules'), join(dir, 'node_modules'), 'dir')
    const common = { pseudo: opts.pseudo, only: opts.only, workers: opts.workers }

    console.log(`基线 ${baseRef} vs 当前工作区（各 ${opts.workers} 路并行）`)
    // 两边同时跑：端口不同、Vite 预构建缓存目录也不同，互不干扰。
    // 当前这边也不能用 `.vite`：那是开发服务器的缓存，被 mock 配置重新预构建后，
    // 正在跑的 `pnpm tauri dev` 会回 504 Outdated Optimize Dep（踩过：/datasets 打不开）
    const [base, cur] = await Promise.all([
      withServer(dir, join(REPO, 'node_modules/.vite-style-diff'), PORT, (baseURL) =>
        snapshot({
          ...common,
          baseURL,
          shotsDir: join(OUT, 'base'),
          log: (s) => console.log(`  基线  ${s}`),
        }),
      ),
      withServer(REPO, join(REPO, 'node_modules/.vite-style-diff-current'), PORT + 1, (baseURL) =>
        snapshot({
          ...common,
          baseURL,
          shotsDir: join(OUT, 'current'),
          log: (s) => console.log(`  当前  ${s}`),
        }),
      ),
    ])

    for (const [name, run] of [
      ['基线', base],
      ['当前工作区', cur],
    ]) {
      // 没有一个状态挂上 #root = 应用没起来（入口 404 之类），整份快照不可比。
      // 只看"都报错"不行：`--only` 只跑一个本来就会抛错的页面时也会"每个状态都报错"（踩过）
      const names = Object.keys(run.states)
      if (names.length && names.every((s) => !run.states[s].mounted)) {
        const first = Object.values(run.errors).flat().slice(0, 10)
        console.error(
          `\n✗ ${name}应用没有挂载（#root 为空）：\n  ${first.join('\n  ') || '（无报错）'}`,
        )
        return 2
      }
    }

    const r = compare(base, cur)
    console.log('')
    console.log(formatText(r, { states: Object.keys(cur.states).length }))
    const report = join(OUT, 'report.html')
    writeHtml(report, r, { base, cur, baseRef })
    console.log(`\n${((Date.now() - t0) / 1000).toFixed(0)}s · 报告：${report}`)
    if (opts.keep) console.log(`基线 worktree 保留在 ${dir}（用完 git worktree remove --force 它）`)

    if (r.stale.length) {
      console.error(
        `\n✗ 场景表过期：两边都找不到这些点击目标，改 scripts/style-diff/scenarios.mjs\n  ${r.stale.join('\n  ')}`,
      )
      return 2
    }
    if (r.clean) console.log('✓ 无样式差异')
    return r.clean ? 0 : 1
  } finally {
    cleanup()
  }
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e)
    process.exit(2)
  },
)
