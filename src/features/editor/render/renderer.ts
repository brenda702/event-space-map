// Draws layers to any 2D canvas. The editor, thumbnails, exports, version
// previews and the prototype player all use this one implementation.
import { apply, boundsOf, corners, intersects, localMatrix, mul, outline, IDENTITY, type Box, type Mat } from '../model/geometry'
import type { DesignNode, Effect, Fill, Library, Tree } from '../model/types'
import { gradientLine, rgba, styled, TextCache, textOffset } from './text'

export interface RenderOptions {
  image(assetId: string): HTMLImageElement | undefined
  /** Layer left out of the drawing, e.g. text while it is being typed. */
  hidden?: string | null
}
type Ctx = CanvasRenderingContext2D
const FAR = 20000 // shapes are drawn this far away when only their shadow is wanted

const pool: HTMLCanvasElement[] = []
const scaleOf = (c: Ctx) => { const t = c.getTransform(); return Math.hypot(t.a, t.b) || 1 }

export class Renderer {
  texts = new TextCache()
  constructor(public lib: Library, public opts: RenderOptions) {}

  drawChildren(ctx: Ctx, t: Tree, parent: string | null, world: Mat = IDENTITY, cull?: Box) {
    this.drawList(ctx, t, t.children(parent), world, cull)
  }
  private drawList(ctx: Ctx, t: Tree, ids: string[], world: Mat, cull?: Box) {
    for (let i = 0; i < ids.length; i++) {
      const n = t.get(ids[i])
      if (n?.isMask && n.visible !== false && i < ids.length - 1) {
        // The mask shows through only where the layers above it overlap its shape.
        this.layer(ctx, null, (c) => {
          this.drawList(c, t, ids.slice(i + 1), world, cull)
          this.layer(c, null, (m) => this.drawNode(m, t, ids[i], world, cull), { op: 'destination-in' })
        })
        return
      }
      this.drawNode(ctx, t, ids[i], world, cull)
    }
  }

  drawNode(ctx: Ctx, t: Tree, id: string, world: Mat = IDENTITY, cull?: Box) {
    const raw = t.get(id)
    if (!raw || raw.visible === false || id === this.opts.hidden || (raw.opacity ?? 1) <= 0) return
    const n = styled(raw, this.lib)
    const local = localMatrix(n), m = mul(world, local)
    const kids = t.children(id)
    const pad = effectPadding(n)
    let clipped = n.type !== 'group' && n.clip !== false
    if (cull) {
      const b = boundsOf(corners(m, n.w, n.h))
      const box = { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 }
      if (!intersects(box, cull)) { if (!kids.length || clipped) return }
    }
    ctx.save()
    ctx.transform(...local)
    const blur = n.effects?.find((e) => e.type === 'layer-blur' && e.visible !== false && e.blur > 0)
    const alpha = n.opacity ?? 1
    const blended = !!n.blend && n.blend !== 'source-over'
    const paintsOnce = !kids.length && (n.fills?.length ?? 0) + (n.stroke ? 1 : 0) + (n.effects?.length ?? 0) <= 1
    const body = (c: Ctx) => {
      if (n.type === 'text') this.drawText(c, n, raw)
      else if (n.type !== 'group') this.drawShape(c, n)
      if (kids.length) {
        c.save()
        if (clipped) c.clip(new Path2D(outline(n)))
        this.drawChildren(c, t, id, m, cull)
        c.restore()
        if (n.type !== 'group' && n.stroke) this.drawStroke(c, n, new Path2D(outline(n)))
      }
    }
    if (blended || blur || (alpha < 1 && !paintsOnce)) {
      const region = kids.length && !clipped ? null : { x: -pad, y: -pad, w: n.w + pad * 2, h: n.h + pad * 2 }
      this.layer(ctx, region, body, { alpha, op: n.blend, blur: blur && blur.type === 'layer-blur' ? blur.blur : 0 })
    } else { ctx.globalAlpha *= alpha; body(ctx) }
    ctx.restore()
  }

  /** Paints into an offscreen canvas, then composites it as a single image. */
  private layer(ctx: Ctx, region: Box | null, fn: (c: Ctx) => void, o: { alpha?: number; op?: GlobalCompositeOperation; blur?: number } = {}) {
    const T = ctx.getTransform(), W = ctx.canvas.width, H = ctx.canvas.height
    let x = 0, y = 0, w = W, h = H
    if (region) {
      const b = boundsOf(corners([T.a, T.b, T.c, T.d, T.e, T.f], 1, 1).map((_, i) => apply([T.a, T.b, T.c, T.d, T.e, T.f], region.x + (i === 1 || i === 2 ? region.w : 0), region.y + (i > 1 ? region.h : 0))))
      x = Math.max(0, Math.floor(b.x) - 1); y = Math.max(0, Math.floor(b.y) - 1)
      w = Math.min(W, Math.ceil(b.x + b.w) + 1) - x; h = Math.min(H, Math.ceil(b.y + b.h) + 1) - y
      if (w <= 0 || h <= 0) return
    }
    const canvas = pool.pop() ?? document.createElement('canvas')
    canvas.width = w; canvas.height = h
    const c = canvas.getContext('2d')!
    c.setTransform(T.a, T.b, T.c, T.d, T.e - x, T.f - y)
    fn(c)
    ctx.save()
    const s = scaleOf(ctx)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha *= o.alpha ?? 1
    if (o.op) ctx.globalCompositeOperation = o.op
    if (o.blur) ctx.filter = `blur(${(o.blur * s) / 2}px)`
    ctx.drawImage(canvas, x, y)
    ctx.restore()
    canvas.width = canvas.height = 1
    if (pool.length < 6) pool.push(canvas)
  }

  private drawShape(ctx: Ctx, n: DesignNode) {
    const path = new Path2D(outline(n))
    const open = n.type === 'line' || n.type === 'arrow' || (n.type === 'path' && !n.path?.closed)
    const fills = open ? [] : (n.fills ?? []).filter((f) => f.visible !== false)
    const drop = (n.effects ?? []).filter((e): e is Extract<Effect, { type: 'drop-shadow' | 'inner-shadow' }> => e.type !== 'layer-blur' && e.visible !== false)
    for (const e of drop) if (e.type === 'drop-shadow') this.shadow(ctx, e, () => {
      if (fills.length) {
        if (e.spread) { ctx.translate(n.w / 2, n.h / 2); ctx.scale(Math.max(0, 1 + (2 * e.spread) / (n.w || 1)), Math.max(0, 1 + (2 * e.spread) / (n.h || 1))); ctx.translate(-n.w / 2, -n.h / 2) }
        ctx.fillStyle = '#000'; ctx.fill(path)
      } else if (n.stroke) this.drawStroke(ctx, { ...n, stroke: { ...n.stroke, opacity: 1 } }, path)
    })
    for (const f of fills) this.fill(ctx, f, path, n.w, n.h)
    if (fills.length) for (const e of drop) if (e.type === 'inner-shadow') {
      ctx.save(); ctx.clip(path)
      this.shadow(ctx, e, () => {
        const hole = new Path2D(); hole.rect(-n.w - 500, -n.h - 500, n.w * 3 + 1000, n.h * 3 + 1000)
        const s = Math.max(0, e.spread)
        hole.addPath(path, new DOMMatrix([1 - (2 * s) / (n.w || 1), 0, 0, 1 - (2 * s) / (n.h || 1), s, s]))
        ctx.fillStyle = '#000'; ctx.fill(hole, 'evenodd')
      })
      ctx.restore()
    }
    this.drawStroke(ctx, n, path)
  }
  private shadow(ctx: Ctx, e: { x: number; y: number; blur: number; color: string; opacity: number }, draw: () => void) {
    const s = scaleOf(ctx), T = ctx.getTransform()
    ctx.save()
    ctx.setTransform(T.a, T.b, T.c, T.d, T.e - FAR, T.f)
    ctx.shadowColor = rgba(e.color, e.opacity); ctx.shadowBlur = e.blur * s
    ctx.shadowOffsetX = FAR + e.x * s; ctx.shadowOffsetY = e.y * s
    draw()
    ctx.restore()
  }

  fill(ctx: Ctx, f: Fill, path: Path2D, w: number, h: number) {
    if (f.type === 'solid') { ctx.fillStyle = rgba(f.color, f.opacity); ctx.fill(path); return }
    ctx.save()
    ctx.globalAlpha *= f.opacity
    if (f.type === 'image') {
      const img = this.opts.image(f.assetId)
      ctx.clip(path)
      if (!img || !img.naturalWidth) { ctx.fillStyle = 'rgba(140,140,150,0.25)'; ctx.fillRect(0, 0, w, h); ctx.restore(); return }
      const iw = img.naturalWidth, ih = img.naturalHeight
      ctx.imageSmoothingQuality = 'high'
      if (f.fit === 'tile') {
        const p = ctx.createPattern(img, 'repeat'); if (p) { ctx.fillStyle = p; ctx.fillRect(0, 0, w, h) }
      } else if (f.fit === 'crop' && f.crop) {
        ctx.drawImage(img, f.crop.x * iw, f.crop.y * ih, f.crop.w * iw, f.crop.h * ih, 0, 0, w, h)
      } else {
        const k = f.fit === 'fit' ? Math.min(w / iw, h / ih) : Math.max(w / iw, h / ih)
        ctx.drawImage(img, (w - iw * k) / 2, (h - ih * k) / 2, iw * k, ih * k)
      }
    } else {
      let g: CanvasGradient
      if (f.type === 'linear') { const l = gradientLine(f, w, h); g = ctx.createLinearGradient(l.x1, l.y1, l.x2, l.y2) }
      else g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) / 2 || 1)
      for (const s of f.stops) g.addColorStop(Math.min(1, Math.max(0, s.pos)), rgba(s.color, s.opacity))
      ctx.fillStyle = g; ctx.fill(path)
    }
    ctx.restore()
  }

  private drawStroke(ctx: Ctx, n: DesignNode, path: Path2D) {
    const s = n.stroke
    if (!s || s.width <= 0) return
    ctx.save()
    const open = n.type === 'line' || n.type === 'arrow' || (n.type === 'path' && !n.path?.closed)
    ctx.strokeStyle = rgba(s.color, s.opacity)
    ctx.lineWidth = s.width
    ctx.lineJoin = n.type === 'path' ? 'round' : 'miter'; ctx.lineCap = open && n.type !== 'arrow' ? 'round' : 'butt'
    if (s.dash) ctx.setLineDash([s.dash, s.dash])
    if (!open && s.align !== 'center') {
      ctx.lineWidth = s.width * 2
      if (s.align === 'inside') ctx.clip(path)
      else { const o = new Path2D(); const p = s.width * 2 + 10; o.rect(-p, -p, n.w + p * 2, n.h + p * 2); o.addPath(path); ctx.clip(o, 'evenodd') }
    }
    ctx.stroke(path)
    if (n.type === 'arrow') {
      const a = arrowHead(n); ctx.setLineDash([]); ctx.lineCap = 'round'; ctx.lineJoin = 'round'
      ctx.stroke(new Path2D(a))
    }
    ctx.restore()
  }

  private drawText(ctx: Ctx, n: DesignNode, raw: DesignNode) {
    if ((n.fontSize ?? 16) * scaleOf(ctx) < 2.2) { // illegible at this zoom: a bar is much cheaper
      ctx.globalAlpha *= 0.35; ctx.fillStyle = '#888'; ctx.fillRect(0, n.h * 0.2, n.w, n.h * 0.6); return
    }
    const o = this.texts.get(raw, this.lib)
    ctx.translate(0, textOffset(n, o.height))
    for (const e of n.effects ?? []) if (e.type === 'drop-shadow' && e.visible !== false) this.shadow(ctx, e, () => o.render(ctx))
    o.render(ctx)
  }
}
export function arrowHead(n: DesignNode) {
  const size = Math.min(n.w, Math.max(6, (n.stroke?.width ?? 1) * 4)), y = n.h / 2
  return `M${n.w - size} ${y - size * 0.6}L${n.w} ${y}L${n.w - size} ${y + size * 0.6}`
}
export function effectPadding(n: DesignNode) {
  let p = n.stroke && n.stroke.align !== 'inside' ? n.stroke.width * (n.type === 'arrow' ? 3 : 1) : 0
  for (const e of n.effects ?? []) if (e.visible !== false) p = Math.max(p, e.type === 'layer-blur' ? e.blur * 1.5 : e.type === 'drop-shadow' ? Math.max(Math.abs(e.x), Math.abs(e.y)) + e.blur + Math.max(0, e.spread) : 0)
  return p
}
