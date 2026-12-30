// Read-only, pan-and-zoom drawing of a page. Used for public links and version previews.
import { useEffect, useRef } from 'react'
import { clamp } from '@/lib/utils'
import { unionBounds } from '../model/geometry'
import type { Tree } from '../model/types'
import { Renderer } from '../render/renderer'

export function StaticViewer({ tree, renderer, background, version, className }: { tree: Tree; renderer: Renderer; background?: string; version?: unknown; className?: string }) {
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = host.current!, cv = canvas.current!
    let z = 1, x = 0, y = 0, frame = 0, fitted = false
    const fit = () => { const roots = tree.children(null); if (!roots.length || !el.clientWidth) return; const b = unionBounds(tree, roots), pad = Math.min(40, el.clientWidth * 0.06); z = clamp(Math.min((el.clientWidth - pad * 2) / (b.w || 1), (el.clientHeight - pad * 2) / (b.h || 1)), 0.02, 1); x = el.clientWidth / 2 - (b.x + b.w / 2) * z; y = el.clientHeight / 2 - (b.y + b.h / 2) * z; fitted = true }
    const paint = () => { frame = 0; const r = devicePixelRatio || 1, w = el.clientWidth, h = el.clientHeight; if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = w * r; cv.height = h * r } const c = cv.getContext('2d')!; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height); c.setTransform(z * r, 0, 0, z * r, x * r, y * r); renderer.drawChildren(c, tree, null, undefined, { x: -x / z, y: -y / z, w: w / z, h: h / z }) }
    const draw = () => { frame ||= requestAnimationFrame(paint) }
    const zoomAt = (k: number, px: number, py: number) => { const n = clamp(z * k, 0.02, 32); x = px - ((px - x) / z) * n; y = py - ((py - y) / z) * n; z = n; draw() }
    const wheel = (e: WheelEvent) => { e.preventDefault(); const r = el.getBoundingClientRect(); if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-clamp(e.deltaY, -60, 60) * 0.01), e.clientX - r.left, e.clientY - r.top); else { x -= e.deltaX; y -= e.deltaY; draw() } }
    const pts = new Map<number, { x: number; y: number }>()
    const down = (e: PointerEvent) => { el.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }) }
    const move = (e: PointerEvent) => {
      const p = pts.get(e.pointerId); if (!p) return
      const other = [...pts].find(([id]) => id !== e.pointerId)?.[1], r = el.getBoundingClientRect()
      if (other) { const d0 = Math.hypot(p.x - other.x, p.y - other.y), d1 = Math.hypot(e.clientX - other.x, e.clientY - other.y); zoomAt(d1 / (d0 || 1), (e.clientX + other.x) / 2 - r.left, (e.clientY + other.y) / 2 - r.top); x += (e.clientX - p.x) / 2; y += (e.clientY - p.y) / 2 } else { x += e.clientX - p.x; y += e.clientY - p.y }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); draw()
    }
    const up = (e: PointerEvent) => pts.delete(e.pointerId)
    const key = (e: KeyboardEvent) => { const c = el.getBoundingClientRect(); if (e.key === '+' || e.key === '=') zoomAt(1.25, c.width / 2, c.height / 2); else if (e.key === '-') zoomAt(0.8, c.width / 2, c.height / 2); else if (e.key === '0') { fit(); draw() } else if (e.key.startsWith('Arrow')) { x += e.key === 'ArrowLeft' ? 60 : e.key === 'ArrowRight' ? -60 : 0; y += e.key === 'ArrowUp' ? 60 : e.key === 'ArrowDown' ? -60 : 0; draw() } else return; e.preventDefault() }
    const o = new ResizeObserver(() => { if (!fitted) fit(); draw() }); o.observe(el); fit(); draw()
    const redraw = () => draw()
    el.addEventListener('wheel', wheel, { passive: false }); el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('keydown', key); el.addEventListener('redraw', redraw)
    return () => { o.disconnect(); cancelAnimationFrame(frame); el.removeEventListener('wheel', wheel); el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); el.removeEventListener('keydown', key); el.removeEventListener('redraw', redraw) }
  }, [tree, renderer])
  useEffect(() => { host.current?.dispatchEvent(new Event('redraw')) }, [version])
  return <div ref={host} role="img" tabIndex={0} aria-label="Design preview. Drag to move, scroll or pinch to zoom." className={`touch-none cursor-grab overflow-hidden bg-canvas active:cursor-grabbing ${className ?? ''}`} style={background ? { background } : undefined}><canvas ref={canvas} className="block size-full" /></div>
}
