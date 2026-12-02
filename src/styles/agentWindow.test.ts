import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 对话界面的**形态不变量**，用 CSS 断言钉住（jsdom 不加载样式表，组件测试看不见几何）。
 *
 * 历史：这份文件原来钉的是"浮球贴在侧栏左下 / 浮窗非模态贴右 / 从左侧滑入"。
 * 用户 2026-10-19 定"会话不要弹窗，直接在主视区显示"之后，浮球与浮窗整个退场，
 * 那些断言的主语已经不存在 —— 换成钉**它现在是一页**这件事。
 *
 * 这些都是"改一行就静默跑偏"的东西：
 *   ① 它是页面：不定位、不铺满视口（`position: fixed` 会让它变成贴在内容上的浮层）；
 *   ② 底色透明：继承主视区，不然又变成"框起来的一块"（用户点名过）；
 *   ③ 没有遮罩层；
 *   ④ reduced-motion 下对话区的动画都停住。
 */
const css = readFileSync(resolve(process.cwd(), 'src/products/agent/ai-chat.css'), 'utf8')
const tokens = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8')
/* 菜单行已经收口到 `controls.css` 的 `.sel__*`（Select 与两个 picker 共用一份） */
const controls = readFileSync(resolve(process.cwd(), 'src/styles/controls.css'), 'utf8')

function sel(selector: string): string {
  const i = controls.indexOf(`\n${selector}`)
  expect(i, `找不到规则（controls.css）：${selector}`).toBeGreaterThan(-1)
  return controls.slice(i + 1, controls.indexOf('}', i) + 1)
}

function block(selector: string): string {
  const i = css.indexOf(`\n${selector}`)
  expect(i, `找不到规则：${selector}`).toBeGreaterThan(-1)
  return css.slice(i + 1, css.indexOf('}', i) + 1)
}

/* 读历史的骨架（`ConversationSkeleton`）在共享层（2026-11-04） */
const states = readFileSync(resolve(process.cwd(), 'src/styles/states.css'), 'utf8')
function statesBlock(selector: string): string {
  const i = states.indexOf(`\n${selector}`)
  expect(i, `找不到规则（states.css）：${selector}`).toBeGreaterThan(-1)
  return states.slice(i + 1, states.indexOf('}', i) + 1)
}

/** 去掉注释但**保留换行** —— "选择器跨了几行"本身就是要断言的东西。 */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''))
}

/** 每个 `{` 前面的那段文本（处不处在一层大括号里都一样收集）。 */
function rulePreludes(src: string): string[] {
  const out: string[] = []
  let start = 0
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]
    if (ch === '{') {
      out.push(src.slice(start, i))
      start = i + 1
    } else if (ch === '}') {
      start = i + 1
    }
  }
  return out
}

describe('对话界面（主视区页面）', () => {
  it('是**页面**不是浮层：不定位、无边框圆角阴影', () => {
    const page = block('.agent {')
    // 铺满主视区靠的是 100%，不是 fixed + inset —— 一旦写回 fixed 就变回"贴上去的面板"
    expect(page).toContain('width: 100%')
    expect(page).toContain('height: 100%')
    expect(page).not.toContain('position: fixed')
    expect(page).not.toContain('border-radius')
    expect(page).not.toContain('box-shadow')
  })

  it('输入卡在滚动座里：底部只留 4px（贴底），滚动条能贯到应用底', () => {
    const seat = block('.agent__composer-seat {')
    expect(seat).toContain('position: sticky')
    expect(seat).toContain('bottom: 0')
    // 照 DSH 的输入条 root（`padding: 0 16px 4px`）：之前 16px，整块比 DSH 高 14px。
    expect(seat).toContain('padding: var(--sp-3) var(--sp-6) var(--sp-1)')
    // `.agent` 自己不能留底部 padding，否则滚动条又止在输入卡上方
    expect(block('.agent {')).not.toContain('padding-bottom: var(--sp-4)')
  })

  it('滚动区留稳定 gutter，且不画横向条（吸底输入卡不跟着跳）', () => {
    const body = block('.agent__body {')
    // DSH 的 `.scrollBody` 也是 stable：滚动条出现/消失不许改变内容宽度。
    expect(body).toContain('scrollbar-gutter: stable')
    const horizontal = block('.agent__body::-webkit-scrollbar:horizontal {')
    // 横向条一出现会吃掉 5px 高度，吸底座子的 bottom 跟着变 —— 模型选择器的 ^ 会上下跳。
    expect(horizontal).toContain('height: 0')
  })

  it('正文顶部留 16px 放在 column：滚动容器不垫 padding，sticky banner 才能贴顶', () => {
    const active = block(".agent[data-phase='active'] .agent__body {")
    expect(active).toContain('padding-top: 0')
    const column = block(".agent[data-phase='active'] .agent__column {")
    expect(column).toContain('padding-top: var(--sp-4)')
    // 基础规则（hero 也吃这条）不许带 padding-top —— 竖直居中是量过的。
    expect(block('.agent__body {')).not.toContain('padding-top')
  })
  it('底色**透明**：继承主视区，不再是一块贴上去的异色方块', () => {
    const page = block('.agent {')
    expect(page).toContain('background: transparent')
  })

  it('非模态部分没有遮罩层；只有模态层（--z-modal）才允许压暗', () => {
    // 2026-10-29：原断言 `expect(css).not.toContain('scrim')` 是**按字面判断**，两头都错：
    // ① 假阴性 —— `.image-preview`（看大图）一直是模态遮罩（铺满视口 + `--z-modal`），
    //    只因为当时写的是 `rgba(0, 0, 0, 0.72)` 字面量、不含 "scrim" 一词，就一路放行；
    // ② 假阳性 —— 同一个行为把值收进 token（`var(--overlay-scrim-strong)`）之后，突然变红。
    // 现在按**行为**判：凡是出现压暗层的地方，必须同时是模态层。
    const scrimRules = [
      ...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/^([ \t]*[^{}\n]+)\{([^{}]*)\}/gm),
    ]
      .filter(([, , body]) => /background:\s*var\(--overlay-scrim/.test(body))
      .map(([, selector, body]) => ({ selector: selector.trim(), body }))
    for (const rule of scrimRules) {
      expect(
        /z-index:\s*var\(--z-modal(-top)?\)/.test(rule.body),
        `${rule.selector} 有压暗层却不是模态层 —— 对话是**非模态页面**，不许盖住主视区`,
      ).toBe(true)
    }
    // 只允许这一处（看大图）。新增第二个压暗层，先想清楚它是不是真的模态。
    expect(scrimRules.map((r) => r.selector)).toEqual(['.image-preview'])
    // `backdrop-filter` 只允许出现在**吸附面板**上；不允许铺满视口的模糊层。
    expect(css).not.toMatch(/position:\s*fixed[^}]*backdrop-filter/)
    expect(css).not.toMatch(/backdrop-filter[^}]*position:\s*fixed/)
  })

  it('输入卡的相关规则**只有一份**（曾有三代，改前两代等于没改）', () => {
    // 2026-10-19：同一个组件在文件里存在三代规则，靠后的那份才生效 ——
    // 于是"去掉阴影/对齐发送键"改在前两代上，界面上一点没变，用户当场指出
    // "发光和没对齐都是假修"。这条把"只许一份"钉死。
    for (const sel of [
      '.agent__composer {',
      '.agent__composer-row {',
      '.agent__attach {',
      '.agent__send {',
      '.agent__input {',
    ]) {
      const n = css.split(sel).length - 1
      expect(n, `${sel} 应该只有一份，实际 ${n} 份`).toBe(1)
    }
  })

  it('输入卡是**看得见的一只盒子**（宽度/内边距/底色/圆角都在），且没有投影', () => {
    // 2026-10-19：孤立选择器把整条 `.agent__composer` 规则吞成后代选择器之后，
    // 边框、底色、712px 宽度、内边距**一起**失效 —— 画面上只剩一行占位文字，
    // 用户："输入框改没了"。只断言 border 不够（它本来就在被吞的那块里），
    // 这里把"盒子成立"的几件事都钉住。
    const card = block('.agent__composer {')
    // 它必须是**自己的一条规则**，不能被上一条孤立选择器吞成 `.x .agent__composer`
    expect(stripComments(css)).toMatch(/\n\.agent__composer\s*\{/)
    expect(card).toContain('max-width: var(--agent-content-width)')
    expect(card).toContain('padding: var(--sp-2) var(--sp-2) var(--sp-1)')
    expect(card).toContain('border: 1px solid var(--separator-default)')
    // DSH 的输入卡是 radius-panel（28）—— `--r-2xl`
    expect(card).toContain('border-radius: var(--r-2xl)')
    expect(card).toContain('background: var(--bg-surface)')
    // 投影只给 Level-2 浮层
    expect(card).toContain('box-shadow: none')
    expect(card).not.toContain('var(--shadow')
  })

  it('发送键 36 圆形（CTA 档；DSH 是 34，2026-10-22 并档），「+」仍是 28 圆角方形', () => {
    const row = block('.agent__composer-row {')
    expect(row).toContain('align-items: center')
    // 基础尺寸给「+」；发送键在自己的规则里覆盖成 DSH 的 34 圆形。
    const btns = block(':is(.agent__send, .agent__attach) {')
    expect(btns).toContain('width: var(--control-h-md)')
    expect(btns).toContain('height: var(--control-h-md)')
    const send = block('.agent__send {')
    expect(send).toContain('width: var(--control-h-cta)')
    expect(send).toContain('height: var(--control-h-cta)')
    expect(send).toContain('border-radius: var(--r-full)')
    // 发送 ↔ 停止是图标瞬间替换：底色若还走 120ms 渐变就会"新图标 + 旧颜色"。
    expect(send).toContain('transition: none')
  })

  it('回到底部按钮：右对齐内容列 + 浮在输入卡上沿 16px + 36 圆形（CTA 档）', () => {
    // DSH 的 `.toBottomSlot`：`bottom: composer + 16`、`padding-right: max(side+16,
    // (100% - content)/2)`、按钮 34×34 圆形。之前是 `left: 50%` 居中 + 28px，
    // 兜底 0 还会让它掉到最底下压住统计条（用户 2026-10-20）。
    const btn = block('.agent__to-bottom {')
    expect(btn).toContain('right: calc((100% - var(--agent-content-width)) / 2 + var(--sp-4))')
    expect(btn).toContain('bottom: calc(var(--agent-composer-height, 132px) + var(--sp-4))')
    expect(btn).toContain('width: var(--control-h-cta)')
    expect(btn).toContain('height: var(--control-h-cta)')
    expect(btn).not.toContain('left: 50%')
    expect(btn).not.toContain('translateX')
    // hover 底色必须**不透明**：它是浮在正文上的圆钮，直接把 12% alpha 的
    // `--accent-soft` 当底会让正文透出来（用户 2026-11-06："hover 的时候太透了"）。
    const hover = block('.agent__to-bottom:hover {')
    expect(hover).toContain('color-mix(')
    expect(hover).toContain('var(--accent-primary)')
    expect(hover).toContain('var(--bg-surface)')
    expect(hover).toContain('color: var(--accent-primary)')
    expect(hover).not.toContain('background: var(--accent-soft)')
  })

  it('输入框按内容长高，到 336px 才滚（DSH 的 composer-text-max-height）', () => {
    // 用户 2026-10-20："多行现在是滑动展示，改成跟 dsh 一样，增加高度，不要滑动"。
    // DSH：`--dsh-composer-text-max-height: 336px`；`height` 由 JS 按 scrollHeight 写。
    const input = block('.agent__composer .agent__input {')
    expect(input).toContain('max-height: 336px')
    expect(input).toContain('overflow-y: hidden')
  })

  it('输入卡菜单的方向归 `Menu` 的定位层，面板类不再自己定位', () => {
    // 2026-10-19 起：项目 / 自主档位在输入卡左半边，菜单要贴左缘往右开；模型在右半边，贴右缘
    // （否则顶出窗口）；项目在卡片上沿，往下开（向上会盖住 hero 标题）。
    // 2026-11-04 起这些方向由各组件传给 `Menu`（运行时断言在 AgentWindow.composer.test /
    // ModelPicker.test）；CSS 里再留一套 absolute 偏移就会和定位层叠加、偏出一截。
    expect(block('.agent__picker-menu {')).not.toMatch(
      /position:\s*(absolute|fixed)|\b(top|bottom|left|right):/,
    )
    expect(block('.agent__attach-menu__panel {')).not.toMatch(/\b(top|bottom|left|right):/)
    expect(css).not.toContain('.agent__picker-menu--start')
    expect(css).not.toContain('.agent__picker-menu--down')
  })

  it('项目行 hover 的**左缘**与输入卡对齐，右缘仍只包住内容', () => {
    // 用户 2026-10-19：hover 的左缘要比输入卡缩进 4px → 把行内左边归零；
    // 随后纠正"右侧保持原样"，所以 trigger **不**拉满整行（不写 width:100%）。
    const rowAt = css.lastIndexOf('\n.agent__card-top {')
    expect(rowAt).toBeGreaterThan(-1)
    const row = css.slice(rowAt + 1, css.indexOf('}', rowAt) + 1)
    expect(row).toContain('padding: 0 0 var(--sp-2)')

    const at = css.indexOf('.agent__card-top .agent__picker-trigger {')
    expect(at).toBeGreaterThan(-1)
    const rule = css.slice(at, css.indexOf('}', at) + 1)
    // 图标仍离卡片左缘 12px（按钮自己的左内边距）
    expect(rule).toContain('padding-left: var(--sp-3)')
    expect(rule).not.toContain('width: 100%')
  })

  it('用户消息末尾：时间 + 复制，外框不再叠第二层气泡', () => {
    // 2026-10-19：用户要求"发送消息的样式参考 dsh，最后带上发送时间和复制按钮"。
    // 原先 `.ai-msg--user` 外层还有一层 accent-soft 底 + 内边距，跟内层气泡叠成框中框 ——
    // 现在外框只负责右对齐。
    const outer = block('.ai-msg--user {')
    expect(outer).not.toContain('background')
    expect(outer).not.toContain('padding')
    expect(outer).toContain('align-self: flex-end')

    const meta = block('.ai-msg__meta {')
    expect(meta).toContain('align-items: center')
    expect(meta).toContain('font-size: var(--text-callout)')

    const copy = block('.ai-msg__action,')
    expect(copy).toContain('height: var(--control-h-sm)')
    expect(copy).toContain('border-radius: var(--r-sm)')
  })

  it('hero 的标题 + 输入卡按视觉居中（组内底部留白归零）', () => {
    const seat = block(".agent[data-phase='hero'] .agent__composer-seat {")
    expect(seat).toContain('padding: 0')
    expect(block(".agent[data-phase='hero'] .agent__hero {")).toContain('padding-bottom: 0')
    // 以整个应用窗口为视觉中心：底部补顶栏高度
    expect(block(".agent[data-phase='hero'] .agent__body {")).toContain(
      'padding-bottom: var(--global-topbar-height)',
    )
  })

  it('用户气泡照 DSH：浅蓝底、16px 圆角、10/16 内边距、上限 70% 列宽', () => {
    // 用户 2026-10-20："用户发送的样式、气泡样式、换行逻辑、下方时间/复制按钮
    // 都跟 dsh 拉齐"；DSH 的 bubble = #edf3fe / padding 10 16，圆角按肉眼收到 16，
    // userStack 上限 = 正文宽 × 70.2%。
    // `.ai-msg--user` 有两条规则（一条只管颜色/对齐，一条管宽度/间距），用文本钉后者。
    expect(css).toContain('max-width: 70%;')
    const bubble = block('.ai-msg--user .ai-msg__text {')
    expect(bubble).toContain('max-width: 100%')
    expect(bubble).toContain('padding: 10px 16px')
    // DSH 的气泡是 radius-xl（20）
    expect(bubble).toContain('border-radius: var(--r-xl)')
    expect(bubble).toContain('background: var(--bubble-user)')
    expect(bubble).not.toContain('min-width')

    // 图片行在气泡外面，右对齐、不套内边距（不留白）
    const attachments = block('.ai-msg__attachments {')
    expect(attachments).toContain('justify-content: flex-end')
    expect(attachments).toContain('max-width: 100%')

    // 单图 240 长边；多图 64px tile（DSH）
    expect(block('.ai-msg__image {')).toContain('max-width: 240px')
    expect(block('.ai-msg__attachments--many .ai-msg__image {')).toContain('width: 64px')

    // 图片照 DSH 的 MessageImage.frame：0.5px 中性细边 + 20px 圆角
    expect(block('.ai-msg__image {')).toContain('border: 0.5px solid var(--separator-subtle)')
    expect(block('.ai-msg__image {')).toContain('border-radius: var(--r-xl)')
    expect(block('.agent__attach-img {')).toContain('border: 1px solid var(--accent-soft-active)')

    // 点图放大：放大镜光标
    expect(block('.ai-msg__image-btn {')).toContain('cursor: zoom-in')
    expect(block('.agent__attach-open {')).toContain('cursor: zoom-in')
  })

  it('图片预览照 DSH：48px 小方图 + hover 才出现的移除键', () => {
    // 用户 2026-10-19："能够直接在输入框里粘贴，预览图片，样式参考 dsh"。
    const item = block('.agent__attach-item {')
    expect(item).toContain('width: 48px')
    expect(item).toContain('height: 48px')
    const img = block('.agent__attach-img {')
    expect(img).toContain('object-fit: contain')
    expect(img).toContain('border-radius: var(--r-lg)')
    // 移除键常态是隐的，hover / 聚焦才露出来
    const remove = block('.agent__attach-remove {')
    expect(remove).toContain('opacity: 0')
    expect(remove).toContain('position: absolute')
  })

  it('hero 标题左边是 Eidon 标志（浅蓝底，和文字同一条水平线）', () => {
    // 2026-10-19：标题从「想让我做什么？」改成「见微知著」，左边补上 Eidon 的 E。
    // 标志跟侧栏品牌位共用 `EidonMark`，这里只钉"有一块浅蓝底 + 居中对齐"。
    expect(block('.agent__hero-lockup {')).toContain('align-items: center')
    const mark = block('.agent__hero-mark {')
    expect(mark).toContain('background: var(--accent-soft)')
    expect(mark).toContain('color: var(--accent-primary)')
    expect(mark).toContain('width: 40px')
  })

  it('样式表**没有断裂的选择器列表**（悬空逗号 / 孤立选择器都不许有）', () => {
    // 2026-10-19 连着踩了两次，都是"用正则批量删规则"留下的伤：
    //   ① 删掉 `.agent__stop { … }` 只留下 `.agent__send,`，下一块 `.agent__body`
    //      被吸进同一组 → 24px 内边距套到发送键上，图标被挤出中心；
    //   ② 修完逗号又留下一个孤立的 `.agent__attach`，下一行 `.agent__composer`
    //      于是变成它的**后代** → 输入卡的边框/底色/宽度/内边距整块消失，
    //      用户看到的是"输入框改没了"。
    // 两种损伤 CSS 自己都不报错（规则只是静默失效），只能靠断言拦。
    const noComments = stripComments(css)

    // 逗号后面**直接**空行再接新选择器 = 悬空逗号
    expect(noComments).not.toMatch(/,\s*\n\s*\n/)

    // 花括号必须配平
    const open = (noComments.match(/{/g) ?? []).length
    const close = (noComments.match(/}/g) ?? []).length
    expect(open, `{ ${open} 个、} ${close} 个`).toBe(close)

    // 多行选择器只允许在**逗号**处断行：不带逗号的换行说明上一条没有规则体，
    // 它会把下一条规则整个吞进同一个选择器。
    for (const prelude of rulePreludes(noComments)) {
      const lines = prelude
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
      if (lines.length <= 1 || lines[0].startsWith('@')) continue
      for (const line of lines.slice(0, -1)) {
        expect(
          line.endsWith(','),
          `选择器跨了行却没用逗号断开：\`${line}\` —— 下一条规则会被吞成后代选择器`,
        ).toBe(true)
      }
    }
  })

  it('按钮基座当心：显式 `padding: 0`，尺寸/圆角不许被继承的 padding 挤歪', () => {
    const btns = block(':is(.agent__send, .agent__attach) {')
    expect(btns).toContain('padding: 0')
    // 基座是 md（28）的圆角方形（「+」用它）；发送键在自己的规则里改成 34 圆形（DSH）。
    expect(btns).toContain('width: var(--control-h-md)')
    expect(btns).toContain('height: var(--control-h-md)')
    expect(btns).toContain('border-radius: var(--r-sm)')
  })

  it('reduced-motion 下对话区的动画都停住', () => {
    // 把所有 reduced-motion 块合起来看：不依赖"最后一个块是谁"
    const reduced = css
      .split('prefers-reduced-motion')
      .slice(1)
      .map((chunk) => chunk.slice(0, 500))
      .join('\n')
    expect(reduced).toContain('animation: none')
    // 状态点转圈、思考微光
    expect(reduced).toContain('.dot-spin__arc')
    expect(reduced).toContain('.shimmer__sweep')
  })
})

describe('对话宽度与 + 按钮（照 DSH，2026-10-20）', () => {
  it('正文列宽走 --agent-content-width；两侧把手是 col-resize', () => {
    // 用户："整个对话的视窗水平比例设置和拖动变化逻辑，跟 dsh 拉齐"
    expect(block('.agent {')).toContain('--agent-content-width: 712px')
    expect(block('.agent__column {')).toContain('max-width: var(--agent-content-width)')

    const handle = block('.agent-width-handle {')
    expect(handle).toContain('position: absolute')
    expect(handle).toContain('cursor: col-resize')
    expect(block(".agent-width-handle[data-side='right'] {")).toContain(
      'left: calc(50% + var(--agent-content-width) / 2 + 24px)',
    )
    expect(block(".agent-width-handle[data-side='left'] {")).toContain(
      'right: calc(50% + var(--agent-content-width) / 2 + 24px)',
    )
  })

  it('输入卡的 + 是灰底，hover / 展开再深一档', () => {
    // 用户 2026-10-20："再调整一下这个 + 的样式，搞个灰底吧，然后 hover 也要有样式"
    expect(block('.agent__attach {')).toContain('background: var(--bg-surface-secondary)')
    expect(block('.agent__attach:hover,')).toContain('background: var(--bg-pressed)')
    expect(block('.agent__attach:hover,')).toContain('color: var(--text-primary)')
  })
})

describe('对话排版照 DSH（2026-10-20）', () => {
  it('正文 14/24；标题 24/20/16/14（进 7 档梯子）；段落 16px 段距', () => {
    // 用户："Eidon 对话的字体，和字体大小，也跟 dsh 拉齐吧"。
    // DSH 的 `_markdown_` 是 21/19/18，2026-10-22 字号收口时并进梯子：24（title）/20（section）/16（card）。
    const msg = block('.ai-msg {')
    expect(msg).toContain('font-size: var(--text-body)')
    expect(msg).toContain('line-height: 24px')

    expect(block('.ai-msg__text p {')).toContain('margin: 16px 0')
    expect(block('.ai-msg__text h1 {')).toContain('font-size: var(--text-title)')
    expect(block('.ai-msg__text h2 {')).toContain('font-size: var(--text-section)')
    expect(block('.ai-msg__text h3 {')).toContain('font-size: var(--text-card)')
    // h4–h6 的规则前面还有一条 h1–h6 的公共规则，`block` 会先命中公共那条；
    // 用整段文本钉 h4–h6 自己的 14/24。
    expect(css).toContain('font-size: var(--text-body);\n  line-height: 24px;')
    expect(block('.ai-md blockquote {')).toContain('padding-left: 14px')
    expect(block('.ai-code__pre code {')).toContain('font-size: var(--text-caption)')
  })

  it('需批准 / 模型名称用更深的灰（secondary）；hover 只染底，展开态才蓝', () => {
    // 用户 2026-10-20："这个需批准和模型名称，都用更深的灰色"。
    expect(block('.agent__picker-trigger {')).toContain('color: var(--text-secondary)')
    expect(block('.agent__picker-trigger {')).toContain('font-size: var(--text-control)')
    // 用户 2026-10-21：hover 只染底（它有展开态，蓝字留给展开）
    expect(block('.agent__picker-trigger:hover {')).not.toContain('color:')
    expect(block(".agent__picker-trigger[aria-expanded='true'] {")).toMatch(
      /color:\s*var\(--sidebar-item-fg\)/,
    )
  })
})

describe('自主档位图标（2026-10-20）', () => {
  it('完全权限的盾牌是红的；菜单项图标与文字成组', () => {
    expect(block('.agent__mode-icon--danger {')).toContain('color: var(--status-error)')
    // 图标与文字成组：行本身是 flex + gap，名字吃掉剩余宽度（勾才贴右缘）
    expect(sel('.sel__opt {')).toContain('gap: var(--sp-2)')
    expect(sel('.sel__opt-icon {')).toContain('flex: none')

    // 短菜单不套 268px 的固定下限（用户 2026-10-20："这个弹窗太宽了"）
    const compact = block('.agent__picker-menu.agent__picker-menu--compact {')
    // 下限/上限照 DSH 的通用菜单（`._list_4ub78`：min 144 / max 360）；
    // 之前 160，用户 2026-10-21 看图说"有点宽"
    expect(compact).toContain('min-width: 144px')
    expect(compact).toContain('max-width: min(360px, calc(100vw - 32px))')
    expect(compact).toContain('width: max-content')
  })

  it('勾贴右缘（DSH 的 label 是 flex:1），别把余量堆在勾右边', () => {
    const rule = sel('.sel__label {')
    expect(rule).toContain('flex: 1')
    expect(rule).toContain('min-width: 0')
  })
})

describe('选择器菜单（照 DSH 的 .menu / .option，2026-10-21）', () => {
  it('面板：宽度夹在 240–420、高度上限 360、圆角取浮层一档', () => {
    const menu = block('.agent__picker-menu {')
    expect(menu).toContain('min-width: min(240px, calc(100vw - 32px))')
    expect(menu).toContain('max-width: min(420px, calc(100vw - 32px))')
    expect(menu).toContain('max-height: min(360px, calc(100vh - 96px))')
    // 浮层一档 = DSH 的 radius-lg（16）；菜单面板不是气泡/大卡
    expect(menu).toContain('border-radius: var(--r-lg)')
    // 面板不滚（滚的是内部列表，见下一条）
    expect(menu).toContain('overflow: hidden')
  })

  it('行：28（控件 md 档）/ 主文字色 / 勾 14（2026-10-22 与下拉共用一份行）', () => {
    const option = sel('.sel__opt {')
    expect(option).toContain('height: var(--control-h-md)')
    expect(option).toContain('border-radius: var(--r-sm)')
    // picker 面板里的行用主文字色（DSH 的菜单项是 `color: inherit`）
    expect(sel('.sel__list--menu .sel__opt {')).toContain('color: var(--text-primary)')
    // 勾固定尺寸，避免选项之间左右跳
    expect(sel('.sel__opt-check {')).toContain('flex: none')
  })

  it('选中态整行用强调色（用户：勾选样式跟 Eidon 的 token 对齐，不跟 DSH 的勾）', () => {
    // 选中 = 整行蓝底 + 蓝字（`aria-checked`/`aria-selected` 都落到 `.sel__opt--selected`）
    expect(sel('.sel__opt--selected {')).toContain('color: var(--sidebar-item-fg)')
    expect(sel('.sel__opt--selected {')).toContain('background: var(--accent-soft)')
  })

  it('滚的是列表、不是面板：底部的「新建项目…」永远留在视野里', () => {
    expect(block('.agent__picker-menu {')).toContain('overflow: hidden')
    expect(sel('.sel__list {')).toContain('overflow-y: auto')
    expect(sel('.sel__list {')).toContain('min-height: 0')
    // 行间 2px：选中蓝底与 hover 灰底相邻时不许贴死（用户 2026-10-22 的菜单截图）
    expect(sel('.sel__list {')).toContain('gap: 2px')
    // 列表与底部固定项之间那条线
    expect(block('.agent__picker-divider {')).toContain(
      'border-top: 0.5px solid var(--separator-subtle)',
    )
    // 底部固定项不是"当前值"，常态更安静
    expect(sel('.sel__opt--add,')).toContain('color: var(--text-secondary)')
  })

  it('项目菜单宽度跟内容走，但下限是 DSH 的 144（不留一条 240px 的空白）', () => {
    const projects = block('.agent__picker-menu.agent__picker-menu--projects {')
    expect(projects).toContain('width: max-content')
    // 2026-10-21 用户："要统一成 144 下限"（之前是 0，短名字时会比自主档位那枚还窄）
    expect(projects).toContain('min-width: 144px')
  })
})

describe('三个弹窗与输入卡的字号字重（跟 DSH 拉齐，2026-10-21）', () => {
  it('菜单行是控件档 13/20，不是正文的 14', () => {
    // DSH 的 `._item_4ub78` / `.cl2Rlq_cell` 都是 13px、line-height 20px。
    expect(sel('.sel__opt {')).toContain('font-size: var(--text-control)')
    expect(sel('.sel__opt {')).toContain('line-height: var(--lh-control)')
    const row = block('.agent__picker-row {')
    expect(row).toContain('font-size: var(--text-control)')
    expect(row).toContain('line-height: var(--lh-control)')
    // 根菜单行 34px（DSH 的 `.cell`），不是 32
    expect(row).toContain('height: 34px')
  })

  it('模型列表项 13/18（DSH 的 `.modelName`）', () => {
    expect(block('.agent__model-menu .sel__opt {')).toContain('line-height: 18px')
  })

  it('触发器：项目 / 自主档位 500，模型 400；字号都是控件档 13', () => {
    // DSH：`bocITq_workspace` / `wXeviG_trigger` 是 500，`cl2Rlq_trigger` 是 400。
    expect(block('.agent__picker-trigger {')).toContain('font-weight: var(--font-weight-medium)')
    expect(block('.agent__model-picker .agent__picker-trigger {')).toContain(
      'font-weight: var(--font-weight-normal)',
    )
  })

  it('空态 12/18、行内提示 11/16；`+` 菜单行也是 13/20 且最小高 34', () => {
    expect(sel('.sel__empty {')).toContain('font-size: var(--text-callout)')
    expect(sel('.sel__empty {')).toContain('line-height: var(--lh-callout)')
    expect(block('.agent__attach-row {')).toContain('font-size: var(--text-control)')
    expect(block('.agent__attach-row {')).toContain('min-height: 34px')
    expect(block('.agent__attach-row__hint {')).toContain('line-height: var(--lh-caption)')
  })

  it('输入框正文 14/24（DSH 的 `.yhfFVG_card`），不是 1.6 倍行高', () => {
    const input = block('.agent__composer .agent__input {')
    expect(input).toContain('font-size: var(--text-body)')
    expect(input).toContain('line-height: 24px')
  })
})

describe('菜单搜索框（模型 / 项目共用一份，2026-10-21）', () => {
  it('搜索框 12px、透明底、去掉全局输入框的边框与焦点环', () => {
    // DSH 的 `.search` / `.searchRow input`：12px、背景透明、无边框。
    const input = block('.agent__picker-search input {')
    expect(input).toContain('font-size: var(--text-callout)')
    expect(input).toContain('background: transparent')
    expect(input).toContain('border: 0')
    expect(block('.agent__picker-search input:focus {')).toContain('box-shadow: none')
  })

  it('带搜索的菜单给宽度下限：输入框按 100% 占满也要有地方', () => {
    const menu = block('.agent__picker-menu.agent__picker-menu--searchable {')
    expect(menu).toContain('min-width: min(240px, calc(100vw - 32px))')
  })
})

describe('停止键红底（2026-10-20）', () => {
  it('生成中的停止键是红底 + hover 更深一档', () => {
    expect(block('.agent__send--stop {')).toContain('background: var(--status-error)')
    const hover = block('.agent__send--stop:hover:not(:disabled) {')
    expect(hover).toContain('color-mix(in srgb, var(--status-error) 88%, var(--mask-opaque))')
  })
})

describe('排队 dock 照 DSH（2026-10-20）', () => {
  it('贴在输入卡上沿：16px 上圆角、没有下边框、压进卡片 3px', () => {
    const dock = block('.agent__queue {')
    // 面板每边比卡片窄 16px，并压进卡片 3px（卡片在上一层，盖住队列下沿）
    expect(dock).toContain('width: calc(100% - 32px)')
    expect(dock).toContain('margin: 0 auto -3px')
    const panel = block('.agent__queue-panel {')
    // 只有上圆角、没有下边框（照 DSH）
    expect(panel).toContain('border-radius: var(--r-lg) var(--r-lg) 0 0')
    expect(panel).toContain('border-bottom: 0')
    // 面板自己不留上下内边距：否则计数头的 hover 灰底会缩一圈（"没铺满"）。
    expect(panel).toContain('padding: 0')
  })

  it('图片附件是 24px 小方块缩略图（照 DSH）', () => {
    const thumb = block('.agent__queue-thumb {')
    expect(thumb).toContain('width: 24px')
    expect(thumb).toContain('height: 24px')
    expect(thumb).toContain('object-fit: cover')
    expect(block('.agent__queue-thumbs {')).toContain('gap: 4px')
  })

  it('队列文字：13/20、颜色接近正文（DSH 的 label-primary-dimmed 不是浅灰）', () => {
    // DSH：`font: var(--dsw-font-xs-13)` = 13px/20px；`color: label-primary-dimmed`
    // = 浅色 #151517 / 深色 #ebeef2 —— 几乎就是正文色。用 --text-secondary 会明显偏浅。
    const preview = block('.agent__queue-preview {')
    expect(preview).toContain('font-size: var(--text-control)')
    expect(preview).toContain('line-height: var(--lh-control)')
    expect(preview).toContain('color: var(--text-primary)')
  })

  it('层叠：dock 不许 z-index；输入卡显式 z-index 压在它之上', () => {
    // 用户 2026-10-20：DSH 的输入框在上一层 —— dock 压进 3px，由卡片盖住。
    // dock 自己不能有 position/z-index，否则会反过来压住卡片的边框与圆角。
    const dock = block('.agent__queue {').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(dock).not.toContain('z-index')
    expect(dock).not.toContain('position:')
    expect(dock).toContain('margin: 0 auto -3px')

    // 但只靠 DOM 顺序不够：队列面板有 backdrop-filter（建合成层），WebKit 里会
    // 盖过后面的兄弟 —— 实测卡片上边框在队列条下方整段消失（"输入框又被压在下面"）。
    // 所以卡片必须自己建一个更高的层。
    expect(block('.agent__queue-panel {')).toContain('backdrop-filter')
    const card = block('.agent__composer {')
    expect(card).toContain('position: relative')
    expect(card).toContain('z-index: 1')
  })

  it('展开**长高不滚动**；计数头 hover 铺满（面板 padding 0、header 无圆角）', () => {
    // 用户 2026-10-20："dsh 排队的展开并不是滑动，而是一直增加高度"。
    // 实机两条消息就出现内层滚动条、最后一行还被卡片切掉 —— 不该有嵌套同向滚动。
    // 只看声明，不看注释（注释里讲的就是"以前这么写过"）。
    const list = block('.agent__queue-list {').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(list).not.toContain('max-height')
    expect(list).not.toContain('overflow-y')
    expect(list).toContain('padding: 2px 0')
    // hover 的灰底要铺到面板边缘：面板不留内边距、头不带圆角（圆角交给面板裁）。
    expect(block('.agent__queue-panel {')).toContain('padding: 0')
    expect(block('.agent__queue-header {')).toContain('border-radius: 0')
  })

  it('多条计数头 36px；行高 36px；圆形动作钮 28px', () => {
    expect(block('.agent__queue-header {')).toContain('height: 36px')
    // 菜单表面（DSH 的 `--dsw-specific-menu`），不是不透明的浅灰。
    expect(block('.agent__queue-panel {')).toContain('background: var(--bg-menu)')
    expect(block('.agent__queue-panel {')).toContain('backdrop-filter: var(--menu-blur)')
    expect(block('.agent__queue-row {')).toContain('min-height: 36px')
    const action = block('.agent__queue-action {')
    expect(action).toContain('width: var(--control-h-md)')
    expect(action).toContain('border-radius: var(--r-full)')
  })

  it('统计条空态也占住一行（min-height 22 + padding-top 4），读数出现时不改高度', () => {
    const stats = block('.ai-stats {')
    expect(stats).toContain('min-height: 22px')
    expect(stats).toContain('padding-top: 4px')
    expect(stats).toContain('font-variant-numeric: tabular-nums')
  })
})

describe('轮末动作行照 DSH（2026-10-20）', () => {
  it('28px 图标钮 / 15px 图标 / 8px 间距；分支置灰但仍可见', () => {
    const actions = block('.ai-msg__actions {')
    expect(actions).toContain('gap: 8px')
    expect(actions).toContain('height: var(--control-h-md)')
    expect(block('.ai-msg__icon {')).toContain('width: var(--control-h-md)')
    expect(block('.ai-msg__icon {')).toContain('padding: 6px')
    expect(block('.ai-msg__icon svg {')).toContain('width: 15px')
    const unavailable = block('.ai-msg__icon[data-unavailable] {')
    expect(unavailable).toContain('opacity: 0.4')
    expect(unavailable).toContain('cursor: default')
  })

  it('用量药丸 28px；明细卡片盖过 Popover 的默认内边距/圆角（Level 2）', () => {
    expect(block('.ai-msg__usage-pill {')).toContain('height: var(--control-h-md)')
    expect(block('.ai-msg__usage-pill {')).toContain('font-size: var(--text-callout)')
    const panel = block('.ai-usage-pop {')
    expect(panel).toContain('padding: 16px')
    expect(panel).toContain('border-radius: var(--r-lg)')
    expect(panel).toContain('background: var(--bg-elevated)')
    expect(block('.ai-usage__details {')).toContain(
      'grid-template-columns: minmax(76px, auto) minmax(0, 1fr)',
    )
  })
})

describe('底部动作的显隐（2026-10-20；2026-11-06 改口径）', () => {
  it('最新一条常驻；历史消息不显示时那排是空盒 —— 显隐不归样式表管', () => {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
    // 不再有"历史消息隐藏"这条样式规则：不显示 = 不渲染（`MessageRow` 的 `useRowReveal`，
    // 见 `agentActionsReveal.test.ts` —— opacity / visibility 都只是在"让它不绘制"，
    // WebView 不重绘那一层，屏幕上会留旧栅格）。
    expect(code).not.toContain('ai-msg--user:not(.ai-msg--latest) .ai-msg__meta')
    // 空着也占住按钮那一档的高度，显形 / 收起都不跳。
    expect(block('.ai-msg__meta {')).toContain('min-height: var(--control-h-sm)')
  })
})

describe('回复形态照 DSH（2026-10-20）', () => {
  it('助手回复吃满内容列：过程行 6px、正文 12px、动作行 20px', () => {
    const assistant = block('.ai-msg--assistant {')
    expect(assistant).toContain('width: 100%')
    expect(assistant).toContain('max-width: 100%')
    expect(assistant).toContain('gap: 6px')
    // 正文跟在过程行后面 = 6 gap + 6 margin
    expect(block('.ai-msg--assistant > .ai-msg__text:not(:first-child),')).toContain(
      'margin-top: 6px',
    )
    // 动作行 = 6 gap + 14 margin = 20
    expect(block('.ai-msg__actions {')).toContain('margin-top: 14px')
  })

  it('代码块：无外框、banner 吸顶且不透明、11/19、长行折行', () => {
    const blockRule = block('.ai-code {')
    expect(blockRule).toContain('position: relative')
    // 代码块是卡片一档（DSH 的 viewerCode 用 radius-lg）
    expect(blockRule).toContain('border-radius: var(--r-lg)')
    expect(blockRule).toContain('background: var(--code-block-bg)')
    // 浅色底色几乎与页面同色：靠一条 0.5px 细边把"一块"读出来
    expect(blockRule).toContain('border: 0.5px solid var(--separator-subtle)')
    expect(blockRule).not.toContain('border: 1px')
    expect(blockRule).not.toContain('overflow: hidden')
    const banner = block('.ai-code__banner {')
    // DSH 的 `bannerWrap` 就是 sticky；外层必须是**不透明**的页面底，
    // 否则滚动的代码会从 banner 下面透出来（2026-10-21 截图）。
    expect(banner).toContain('position: sticky')
    expect(banner).toContain('z-index: 6')
    expect(banner).toContain('background-color: var(--bg-content)')
    const header = block('.ai-code__header {')
    expect(header).toContain('padding: 9px 14px')
    // banner 用**自己的** token，且不再叠 hover 渐变（那一层会把浅色压深 4.5%）
    expect(header).toContain('background-color: var(--code-block-banner)')
    expect(header).not.toContain('linear-gradient(var(--bg-hover)')
    const pre = block('.ai-code__pre {')
    expect(pre).toContain('padding: 16px')
    expect(pre).toContain('background: var(--code-block-bg)')
    expect(pre).toContain('white-space: pre-wrap')
    expect(block('.ai-code__pre code {')).toContain('font-size: var(--text-caption)')
    // 复制键是普通图标按钮：hover = 浅蓝底 + 强调色（`--bg-pressed` 是按下态的灰，
    // 与 `IconButton` 中性档不是一套 —— 用户 2026-11-06："为什么没按 hover 的 token 来"）。
    const copyHover = block('.ai-code__copy:hover {')
    expect(copyHover).toContain('background: var(--accent-soft)')
    expect(copyHover).toContain('color: var(--accent-primary)')
    expect(copyHover).not.toContain('var(--bg-pressed)')
  })

  it('代码块底色照 DSH：浅色 #f9fafb（banner 同色）、深色 #242426 + banner #2c2c2e', () => {
    // DSH 的 `--dsw-alias-markdown-code-block` 浅色 = neutral-bluish-50、深色 = neutral-bluish-900；
    // banner 浅色同色、深色 = neutral-bluish-850。
    expect(tokens).toContain('--code-block-bg: #f9fafb')
    expect(tokens).toContain('--code-block-banner: #f9fafb')
    expect(tokens).toContain('--code-block-bg: #242426')
    expect(tokens).toContain('--code-block-banner: #2c2c2e')
  })

  it('表格：装得下就铺满，装不下才伸进留白 / 横向滚（不再按列数猜）', () => {
    expect(block('.ai-table-wrap {')).toContain('overflow-x: auto')
    expect(block('.ai-table-wrap {')).toContain('overscroll-behavior-x: contain')
    expect(block('.ai-table-wrap th:first-child,')).toContain('padding-left: 0')
    // 默认铺满正文列；宽度由 `TableBlock` 实测后决定（见 lib/ai/tableLayout）
    expect(block('.ai-table-wrap table {')).toContain('width: 100%')
    expect(block('.ai-table-wrap--bleed table {')).toContain('width: max-content')
    // 旧的"数到第 4 列就横向滚"启发式已经删掉
    expect(css).not.toContain(':has(th:nth-child(4))')
  })

  it('表格横线照 DSH：表头 12%、行线 10%（不是 30% 的 separator-strong）', () => {
    // 注意：`.ai-table-wrap th, .ai-table-wrap td {` 那条共用规则也在文里，
    // 所以这里断言**声明**，不用 `block()` 截取（会截到共用规则）。
    expect(css).toContain('border-bottom: 0.5px solid var(--table-border-head);')
    expect(css).toContain('border-bottom: 0.5px solid var(--table-border-row);')
    expect(css).not.toContain('border-bottom: 0.5px solid var(--separator-strong);')
    // DSH 的 border-l3 / border-l2
    expect(tokens).toContain('--table-border-head: #0000001f')
    expect(tokens).toContain('--table-border-row: #0000001a')
    expect(tokens).toContain('--table-border-head: #ffffff29')
    expect(tokens).toContain('--table-border-row: #ffffff1f')
  })

  it('项目（会话上下文）用主文字色 + 500 字重；空选择才退回次级色（照 DSH 的 workspace 按钮）', () => {
    const row = block('.agent__card-top .agent__picker-trigger {')
    expect(row).toContain('color: var(--text-primary)')
    expect(row).toContain('font-weight: var(--font-weight-medium)')
    // 常态**不能**有底色：常驻底色会被读成"一直悬停"（用户 2026-10-21）
    expect(row).not.toContain('background:')
    expect(row).not.toContain('border:')
    // 只有 hover / 展开才给底
    expect(css).toContain('.agent__card-top .agent__picker-trigger:not(:disabled):hover')
    expect(
      block('.agent__card-top .agent__picker-trigger:not(:disabled):hover {'),
      // 有展开态 → hover 灰底（蓝字留给展开；用户 2026-10-21）
    ).toContain('background: var(--bg-neutral-fill)')
    expect(block('.agent__card-top[data-empty] .agent__picker-trigger {')).toContain(
      'color: var(--text-secondary)',
    )
    // 文件夹图标走强调色；没选项目时退回次级色
    expect(block('.agent__card-top .agent__picker-leading {')).toContain(
      'color: var(--accent-primary)',
    )
    expect(block('.agent__card-top[data-empty] .agent__picker-leading {')).toContain(
      'color: var(--text-tertiary)',
    )
  })

  it('思考正文是 compact Markdown，不是一只等宽盒子', () => {
    const think = block('.ai-thinking__body {')
    expect(think).toContain('font-size: var(--text-control)')
    expect(think).toContain('line-height: var(--lh-control)')
    expect(think).not.toContain('background')
    expect(think).not.toContain('border:')
    expect(block('.ai-md--compact {')).toContain('color: var(--text-tertiary)')
  })

  it('失败行：红点 + 红色标题 + 次级色说明 + 等宽短码（照 DSH TurnErrorItem）', () => {
    expect(block('.ai-error {')).toContain('grid-template-columns: 10px minmax(0, 1fr) auto')
    expect(block('.ai-error__title {')).toContain('color: var(--status-error)')
    expect(block('.ai-error__message {')).toContain('color: var(--text-secondary)')
    expect(block('.ai-error__code {')).toContain('font-family: var(--font-mono)')
  })

  it('运行中：12/22 蓝字 + 0.5px 分割线（Eidosing，用时 …）', () => {
    const run = block('.ai-run {')
    expect(run).toContain('font-size: var(--text-callout)')
    expect(run).toContain('line-height: 22px')
    expect(run).toContain('color: var(--accent-primary)')
    const divider = block('.ai-run__divider {')
    expect(divider).toContain('height: 0.5px')
    expect(divider).toContain('margin: 8px 0 10px')
  })

  it('收尾动作行 / 用户消息那排：显隐不归样式表管，只留定高占位（别再靠 opacity / visibility）', () => {
    // 不显示 = 不渲染（`MessageRow` 的 `useRowReveal`，`docs/ENGINEERING.md` §4.5）：
    // 样式表里不该再有这两个 `data-*` 的显隐规则，也不该再有 hover 媒体查询。
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(code).not.toContain('data-actions-reveal')
    expect(code).not.toContain('data-meta-shown')
    expect(code).not.toMatch(/@media\s*\(\s*hover\s*:/)

    // 空盒子把高度留住：动作行 28px、用户消息那排 24px —— 显形 / 收起都不跳。
    expect(block('.ai-msg__actions {')).toContain('height: var(--control-h-md)')
    expect(block('.ai-msg__meta {')).toContain('min-height: var(--control-h-sm)')
  })

  it('本轮改动卡片：60px 头、40px 图标块、行 24px', () => {
    expect(block('.ai-changes__header {')).toContain('height: 60px')
    expect(block('.ai-changes__tile {')).toContain('width: 40px')
    expect(block('.ai-changes__tile {')).toContain('height: 40px')
    expect(block('.ai-changes__row {')).toContain('min-height: 24px')
  })
})

describe('换会话 settling（2026-10-20）', () => {
  it('载入历史：骨架中心落在上 1/3（66vh 居中）；输入卡 visibility hidden', () => {
    // 2026-10-30 用户："位置又特别靠上，能不能先把他调成上 1/3 位置展示"
    // 2026-11-04 起骨架的样式在共享层 `states.css`（路由骨架也画它，那时这份文件还没下载）
    expect(css).not.toMatch(/\n\.(agent__loading|skel-agent)/)
    const loading = statesBlock('.conv-skeleton {')
    expect(loading).toContain('justify-content: center')
    expect(loading).toContain('min-height: 66vh')

    // 那一行字还在（a11y 播报 + "在等什么"），只是退成骨架的说明
    const label = statesBlock('.conv-skeleton__label {')
    expect(label).toContain('font-size: var(--text-control)')
    expect(label).toContain('line-height: 18px')
    expect(label).toContain('color: var(--text-tertiary)')

    const seat = block(".agent__composer-seat[data-loading='true'] {")
    // 用户 2026-11-19："这个对话框可以提前加载吧" —— 读历史这一程输入卡照画，只是不给点
    expect(seat).not.toContain('visibility: hidden')
    expect(seat).toContain('pointer-events: none')
  })

  it('打开会话的路由骨架与读历史的骨架落在同一个位置（三层版面声明一致）', () => {
    // 2026-11-04 用户："会话的加载动画框架有俩"：先下载代码（路由骨架）、再读历史（AgentWindow），
    // 两段画的是同一块骨架；外面三层要照抄 `.agent` / `.agent__body` / `.agent__column`，
    // 任何一边改了侧距 / 列宽 / 滚动条槽，切过去骨架就会跳。
    const LAYOUT =
      /^(display|flex|flex-direction|width|height|min-height|max-width|overflow|overflow-y|scrollbar-gutter|gap|padding|padding-[a-z]+|margin)$/
    const decls = (b: string) =>
      Object.fromEntries(
        b
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/^[^{]*\{|\}\s*$/g, '')
          .split(';')
          .map((d) => d.trim().split(/:\s*/))
          .filter(([p]) => p && LAYOUT.test(p))
          // 两边的列宽变量各叫各的名字（都是 `resolveContentWidth` 算出来的）
          .map(([p, v]) => [p, v.replace(/--(agent-content|conv-skeleton)-width/, '--W')]),
      )
    // 按源码顺序收齐**所有**命中这一层的规则：读历史时总在 active 相位（`hero` 要求
    // `!sessionLoading`），所以 active 相位的覆盖也算；hero 相位的不算；别的前缀一律报错，
    // 免得哪天加了一条 `.agent[data-x] .agent__column` 这里看不见。
    const PHASE = /^\.agent\[data-phase='(active|hero)'\] /
    const collect = (source: string, cls: string) => {
      const merged: Record<string, string> = {}
      const rule = /(?:^|\n)([^\n{}@/][^{}]*?)\s*\{([^{}]*)\}/g
      const bare = source.replace(/\/\*[\s\S]*?\*\//g, '')
      for (const [, selectors, body] of bare.matchAll(rule)) {
        for (const s of selectors.split(',').map((x) => x.trim())) {
          if (s !== cls && !s.endsWith(` ${cls}`)) continue
          const prefix = s.slice(0, s.length - cls.length)
          const phase = PHASE.exec(prefix)
          expect(prefix === '' || (phase && prefix === phase[0]), `认不得的前缀：${s}`).toBe(true)
          if (phase?.[1] !== 'hero') Object.assign(merged, decls(`{${body}}`))
        }
      }
      return merged
    }
    const pairs = [
      ['.agent', '.conv-skeleton-frame'],
      ['.agent__body', '.conv-skeleton-frame__body'],
      ['.agent__column', '.conv-skeleton-frame__column'],
    ] as const
    for (const [agent, frame] of pairs) {
      const a = collect(css, agent)
      // `.agent` 的 `padding-bottom: 0` 是写给自己看的默认值，路由骨架那层没有内边距，同义
      if (agent === '.agent') delete a['padding-bottom']
      expect(Object.keys(a).length, `${agent} 一条版面声明都没收到`).toBeGreaterThan(3)
      expect(collect(states, frame), `${frame} ≠ ${agent}`).toEqual(a)
    }
  })
})

describe('轮末过程组头（照 DSH TurnProcessNodeView，2026-10-20）', () => {
  it('33px 高、0.5px 下边线、14/24；数字走等宽', () => {
    const header = block('.turn-process {')
    expect(header).toContain('height: 33px')
    expect(header).toContain('padding: 0 0 8px')
    expect(header).toContain('border-bottom: 0.5px solid var(--separator-default)')
    expect(header).toContain('font-size: var(--text-body)')
    expect(header).toContain('line-height: 24px')
    expect(block('.turn-process__duration {')).toContain('font-family: var(--font-mono)')
    expect(css).toContain('.turn-process[data-open] .turn-process__chevron {')
    expect(css).toContain('transform: rotate(180deg)')
  })
})

describe('思考步骤组头（照 DSH 的 ProcessGroupHeader，2026-10-21）', () => {
  it('14/24 tertiary、gap 6、无边框；展开时组头下留 8px', () => {
    const header = block('.step-process {')
    expect(header).toContain('font-size: var(--text-body)')
    expect(header).toContain('line-height: 24px')
    expect(header).toContain('gap: 6px')
    expect(header).toContain('color: var(--text-tertiary)')
    expect(header).toContain('padding: 0')
    expect(block('.step-process[data-open] {')).toContain('padding-bottom: 8px')
  })

  it('左侧 16px 槽位：常态活动图标，hover / 展开换 chevron', () => {
    expect(block('.step-process__leading {')).toContain('width: 16px')
    expect(block('.step-process__leading {')).toContain('height: 16px')
    expect(block('.step-process__leading svg {')).toContain('width: 14px')
    expect(css).toContain('.step-process__chevron {\n  opacity: 0;\n}')
    expect(css).toContain('.step-process[data-open] .step-process__activity {')
    expect(css).toContain('.step-process[data-open] .step-process__chevron {')
  })
})

describe('过程组（照 DSH ChatGroupSeat，2026-10-21）', () => {
  it('组体上限 400px / 半屏，组内滚动，上下 24px 渐隐', () => {
    const body = block('.step-group__body {')
    expect(body).toContain('max-height: min(400px, 50vh)')
    expect(body).toContain('overflow-y: auto')
    expect(body).toContain('overscroll-behavior-y: auto')
    expect(body).toContain('scrollbar-gutter: stable')
    expect(css).toContain('.step-group__body[data-scroll-up] {')
    expect(css).toContain('.step-group__body[data-scroll-down] {')
    expect(block('.step-group__body[data-scroll-up] {')).toContain('24px')
  })

  it('收起是 hidden，不是卸载（滚动位置与卡片展开状态都还在）', () => {
    expect(block('.step-group__body[hidden] {')).toContain('display: none')
  })

  it('成员之间 6px；不分组时去掉上限', () => {
    expect(block('.step-group__content > * + * {')).toContain('margin-top: 6px')
    const flat = block('.step-group--flat .step-group__body {')
    expect(flat).toContain('max-height: none')
    expect(flat).toContain('overflow: visible')
  })

  it('没有过程行的轮：组头是静态的（不可点、不变色）', () => {
    expect(block('.turn-process:disabled {')).toContain('cursor: default')
    expect(block('.turn-process:disabled:hover {')).toContain('color: var(--text-tertiary)')
  })

  it('一轮是一个容器：轮内 6px、轮间 16px、回复上方 12px、轮组头下方 16px', () => {
    expect(block('.agent__turn {')).toContain('gap: 6px')
    expect(block('.agent__column {')).toContain('gap: 16px')
    expect(block('.agent__turn > .ai-msg--assistant[data-reply] {')).toContain('margin-top: 6px')
    expect(block('.agent__turn > .turn-process {')).toContain('margin-bottom: 10px')
  })
})
