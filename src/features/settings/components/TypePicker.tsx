import '../identityRow.css'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Modal } from '../../../components/modals/Modal'
import type { AddTypeRegistration } from '../../../lib/connectorRegistry'

/**
 * 新增前先选类型（S2）：一组带图标的格子，内核的类型与插件注册的类型并排。
 *
 * 格子是按钮（名字就是类型名），方向键在格子之间移动（一次只有一个格子在 Tab 序里），
 * Enter / 空格选中。单例插件已经连上时格子标「已连接」，选它 = 定位到已有的那一行。
 */
export interface TypeOption {
  id: string
  label: string
  icon: ReactNode
  /** 名字下面一行很短的补充（例如兼容的库）；不是说明句 */
  hint?: string
  /** 单例已连接：标「已连接」 */
  connected?: boolean
  onPick: () => void
}

/** 网格的列数，与 `.type-grid` 的列一致（方向键上下按它跳行）。 */
const COLUMNS = 4

export function TypePicker({
  title,
  options,
  onClose,
}: {
  title: string
  options: TypeOption[]
  onClose: () => void
}) {
  const [active, setActive] = useState(0)
  const cells = useRef<(HTMLButtonElement | null)[]>([])
  const uid = useId()

  // 弹窗打开时先把焦点给自己的面板（DialogLayer 的 initialFocus），等它落定再交给第一个格子
  useEffect(() => {
    const frame = requestAnimationFrame(() => cells.current[0]?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])

  const move = (to: number) => {
    const next = Math.max(0, Math.min(options.length - 1, to))
    setActive(next)
    cells.current[next]?.focus()
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: COLUMNS,
      ArrowUp: -COLUMNS,
    }
    if (e.key in step) {
      e.preventDefault()
      move(active + step[e.key]!)
    } else if (e.key === 'Home') {
      e.preventDefault()
      move(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      move(options.length - 1)
    }
  }

  return (
    <Modal title={title} onClose={onClose} className="type-picker">
      <div className="type-grid" role="group" aria-label={title} onKeyDown={onKeyDown}>
        {options.map((o, i) => (
          <button
            key={o.id}
            ref={(el) => {
              cells.current[i] = el
            }}
            type="button"
            className="type-cell"
            tabIndex={i === active ? 0 : -1}
            // 名字就是类型名；补充一行与「已连接」作描述读出
            aria-labelledby={`${uid}-${i}-label`}
            aria-describedby={
              [o.hint && `${uid}-${i}-hint`, o.connected && `${uid}-${i}-state`]
                .filter(Boolean)
                .join(' ') || undefined
            }
            onFocus={() => setActive(i)}
            onClick={o.onPick}
          >
            <span className="type-cell__icon" aria-hidden="true">
              {o.icon}
            </span>
            <span className="type-cell__label" id={`${uid}-${i}-label`}>
              {o.label}
            </span>
            {o.hint && (
              <span className="type-cell__hint" id={`${uid}-${i}-hint`}>
                {o.hint}
              </span>
            )}
            {o.connected && (
              <span className="type-cell__state" id={`${uid}-${i}-state`}>
                <span className="id-row__dot" aria-hidden="true" />
                已连接
              </span>
            )}
          </button>
        ))}
      </div>
    </Modal>
  )
}

/**
 * 插件注册的类型 → 格子。单例的「已连没连」是 hook，所以每个插件类型一个组件来读，
 * 读到的结果交回给列表（render prop），列表照常按顺序排。
 */
export function PluginTypeOptions({
  types,
  onPicked,
  onLocate,
  children,
}: {
  types: AddTypeRegistration[]
  /** 选了一个没连上的插件类型（插件自己的流程已经开始） */
  onPicked: () => void
  /** 选了一个已连上的单例：定位到它那一行 */
  onLocate: (rowId: string) => void
  children: (options: TypeOption[]) => ReactNode
}) {
  return (
    <Collect types={types} done={[]} onPicked={onPicked} onLocate={onLocate} render={children} />
  )
}

/** 一个一个读（每层只调一个插件的 hook），读完交给 `render`。 */
function Collect({
  types,
  done,
  onPicked,
  onLocate,
  render,
}: {
  types: AddTypeRegistration[]
  done: TypeOption[]
  onPicked: () => void
  onLocate: (rowId: string) => void
  render: (options: TypeOption[]) => ReactNode
}) {
  if (types.length === 0) return <>{render(done)}</>
  const [head, ...rest] = types
  return (
    <ReadOne type={head!}>
      {(connected) => (
        <Collect
          types={rest}
          done={[
            ...done,
            {
              id: `plugin:${head!.id}`,
              label: head!.label,
              icon: head!.icon,
              connected,
              onPick: () => {
                if (connected) {
                  onLocate(head!.rowId ?? head!.id)
                } else {
                  head!.onAdd()
                  onPicked()
                }
              },
            },
          ]}
          onPicked={onPicked}
          onLocate={onLocate}
          render={render}
        />
      )}
    </ReadOne>
  )
}

function ReadOne({
  type,
  children,
}: {
  type: AddTypeRegistration
  children: (connected: boolean) => ReactNode
}) {
  const connected = type.useConnected?.() ?? false
  return <>{children(connected)}</>
}
