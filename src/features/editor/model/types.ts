export type NodeType = 'frame' | 'group' | 'rect' | 'ellipse' | 'polygon' | 'star' | 'line' | 'arrow' | 'path' | 'text' | 'instance'

export interface Stop { pos: number; color: string; opacity: number }
export interface Crop { x: number; y: number; w: number; h: number }
export type Fill = { visible?: boolean } & (
  | { type: 'solid'; color: string; opacity: number }
  | { type: 'linear' | 'radial'; stops: Stop[]; angle: number; opacity: number }
  | { type: 'image'; assetId: string; fit: 'fill' | 'fit' | 'tile' | 'crop'; crop?: Crop; opacity: number }
)
export interface Stroke { color: string; opacity: number; width: number; align: 'inside' | 'center' | 'outside'; dash?: number }
export type Effect = { visible?: boolean } & (
  | { type: 'drop-shadow' | 'inner-shadow'; x: number; y: number; blur: number; spread: number; color: string; opacity: number }
  | { type: 'layer-blur'; blur: number }
)
export interface PathPoint { x: number; y: number; ix?: number; iy?: number; ox?: number; oy?: number }
export interface PathData { points: PathPoint[]; closed: boolean; w: number; h: number }
export interface AutoLayout {
  mode: 'horizontal' | 'vertical'
  gap: number
  padT: number; padR: number; padB: number; padL: number
  align: 'start' | 'center' | 'end'
  justify: 'start' | 'center' | 'end' | 'between'
  hugW: boolean; hugH: boolean
}
export type ConstraintH = 'left' | 'right' | 'both' | 'center' | 'scale'
export type ConstraintV = 'top' | 'bottom' | 'both' | 'center' | 'scale'
export type TransitionKind = 'instant' | 'dissolve' | 'slide-left' | 'slide-right' | 'slide-up' | 'slide-down'
export interface Interaction {
  id: string
  trigger: 'click' | 'hover' | 'delay'
  delay?: number
  action: 'navigate' | 'overlay' | 'close' | 'back'
  target?: string
  transition: TransitionKind
  duration: number
}
export interface ComponentMeta { key: string; setKey?: string; props?: Record<string, string> }
export interface TextStyle {
  fontFamily?: string; fontWeight?: number; italic?: boolean; fontSize?: number
  letterSpacing?: number; lineHeight?: number
}
export interface DesignNode extends TextStyle {
  id: string
  type: NodeType
  name: string
  parentId: string | null
  order: number
  x: number; y: number; w: number; h: number
  rotation: number
  flipX?: boolean; flipY?: boolean
  opacity?: number
  visible?: boolean
  locked?: boolean
  blend?: GlobalCompositeOperation
  fills?: Fill[]
  stroke?: Stroke | null
  effects?: Effect[]
  radius?: number
  radii?: [number, number, number, number] | null
  sides?: number
  starRatio?: number
  path?: PathData
  clip?: boolean
  isMask?: boolean
  lockAspect?: boolean
  // text
  text?: string
  textAlign?: 'left' | 'center' | 'right' | 'justify'
  textAlignV?: 'top' | 'middle' | 'bottom'
  textResize?: 'auto' | 'height' | 'fixed'
  underline?: boolean
  strike?: boolean
  // layout
  layout?: AutoLayout | null
  fillW?: boolean; fillH?: boolean
  constraintH?: ConstraintH; constraintV?: ConstraintV
  // design system links
  fillStyle?: string | null; textStyle?: string | null; effectStyle?: string | null
  radiusToken?: string | null; gapToken?: string | null
  component?: ComponentMeta | null
  key?: string
  // instances
  componentKey?: string
  componentFile?: string | null
  overrides?: Record<string, Partial<DesignNode>>
  // prototype
  interactions?: Interaction[]
}
export type Patch = Partial<DesignNode>

export interface CanvasData { version: 1; background?: string; nodes: DesignNode[] }

export interface ComponentDef {
  key: string; fileId: string | null; name: string; setKey?: string | null
  props: Record<string, string>
  data: { nodes: DesignNode[]; deleted?: boolean }
}
export type StyleKind = 'color' | 'text' | 'effect' | 'number'
export interface DesignStyle { key: string; kind: StyleKind; name: string; value: { fills?: Fill[]; text?: TextStyle; effects?: Effect[]; number?: number } }

export interface Tree { get(id: string): DesignNode | undefined; children(id: string | null): string[] }
export interface MutableTree extends Tree {
  set(id: string, patch: Patch): void
  /** Instances lay out their own contents when resolved, so layout must not reach into them. */
  sealed?: boolean
}
export interface Library {
  component(key: string, fileId: string | null | undefined): ComponentDef | undefined
  style(key: string | null | undefined): DesignStyle | undefined
  measure(node: DesignNode): { w: number; h: number }
  version: number
}
export const ROOT = '$root'
export const TEXT_PROPS = ['text', 'fontFamily', 'fontWeight', 'fontSize', 'italic', 'letterSpacing', 'lineHeight', 'textResize', 'textStyle'] as const
export const isContainer = (n?: DesignNode) => !!n && (n.type === 'frame' || n.type === 'group' || n.type === 'instance')
export const isVirtual = (id: string) => id.includes('/')
