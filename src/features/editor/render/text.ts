import { cache, FabricText, Gradient, IText, Textbox, type TextboxProps } from 'fabric'
import { apply, rad, type Mat } from '../model/geometry'
import type { DesignNode, Fill, Library } from '../model/types'

export const FONT_FALLBACK = '"Inter Variable", system-ui, sans-serif'
export const family = (f?: string) => (!f || f === 'Inter' ? 'Inter Variable' : f)

/** Layer with its linked styles and tokens applied. */
export function styled(n: DesignNode, lib: Library): DesignNode {
  if (!n.fillStyle && !n.textStyle && !n.effectStyle && !n.radiusToken && !n.gapToken) return n
  const out = { ...n }
  const f = lib.style(n.fillStyle)?.value.fills; if (f) out.fills = f
  const e = lib.style(n.effectStyle)?.value.effects; if (e) out.effects = e
  const t = lib.style(n.textStyle)?.value.text; if (t) Object.assign(out, t)
  const r = lib.style(n.radiusToken)?.value.number; if (r !== undefined) { out.radius = r; out.radii = null }
  return out
}
export function rgba(hex: string, a = 1) {
  const v = parseInt(hex.slice(1), 16) || 0
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${Math.round(a * 1000) / 1000})`
}
export const topFill = (fills?: Fill[]) => fills?.filter((f) => f.visible !== false && f.type !== 'image').at(-1)

export function gradientLine(f: { angle: number }, w: number, h: number) {
  const c = Math.cos(rad(f.angle)), s = Math.sin(rad(f.angle)), r = (Math.abs(w * c) + Math.abs(h * s)) / 2
  return { x1: w / 2 - c * r, y1: h / 2 - s * r, x2: w / 2 + c * r, y2: h / 2 + s * r }
}
function paint(f: Fill | undefined, w: number, h: number) {
  if (!f || f.type === 'image') return 'rgba(0,0,0,0)'
  if (f.type === 'solid') return rgba(f.color, f.opacity)
  const colorStops = f.stops.map((s) => ({ offset: s.pos, color: rgba(s.color, s.opacity * f.opacity) }))
  return f.type === 'linear'
    ? new Gradient({ type: 'linear', gradientUnits: 'pixels', coords: gradientLine(f, w, h), colorStops })
    : new Gradient({ type: 'radial', gradientUnits: 'pixels', coords: { x1: w / 2, y1: h / 2, r1: 0, x2: w / 2, y2: h / 2, r2: Math.max(w, h) / 2 }, colorStops })
}
function props(n: DesignNode): Partial<TextboxProps> {
  const size = n.fontSize ?? 16
  return {
    fontFamily: `${family(n.fontFamily)}`, fontWeight: n.fontWeight ?? 400, fontStyle: n.italic ? 'italic' : 'normal', fontSize: size,
    charSpacing: ((n.letterSpacing ?? 0) / size) * 1000, lineHeight: (n.lineHeight ?? 1.3) / 1.13, textAlign: n.textAlign ?? 'left',
    underline: !!n.underline, linethrough: !!n.strike, objectCaching: false, originX: 'left', originY: 'top', left: 0, top: 0,
    strokeWidth: n.stroke?.width ?? 0, stroke: n.stroke?.width ? rgba(n.stroke.color, n.stroke.opacity) : null, paintFirst: 'stroke', strokeUniform: true,
  }
}
export function makeText(n: DesignNode, editable = false): FabricText {
  const wrap = n.textResize === 'height' || n.textResize === 'fixed'
  const text = n.text ?? ''
  const p = props(n)
  const o = wrap ? new Textbox(text, { ...p, width: Math.max(n.w, 1) }) : editable ? new IText(text, p) : new FabricText(text, p)
  o.set('fill', paint(topFill(n.fills), o.width, o.height))
  return o as unknown as FabricText
}

const sizes = new Map<string, { w: number; h: number }>()
/** Call after a web font finishes loading: cached sizes were taken with a fallback. */
export function forgetMeasurements() { sizes.clear(); cache.clearFontCache() }
export function measureText(raw: DesignNode, lib: Library) {
  const n = styled(raw, lib)
  const wrap = n.textResize === 'height' || n.textResize === 'fixed'
  const key = JSON.stringify([n.text, n.fontFamily, n.fontWeight, n.italic, n.fontSize, n.letterSpacing, n.lineHeight, wrap ? Math.round(n.w * 100) : 0])
  let s = sizes.get(key)
  if (!s) {
    const o = makeText({ ...n, stroke: null, fills: [] })
    s = { w: wrap ? n.w : Math.max(1, Math.ceil(o.width * 100) / 100), h: Math.max(1, Math.ceil(o.height * 100) / 100) }
    if (sizes.size > 4000) sizes.clear()
    sizes.set(key, s)
  }
  return s
}

export class TextCache {
  private map = new Map<string, { node: DesignNode; version: number; obj: FabricText }>()
  get(raw: DesignNode, lib: Library) {
    let c = this.map.get(raw.id)
    if (!c || c.node !== raw || c.version !== lib.version) {
      if (this.map.size > 3000) this.map.clear()
      c = { node: raw, version: lib.version, obj: makeText(styled(raw, lib)) }
      this.map.set(raw.id, c)
    }
    return c.obj
  }
  clear() { this.map.clear() }
}
export const textOffset = (n: DesignNode, height: number) =>
  n.textResize === 'fixed' && n.textAlignV && n.textAlignV !== 'top' ? (n.h - height) / (n.textAlignV === 'middle' ? 2 : 1) : 0
export const origin = (m: Mat) => apply(m, 0, 0)
