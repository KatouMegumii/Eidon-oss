import { createElement } from 'react'
import type { ReactNode } from 'react'
import type { ChartStyle } from '../../lib/chartProps'
import type { Rect } from './chartScale'

export interface LabelSpec {
  key: string
  x: number
  y: number
  text: string
  anchor?: 'start' | 'middle' | 'end'
  angle?: number
  baseline?: 'middle'
}

export function labelNode(spec: LabelSpec, size: number, fill?: string): ReactNode {
  const transform = spec.angle ? `rotate(${spec.angle} ${spec.x} ${spec.y})` : undefined
  const props = {
    key: spec.key,
    x: spec.x,
    y: spec.y,
    textAnchor: spec.anchor ?? 'middle',
    dominantBaseline: spec.baseline,
    fontSize: size,
    transform,
    style: fill ? { fill } : undefined,
  }
  return createElement('text', props, spec.text)
}

export function axisTitleNodes(
  style: ChartStyle,
  rect: Rect,
  width: number,
  height: number,
  horizontal: boolean,
  hasRight: boolean,
  fill: string | undefined,
): ReactNode[] {
  const size = style.axis_size
  const midX = rect.x + rect.w / 2
  const midY = rect.y + rect.h / 2
  const specs: LabelSpec[] = []
  const xTitle = style.x_title.trim()
  const yTitle = style.y_title.trim()
  const rightTitle = style.right_title.trim()
  if (xTitle) {
    specs.push(
      horizontal
        ? { key: 'xt', x: size, y: midY, text: xTitle, angle: -90 }
        : { key: 'xt', x: midX, y: height - 2, text: xTitle },
    )
  }
  if (yTitle) {
    specs.push(
      horizontal
        ? { key: 'yt', x: midX, y: height - 2, text: yTitle }
        : { key: 'yt', x: size, y: midY, text: yTitle, angle: -90 },
    )
  }
  if (rightTitle && !horizontal && hasRight) {
    specs.push({ key: 'rt', x: width - 2, y: midY, text: rightTitle, angle: 90 })
  }
  return specs.map((spec) => labelNode(spec, size, fill))
}
