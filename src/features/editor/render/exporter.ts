import { apply, boundsOf, corners, IDENTITY, invert, localMatrix, mul, outline, worldMatrix, type Box, type Mat } from '../model/geometry'
import type { DesignNode, Fill, Library, Tree } from '../model/types'
import { arrowHead, effectPadding, Renderer, type RenderOptions } from './renderer'
import { gradientLine, makeText, rgba, styled, textOffset, topFill } from './text'

export type ExportFormat = 'png' | 'jpg' | 'svg' | 'pdf'
const MAX_PIXELS = 16384 * 8192

export interface Region { box: Box; ids: string[] | null; parent: Mat; background?: string }
/** What to draw for one export: a single layer in its own space, or the whole page. */
export function regionFor(t: Tree, id: string | null, background?: string): Region {
  if (id) {
    const n = t.get(id)!
    const pad = visiblePadding(t, id)
    // Exported upright: the layer's own rotation is kept, its parents' is not.
    const b = boundsOf(corners(localMatrix(n), n.w, n.h))
    return { ids: [id], parent: IDENTITY, box: { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 } }
  }
  const pts = t.children(null).flatMap((c) => { const n = t.get(c)!; const p = visiblePadding(t, c); const b = boundsOf(corners(localMatrix(n), n.w, n.h)); return [{ x: b.x - p, y: b.y - p }, { x: b.x + b.w + p, y: b.y + b.h + p }] })
  const b = pts.length ? boundsOf(pts) : { x: 0, y: 0, w: 1, h: 1 }
  return { ids: null, parent: IDENTITY, box: { x: b.x - 40, y: b.y - 40, w: b.w + 80, h: b.h + 80 }, background }
}
const visiblePadding = (t: Tree, id: string) => { const n = t.get(id)!; return effectPadding(n) }

export function rasterize(t: Tree, lib: Library, opts: RenderOptions, r: Region, scale: number, matte?: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(r.box.w * scale)); canvas.height = Math.max(1, Math.round(r.box.h * scale))
  if (canvas.width * canvas.height > MAX_PIXELS) throw new Error('That export is too large for the browser. Choose a smaller scale.')
  const ctx = canvas.getContext('2d')!
  const bg = r.background ?? matte
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, canvas.width, canvas.height) }
  ctx.setTransform(scale, 0, 0, scale, -r.box.x * scale, -r.box.y * scale)
  const renderer = new Renderer(lib, opts)
  if (r.ids) for (const id of r.ids) renderer.drawNode(ctx, t, id)
  else renderer.drawChildren(ctx, t, null)
  return canvas
}
export const toBlob = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('The browser could not create that image'))), type, q))

export async function exportRegion(t: Tree, lib: Library, opts: RenderOptions, r: Region, format: ExportFormat, scale: number, transparent: boolean, dataUrl: (assetId: string) => Promise<string | null>): Promise<Blob> {
  if (format === 'svg') return new Blob([await toSVG(t, lib, r, scale, transparent, dataUrl)], { type: 'image/svg+xml' })
  const region = transparent && format === 'png' ? { ...r, background: undefined } : r
  const matte = format === 'jpg' || format === 'pdf' ? '#ffffff' : undefined
  if (format === 'pdf') {
    const { jsPDF } = await import('jspdf')
    const canvas = rasterize(t, lib, opts, region, Math.max(2, scale), matte)
    const w = r.box.w * 0.75 * scale, h = r.box.h * 0.75 * scale // CSS px to points
    const pdf = new jsPDF({ unit: 'pt', format: [w, h], orientation: w > h ? 'landscape' : 'portrait', compress: true })
    pdf.addImage(canvas, 'JPEG', 0, 0, w, h, undefined, 'SLOW')
    return pdf.output('blob')
  }
  return toBlob(rasterize(t, lib, opts, region, scale, matte), format === 'jpg' ? 'image/jpeg' : 'image/png', 0.92)
}

// ---------------------------------------------------------------- SVG
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const f = (v: number) => String(Math.round(v * 1000) / 1000)
const mat = (m: Mat) => `matrix(${m.map(f).join(' ')})`

export async function toSVG(t: Tree, lib: Library, r: Region, scale: number, transparent: boolean, dataUrl: (assetId: string) => Promise<string | null>) {
  const defs: string[] = [], fonts = new Set<string>(), images = new Map<string, { url: string; w: number; h: number } | null>()
  let n = 0
  const id = () => `g${++n}`
  const load = async (asset: string) => {
    if (!images.has(asset)) {
      const url = await dataUrl(asset)
      const dim = url ? await new Promise<{ w: number; h: number } | null>((res) => { const i = new Image(); i.onload = () => res({ w: i.naturalWidth || 300, h: i.naturalHeight || 300 }); i.onerror = () => res(null); i.src = url }) : null
      images.set(asset, url && dim ? { url, ...dim } : null)
    }
    return images.get(asset)
  }
  const fillMarkup = async (fill: Fill, d: string, w: number, h: number) => {
    if (fill.type === 'solid') return `<path d="${d}" fill="${fill.color}" fill-opacity="${f(fill.opacity)}"/>`
    const k = id()
    if (fill.type === 'image') {
      const img = await load(fill.assetId)
      if (!img) return ''
      defs.push(`<clipPath id="${k}"><path d="${d}"/></clipPath>`)
      let x = 0, y = 0, iw = w, ih = h
      if (fill.fit === 'tile') {
        defs.push(`<pattern id="${k}p" width="${img.w}" height="${img.h}" patternUnits="userSpaceOnUse"><image href="${img.url}" width="${img.w}" height="${img.h}"/></pattern>`)
        return `<path d="${d}" fill="url(#${k}p)" opacity="${f(fill.opacity)}"/>`
      }
      if (fill.fit === 'crop' && fill.crop) { iw = w / fill.crop.w; ih = h / fill.crop.h; x = -fill.crop.x * iw; y = -fill.crop.y * ih }
      else { const s = fill.fit === 'fit' ? Math.min(w / img.w, h / img.h) : Math.max(w / img.w, h / img.h); iw = img.w * s; ih = img.h * s; x = (w - iw) / 2; y = (h - ih) / 2 }
      return `<g clip-path="url(#${k})" opacity="${f(fill.opacity)}"><image href="${img.url}" x="${f(x)}" y="${f(y)}" width="${f(iw)}" height="${f(ih)}" preserveAspectRatio="none"/></g>`
    }
    const stops = fill.stops.map((s) => `<stop offset="${f(s.pos)}" stop-color="${s.color}" stop-opacity="${f(s.opacity)}"/>`).join('')
    if (fill.type === 'linear') { const l = gradientLine(fill, w, h); defs.push(`<linearGradient id="${k}" gradientUnits="userSpaceOnUse" x1="${f(l.x1)}" y1="${f(l.y1)}" x2="${f(l.x2)}" y2="${f(l.y2)}">${stops}</linearGradient>`) }
    else defs.push(`<radialGradient id="${k}" gradientUnits="userSpaceOnUse" cx="${f(w / 2)}" cy="${f(h / 2)}" r="${f(Math.max(w, h) / 2)}">${stops}</radialGradient>`)
    return `<path d="${d}" fill="url(#${k})" fill-opacity="${f(fill.opacity)}"/>`
  }
  const strokeMarkup = (node: DesignNode, d: string) => {
    const s = node.stroke
    if (!s || s.width <= 0) return ''
    const open = node.type === 'line' || node.type === 'arrow' || (node.type === 'path' && !node.path?.closed)
    let extra = '', width = s.width
    if (!open && s.align !== 'center') {
      const k = id(); width *= 2
      const p = s.width * 2 + 10
      defs.push(s.align === 'inside' ? `<clipPath id="${k}"><path d="${d}"/></clipPath>`
        : `<clipPath id="${k}"><path clip-rule="evenodd" d="M${-p} ${-p}H${f(node.w + p)}V${f(node.h + p)}H${-p}Z${d}"/></clipPath>`)
      extra = ` clip-path="url(#${k})"`
    }
    const at = `fill="none" stroke="${s.color}" stroke-opacity="${f(s.opacity)}" stroke-width="${f(width)}"`
    return `<path d="${d}" ${at}${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}${open ? ' stroke-linecap="round" stroke-linejoin="round"' : ''}${extra}/>`
      + (node.type === 'arrow' ? `<path d="${arrowHead(node)}" ${at} stroke-linecap="round" stroke-linejoin="round"/>` : '')
  }
  const filterFor = (node: DesignNode) => {
    const parts: string[] = [], over: string[] = []
    let src = 'SourceGraphic'
    ;(node.effects ?? []).filter((e) => e.visible !== false).forEach((e, i) => {
      if (e.type === 'layer-blur') { parts.push(`<feGaussianBlur in="${src}" stdDeviation="${f(e.blur / 2)}" result="blurred"/>`); src = 'blurred'; return }
      const grow = e.spread ? `<feMorphology in="SourceAlpha" operator="${(e.spread > 0) === (e.type === 'drop-shadow') ? 'dilate' : 'erode'}" radius="${f(Math.abs(e.spread))}" result="m${i}"/>` : ''
      const base = grow + `<feGaussianBlur in="${grow ? `m${i}` : 'SourceAlpha'}" stdDeviation="${f(e.blur / 2)}"/><feOffset dx="${f(e.x)}" dy="${f(e.y)}" result="o${i}"/>`
      if (e.type === 'drop-shadow') { parts.push(`${base}<feFlood flood-color="${e.color}" flood-opacity="${f(e.opacity)}"/><feComposite in2="o${i}" operator="in" result="s${i}"/>`); over.push(`s${i}`) }
      else { parts.push(`${base}<feFlood flood-color="${e.color}" flood-opacity="${f(e.opacity)}"/><feComposite in2="o${i}" operator="out"/><feComposite in2="SourceAlpha" operator="in" result="n${i}"/>`); over.push(`n${i}+`) }
    })
    if (!parts.length) return ''
    const k = id()
    const merge = [...over.filter((o) => !o.endsWith('+')), src, ...over.filter((o) => o.endsWith('+')).map((o) => o.slice(0, -1))]
    const pad = effectPadding(node) + 4
    defs.push(`<filter id="${k}" filterUnits="userSpaceOnUse" x="${f(-pad)}" y="${f(-pad)}" width="${f(node.w + pad * 2)}" height="${f(node.h + pad * 2)}" color-interpolation-filters="sRGB">${parts.join('')}<feMerge>${merge.map((m) => `<feMergeNode in="${m}"/>`).join('')}</feMerge></filter>`)
    return ` filter="url(#${k})"`
  }
  const list = async (ids: string[]): Promise<string> => {
    let out = ''
    for (let i = 0; i < ids.length; i++) {
      const c = t.get(ids[i])
      if (c?.isMask && c.visible !== false && i < ids.length - 1) {
        const k = id()
        defs.push(`<mask id="${k}" style="mask-type:alpha" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000">${await node(ids[i])}</mask>`)
        return out + `<g mask="url(#${k})">${await list(ids.slice(i + 1))}</g>`
      }
      out += await node(ids[i])
    }
    return out
  }
  const node = async (nid: string): Promise<string> => {
    const raw = t.get(nid)
    if (!raw || raw.visible === false) return ''
    const c = styled(raw, lib), d = outline(c), kids = t.children(nid)
    const at = `transform="${mat(localMatrix(c))}"${(c.opacity ?? 1) < 1 ? ` opacity="${f(c.opacity!)}"` : ''}${c.blend && c.blend !== 'source-over' ? ` style="mix-blend-mode:${c.blend}"` : ''}`
    if (c.type === 'group') return `<g ${at}${filterFor(c)}>${await list(kids)}</g>`
    if (c.type === 'text') return `<g ${at}${filterFor(c)}>${textMarkup(c)}</g>`
    const open = c.type === 'line' || c.type === 'arrow' || (c.type === 'path' && !c.path?.closed)
    let own = ''
    if (!open) for (const fill of c.fills ?? []) if (fill.visible !== false) own += await fillMarkup(fill, d, c.w, c.h)
    if (!kids.length) return `<g ${at}${filterFor(c)}>${own}${strokeMarkup(c, d)}</g>`
    let clip = ''
    if (c.clip !== false) { const k = id(); defs.push(`<clipPath id="${k}"><path d="${d}"/></clipPath>`); clip = ` clip-path="url(#${k})"` }
    return `<g ${at}><g${filterFor(c)}>${own}</g><g${clip}>${await list(kids)}</g>${strokeMarkup(c, d)}</g>`
  }
  const textMarkup = (c: DesignNode) => {
    const o = makeText(c) as unknown as { _textLines: string[][]; width: number; height: number; getHeightOfLine(i: number): number; _getLineLeftOffset(i: number): number; _fontSizeFraction: number; lineHeight: number; _fontSizeMult: number }
    const size = c.fontSize ?? 16, fam = c.fontFamily || 'Inter'
    fonts.add(`${fam}:${c.fontWeight ?? 400}:${c.italic ? 1 : 0}`)
    const top = topFill(c.fills)
    let paint = 'none', alpha = 1
    if (top?.type === 'solid') { paint = top.color; alpha = top.opacity }
    else if (top && top.type !== 'image') {
      const k = id(), l = gradientLine(top, c.w, c.h); alpha = top.opacity
      const stops = top.stops.map((s) => `<stop offset="${f(s.pos)}" stop-color="${s.color}" stop-opacity="${f(s.opacity)}"/>`).join('')
      defs.push(top.type === 'linear' ? `<linearGradient id="${k}" gradientUnits="userSpaceOnUse" x1="${f(l.x1)}" y1="${f(l.y1)}" x2="${f(l.x2)}" y2="${f(l.y2)}">${stops}</linearGradient>`
        : `<radialGradient id="${k}" gradientUnits="userSpaceOnUse" cx="${f(c.w / 2)}" cy="${f(c.h / 2)}" r="${f(Math.max(c.w, c.h) / 2)}">${stops}</radialGradient>`)
      paint = `url(#${k})`
    }
    let y = textOffset(c, o.height)
    const spans = o._textLines.map((line, i) => {
      const h = o.getHeightOfLine(i), base = y + (h / o.lineHeight) * (1 - o._fontSizeFraction)
      y += h
      return `<tspan x="${f(o._getLineLeftOffset(i))}" y="${f(base)}">${esc(line.join('')) || ' '}</tspan>`
    }).join('')
    const deco = [c.underline && 'underline', c.strike && 'line-through'].filter(Boolean).join(' ')
    return `<text xml:space="preserve" font-family="${esc(fam)}, sans-serif" font-size="${f(size)}" font-weight="${c.fontWeight ?? 400}"${c.italic ? ' font-style="italic"' : ''}${c.letterSpacing ? ` letter-spacing="${f(c.letterSpacing)}"` : ''}${deco ? ` text-decoration="${deco}"` : ''} fill="${paint}" fill-opacity="${f(alpha)}"${c.stroke?.width ? ` stroke="${c.stroke.color}" stroke-width="${f(c.stroke.width)}" paint-order="stroke"` : ''}>${spans}</text>`
  }
  const body = await list(r.ids ?? t.children(null))
  const { x, y, w, h } = r.box
  const css = [...fonts].map((k) => { const [a, b, i] = k.split(':'); return `@import url("https://fonts.googleapis.com/css2?family=${encodeURIComponent(a).replace(/%20/g, '+')}:${i === '1' ? 'ital,' : ''}wght@${i === '1' ? '1,' : ''}${b}&amp;display=swap");` }).join('')
  const bg = r.background && !transparent ? `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${rgbHex(r.background)}"/>` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${f(w * scale)}" height="${f(h * scale)}" viewBox="${f(x)} ${f(y)} ${f(w)} ${f(h)}">${css ? `<style>${css}</style>` : ''}<defs>${defs.join('')}</defs>${bg}${body}</svg>`
}
const rgbHex = (c: string) => (c.startsWith('#') ? c : rgba('#ffffff'))

/** Offset that turns page coordinates into a layer's parent space. */
export const intoParent = (t: Tree, parent: string | null, x: number, y: number) => apply(invert(mul(IDENTITY, worldMatrix(t, parent))), x, y)
