import { Component, type ErrorInfo, type ReactNode } from 'react'
import { CrashFallback } from './CrashFallback'

/**
 * 出错边界（2026-10-29，交付计划 ③）。
 *
 * 交付级的定义不是"没有 bug"，是**出错时用户不丢方向**：一个组件抛错不该把侧栏和顶栏
 * 一起打白（原来没有边界，任何 render 异常都会让整棵树卸载 → 整窗白屏）。
 *
 * 两层：
 * - `scope="route"` —— 包在内容区（`AppShell` 的 `<Outlet/>` 外面），**只掉一块**；
 *   按 `routeIdentity` 建 key（换页**不重挂**，编辑器与对话的状态留着），
 *   `resetKey` 仍按完整 pathname 变 —— 换页时只把错误状态放掉，不重建子树。
 * - `scope="app"` —— 最外层兜底（连外壳都挂了才轮到它）。
 *
 * 兜底界面只做三件事：说清"哪一块出错了"（不写指路话）、给一个**重试**、给一个
 * **复制诊断信息**（这正是用户报障时最需要的东西）。文案遵循"少写文字"。
 *
 * 安全：诊断信息只含错误名/消息/栈、路由、UA、时间 —— **不含任何凭证、token、数据内容**。
 */
type Scope = 'route' | 'app'

interface Props {
  scope: Scope
  /** 出错时告诉用户"哪一块"（路由页给 pathname，外壳给 null）。 */
  context?: string
  /**
   * 出错状态的重置信号（路由页给完整 pathname）。
   *
   * 与 `key` 分开：`key` 用 `routeIdentity`（换页不重挂子树），这里用 pathname
   * （换页时把错误放掉、重试新的一页）—— 两者都按 pathname 的话，换页会把对话 /
   * 编辑器整棵重挂，展开动画重播一遍（用户 2026-11-16："左边的对话会抖动"）。
   */
  resetKey?: string
  children: ReactNode
}

interface State {
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // 只进控制台：桌面端的日志落盘还没做，
    // 这里不伪造"已上报"。
    console.error(`[ErrorBoundary:${this.props.scope}]`, error, info.componentStack)
  }

  componentDidUpdate(prev: Props) {
    // 路由换了（含换页）：把错误放掉，让新一页重新渲染 —— 但**不**重建子树。
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.reset()
  }

  private reset = () => this.setState({ error: null })

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    const where = this.props.scope === 'app' ? '应用' : (this.props.context ?? '这一块')
    return (
      <CrashFallback
        scope={this.props.scope}
        where={where}
        message={error.message}
        stack={error.stack}
        onRetry={this.reset}
        onReload={() => window.location.reload()}
      />
    )
  }
}
