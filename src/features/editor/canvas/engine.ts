// The interactive canvas. Fabric supplies the canvas, viewport, culling and
// text editing; each top-level layer is one Fabric object that draws its whole
// subtree. Selection, handles and guides live on a separate overlay canvas, so
// hovering or selecting never repaints the artwork.
import { Canvas, FabricObject, IText, Textbox } from 'fabric'
import { clamp, round } from '@/lib/utils'
import { createNode, applySize, duplicateSelection, finishCreate } from '../actions'
import type { FileSession } from '../collab/session'
import type { DocModel } from '../model/doc'
import {
  apply, boundsOf, contains, corners, decompose, descendants, IDENTITY, invert, localMatrix, mul, nearestOnSegment, normAngle, outline, pathNode, pathString,
  simplify, smooth, splitSegment, topmost, unionBounds, worldBounds, worldMatrix, type Box, type Mat, type Pt,
} from '../model/geometry'
import { isVirtual, type DesignNode, type NodeType, type Patch, type PathPoint } from '../model/types'
import { effectPadding, Renderer } from '../render/renderer'
import { makeText, styled, textOffset } from '../render/text'
import { canEdit, ed, live, select, set, useEditor, type Tool } from '../store'
import { dropTarget, hitTest, localPoint, marqueeHits, pickTarget } from './hit'
import { Snapper } from './snap'

const HANDLE = 8, ROTATE_BAND = 18, RULER = 20
type Handle = { kind: 'resize'; hx: number; hy: number } | { kind: 'rotate' } | { kind: 'end'; which: 0 | 1 } | { kind: 'link'; id: string }
interface Drag { move(p: Pt, e: PointerEvent): void; end(p: Pt, e: PointerEvent): void; cancel?(): void; cursor?: string; keepsTouch?: boolean }
interface PenState { points: PathPoint[]; hover: Pt | null }

class SceneObject extends FabricObject {
  static type = 'GridwellScene'
  constructor(readonly nodeId: string, private engine: CanvasEngine) {
    super({ originX: 'left', originY: 'top', selectable: false, evented: false, objectCaching: false, strokeWidth: 0 })
    this.sync()
  }
  sync() {
    const { model } = this.engine
    const n = model.get(this.nodeId)
    if (!n) return
    let b = worldBounds(model, this.nodeId), pad = effectPadding(n)
    if (n.type === 'group' || n.clip === false) {
      const inner = descendants(model, this.nodeId)
      for (const id of inner) { const k = model.get(id); if (k) pad = Math.max(pad, effectPadding(k)) }
      if (inner.length) b = unionBounds(model, [this.nodeId, ...inner])
    }
    this.set({ left: b.x - pad, top: b.y - pad, width: Math.max(1, b.w + pad * 2), height: Math.max(1, b.h + pad * 2) })
    this.setCoords()
  }
  override render(ctx: CanvasRenderingContext2D) {
    if (this.canvas && !this.isOnScreen()) return
    this.engine.renderer.drawNode(ctx, this.engine.model, this.nodeId, IDENTITY, this.engine.view())
  }
}

export class CanvasEngine {
  model: DocModel
  renderer: Renderer
  private canvas: Canvas
  private overlay = document.createElement('canvas')
  private scene = new Map<string, SceneObject>()
  private width = 1; private height = 1
  private drag: Drag | null = null
  private last: Pt = { x: 0, y: 0 }
  private space = false
  private touches = new Map<number, Pt>()
  private pinch: { d: number; mid: Pt } | null = null
  private marquee: Box | null = null
  private pen: PenState | null = null
  private pencil: Pt[] | null = null
  private link: { from: string; to: Pt; target: string | null } | null = null
  private insertion: { a: Pt; b: Pt } | null = null
  private dropFrame: string | null = null
  private anchor = -1
  private editing: { id: string; obj: IText; done(): void } | null = null
  private overlayFrame = 0
  private observer: ResizeObserver
  private views = new Map<string, number[]>()
  private unsubscribe: () => void
  private fitted = false
  private pencilStroke = false

  constructor(private host: HTMLElement, private session: FileSession) {
    this.model = session.model
    this.renderer = new Renderer(session.lib, { image: session.assets.image })
    const el = document.createElement('canvas')
    host.append(el)
    this.canvas = new Canvas(el, { selection: false, renderOnAddRemove: false, preserveObjectStacking: true, fireRightClick: false, stopContextMenu: false, uniformScaling: false, targetFindTolerance: 4, skipOffscreen: true })
    this.canvas.wrapperEl.style.position = 'absolute'
    Object.assign(this.overlay.style, { position: 'absolute', inset: '0', pointerEvents: 'none', width: '100%', height: '100%' })
    this.overlay.dataset.testid = 'overlay'
    host.append(this.overlay)
    this.canvas.on('after:render', () => this.renderOverlay())
    this.canvas.on('text:changed', () => this.textChanged())
    // Fabric still uses the object after this event, so clean up once it is done.
    this.canvas.on('text:editing:exited', () => { const e = this.editing; queueMicrotask(() => { if (e && this.editing === e) this.endTextEdit() }) })
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(host)
    host.addEventListener('pointerdown', this.onDown, true)
    addEventListener('pointermove', this.onMove)
    addEventListener('pointerup', this.onUp); addEventListener('pointercancel', this.onCancel)
    host.addEventListener('dblclick', this.onDouble, true)
    host.addEventListener('wheel', this.onWheel, { passive: false })
    host.addEventListener('pointerleave', () => { if (!this.drag) { live.hover = null; this.renderOverlay() } })
    addEventListener('keydown', this.onKey, true); addEventListener('keyup', this.onKeyUp); addEventListener('blur', this.onBlur)
    this.unsubscribe = useEditor.subscribe((s, p) => {
      if (s.tool !== p.tool) this.toolChanged(s.tool)
      if (s.selection !== p.selection) { if (s.editingPath && !s.selection.includes(s.editingPath)) set({ editingPath: null }); session.selectionChanged() }
      if (s.editingPath !== p.editingPath) this.anchor = -1
      this.renderOverlay()
    })
    this.resize()
  }
  destroy() {
    this.endTextEdit(); this.unsubscribe(); this.observer.disconnect(); cancelAnimationFrame(this.overlayFrame)
    removeEventListener('pointermove', this.onMove); removeEventListener('pointerup', this.onUp); removeEventListener('pointercancel', this.onCancel)
    removeEventListener('keydown', this.onKey, true); removeEventListener('keyup', this.onKeyUp); removeEventListener('blur', this.onBlur)
    void this.canvas.dispose(); this.host.replaceChildren()
  }

  // ---------------------------------------------------------------- scene
  attach(model: DocModel) {
    this.storeView()
    this.model = model; this.drag = null; this.pen = null; this.fitted = false
    this.syncAll()
  }
  syncAll() {
    this.renderer.texts.clear()
    this.canvas.remove(...this.scene.values()); this.scene.clear()
    this.order()
    this.render()
  }
  private order() {
    const roots = this.model.children(null)
    for (const [id, o] of this.scene) if (!this.model.raw(id) || this.model.raw(id)!.parentId) { this.canvas.remove(o); this.scene.delete(id) }
    roots.forEach((id, i) => {
      let o = this.scene.get(id)
      if (!o) { o = new SceneObject(id, this); this.scene.set(id, o); this.canvas.insertAt(i, o) }
      else if (this.canvas.item(i) !== o) this.canvas.moveObjectTo(o, i)
    })
  }
  sync(changed: Set<string>) {
    this.order()
    const roots = new Set<string>()
    for (const id of changed) { let n = this.model.raw(id), i = 0; while (n?.parentId && i++ < 100) n = this.model.raw(n.parentId); if (n) roots.add(n.id) }
    for (const r of roots) this.scene.get(r)?.sync()
    if (this.editing && changed.has(this.editing.id.split('/')[0])) this.placeEditor()
    this.render()
  }
  render() { this.canvas.requestRenderAll() }
  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight
    if (!w || !h) return
    this.width = w; this.height = h
    this.canvas.setDimensions({ width: w, height: h })
    const r = devicePixelRatio || 1
    this.overlay.width = w * r; this.overlay.height = h * r
    if (!this.fitted && ed().pageReady) this.restoreView(ed().pageId!)
    this.canvas.renderAll()
  }

  // ---------------------------------------------------------------- viewport
  get zoom() { return this.canvas.viewportTransform[0] }
  private get vpt() { return this.canvas.viewportTransform }
  view(): Box { const [z, , , , x, y] = this.vpt; return { x: -x / z, y: -y / z, w: this.width / z, h: this.height / z } }
  center(): Pt { const v = this.view(); return { x: v.x + v.w / 2, y: v.y + v.h / 2 } }
  toWorld(e: { clientX: number; clientY: number }): Pt { const r = this.host.getBoundingClientRect(), [z, , , , x, y] = this.vpt; return { x: (e.clientX - r.left - x) / z, y: (e.clientY - r.top - y) / z } }
  toScreen(p: Pt): Pt { const [z, , , , x, y] = this.vpt; return { x: p.x * z + x, y: p.y * z + y } }
  private setView(z: number, x: number, y: number) {
    this.canvas.setViewportTransform([z, 0, 0, z, x, y])
    if (Math.abs(ed().zoom - z) > 1e-4) set({ zoom: z })
    this.render()
    viewListeners.forEach((l) => l())
  }
  pan(dx: number, dy: number) { this.setView(this.zoom, this.vpt[4] + dx, this.vpt[5] + dy) }
  zoomTo(z: number, at?: Pt) {
    z = clamp(z, 0.02, 64)
    const s = at ?? { x: this.width / 2, y: this.height / 2 }, [o, , , , x, y] = this.vpt
    this.setView(z, s.x - ((s.x - x) / o) * z, s.y - ((s.y - y) / o) * z)
  }
  zoomBy(f: number) { this.zoomTo(this.zoom * f) }
  fitBox(b: Box, max = 1) {
    const pad = Math.min(64, this.width * 0.08)
    const z = clamp(Math.min((this.width - pad * 2) / (b.w || 1), (this.height - pad * 2) / (b.h || 1)), 0.02, max)
    this.setView(z, this.width / 2 - (b.x + b.w / 2) * z, this.height / 2 - (b.y + b.h / 2) * z)
  }
  fit() { const c = this.model.children(null); if (c.length) this.fitBox(unionBounds(this.model, c)); else this.setView(1, this.width / 2, this.height / 2) }
  fitSelection() { const s = ed().selection; if (s.length) this.fitBox(unionBounds(this.model, s), 4); else this.fit() }
  private storeView() { const p = ed().pageId; if (p && this.fitted) this.views.set(p, [...this.vpt]) }
  restoreView(page: string) {
    if (this.host.clientWidth < 2) return
    const v = this.views.get(page)
    this.fitted = true
    if (v) this.setView(v[0], v[4], v[5]); else this.fit()
  }

  // ---------------------------------------------------------------- pointer input
  private onWheel = (e: WheelEvent) => {
    e.preventDefault()
    const unit = e.deltaMode === 1 ? 16 : 1
    const r = this.host.getBoundingClientRect()
    if (e.ctrlKey || e.metaKey) this.zoomTo(this.zoom * Math.exp(-clamp(e.deltaY * unit, -60, 60) * 0.01), { x: e.clientX - r.left, y: e.clientY - r.top })
    else if (e.shiftKey && !e.deltaX) this.pan(-e.deltaY * unit, 0)
    else this.pan(-e.deltaX * unit, -e.deltaY * unit)
  }
  private onDown = (e: PointerEvent) => {
    if (!(e.target instanceof HTMLCanvasElement)) return
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (this.touches.size === 2) { this.drag?.cancel?.(); this.endDrag(); this.pinch = this.pinchState(); return }
      if (this.touches.size > 2) return
    }
    const p = this.toWorld(e)
    this.last = p
    if (this.editing) {
      const n = this.model.get(this.editing.id)
      if (n && contains({ x: -4 / this.zoom, y: -4 / this.zoom, w: n.w + 8 / this.zoom, h: Math.max(n.h, this.editing.obj.height) + 8 / this.zoom }, localPoint(this.model, n.id, p))) return // Fabric places the caret
      this.endTextEdit()
      if (ed().tool === 'text') { e.stopPropagation(); e.preventDefault(); set({ tool: 'select' }); return }
    }
    if (e.button === 2) { this.contextSelect(p); return }
    e.stopPropagation(); e.preventDefault()
    this.host.focus({ preventScroll: true })
    this.drag = this.begin(p, e)
    if (this.drag?.cursor) this.host.style.cursor = this.drag.cursor
  }
  private pinchState() { const [a, b] = [...this.touches.values()]; const r = this.host.getBoundingClientRect(); return { d: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top } } }
  private onMove = (e: PointerEvent) => {
    if (this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (this.pinch && this.touches.size === 2) {
        const n = this.pinchState(), o = this.pinch
        this.pan(n.mid.x - o.mid.x, n.mid.y - o.mid.y); this.zoomTo((this.zoom * n.d) / (o.d || 1), n.mid); this.pinch = n
        return
      }
    }
    const inside = e.target instanceof Node && this.host.contains(e.target)
    if (!this.drag && !inside) return
    const p = this.toWorld(e)
    this.last = p
    this.session.moveCursor(p.x, p.y)
    if (this.drag) { this.drag.move(p, e); this.renderOverlay(); return }
    this.hover(p, e)
  }
  private onUp = (e: PointerEvent) => {
    this.touches.delete(e.pointerId)
    if (this.pinch) { if (this.touches.size < 2) this.pinch = null; return }
    const d = this.drag
    if (!d) return
    this.endDrag()
    d.end(this.toWorld(e), e)
    live.guides = []
    this.renderOverlay()
  }
  private onCancel = (e: PointerEvent) => { this.touches.delete(e.pointerId); this.pinch = null; this.drag?.cancel?.(); this.endDrag(); this.renderOverlay() }
  private onBlur = () => { this.space = false }
  private endDrag() { this.drag = null; this.host.style.cursor = this.baseCursor() }
  private baseCursor() { const t = ed().tool; return t === 'hand' || this.space ? 'grab' : t === 'select' ? 'default' : t === 'text' ? 'text' : 'crosshair' }

  private hover(p: Pt, e: PointerEvent) {
    const { tool, rightTab } = ed()
    let cursor = this.baseCursor(), hot: string | null = null
    if (tool === 'select' && !this.space) {
      const h = canEdit() ? this.handleAt(p, e.pointerType === 'touch') : null
      if (h) cursor = h.kind === 'resize' ? this.resizeCursor(h.hx, h.hy) : h.kind === 'rotate' ? ROTATE_CURSOR : h.kind === 'link' ? 'crosshair' : 'move'
      else {
        const chain = this.hitAt(p)
        hot = this.labelAt(p) ?? pickTarget(this.model, chain, ed().selection, e.ctrlKey || e.metaKey)
        if (rightTab === 'prototype' && hot) cursor = 'pointer'
      }
    }
    if (tool === 'pen' && this.pen) { this.pen.hover = p; this.renderOverlay() }
    this.host.style.cursor = cursor
    if (live.hover !== hot) { live.hover = hot; this.renderOverlay() }
  }
  private hitAt(p: Pt) { return hitTest(this.model, p, 4 / this.zoom) }
  /** Name tags above top-level frames. */
  private labelAt(p: Pt): string | null {
    const z = this.zoom
    for (const id of [...this.model.children(null)].reverse()) {
      const n = this.model.get(id)!
      if (n.type !== 'frame' || n.locked || n.visible === false) continue
      const q = localPoint(this.model, id, p)
      if (q.y < -2 / z && q.y > -20 / z && q.x > -2 / z && q.x < Math.min(n.w, (n.name.length * 7 + 8) / z)) return id
    }
    return null
  }
  private contextSelect(p: Pt) {
    const t = this.labelAt(p) ?? pickTarget(this.model, this.hitAt(p), ed().selection, false)
    if (t && !ed().selection.includes(t)) select([t]); else if (!t) select([])
  }

  private begin(p: Pt, e: PointerEvent): Drag | null {
    const { tool } = ed()
    if (e.button === 1 || this.space || tool === 'hand' || !this.interactive) return this.panDrag(e)
    if (tool === 'comment') { set({ thread: { x: round(p.x, 1), y: round(p.y, 1) }, tool: 'select' }); return null }
    if (tool === 'select') return this.selectDown(p, e)
    if (!canEdit()) return null
    if (tool === 'pen') return this.penDown(p, e)
    if (tool === 'pencil') return this.pencilDown(p)
    return this.createDrag(tool, p)
  }
  /** False on phones, where files open as a pan-and-zoom preview. */
  interactive = true
  private panDrag(e: PointerEvent): Drag {
    let x = e.clientX, y = e.clientY
    return { cursor: 'grabbing', move: (_p, m) => { this.pan(m.clientX - x, m.clientY - y); x = m.clientX; y = m.clientY }, end() {} }
  }

  // ---------------------------------------------------------------- selecting and moving
  private selectDown(p: Pt, e: PointerEvent): Drag | null {
    const { selection, editingPath } = ed()
    const edit = canEdit()
    if (editingPath && edit) { const d = this.pathDown(editingPath, p, e); if (d) return d; set({ editingPath: null }) }
    const h = edit ? this.handleAt(p, e.pointerType === 'touch') : null
    if (h?.kind === 'link') return this.linkDrag(h.id)
    if (h?.kind === 'resize') return this.resizeDrag(h.hx, h.hy, p)
    if (h?.kind === 'rotate') return this.rotateDrag(p)
    if (h?.kind === 'end') return this.endpointDrag(h.which)

    const chain = this.hitAt(p), label = this.labelAt(p)
    const target = label ?? pickTarget(this.model, chain, selection, e.ctrlKey || e.metaKey)
    const inSelection = target && (selection.includes(target) || (selection.length > 1 && chain.some((c) => selection.includes(c))))
    // An unselected artboard with content behaves like empty space when dragged across.
    const backdrop = target && !label && !inSelection && chain.length === 1 && this.model.get(target)?.type === 'frame' && !this.model.get(target)?.parentId && this.model.children(target).length > 0
    if (!target || backdrop) return this.marqueeDrag(p, e.shiftKey, target)
    if (e.shiftKey) { select(selection.includes(target) ? selection.filter((s) => s !== target) : [...selection, target]); return null }
    if (!inSelection) select([target])
    if (!edit) return null
    return this.moveDrag(p, inSelection ? () => { if (selection.length > 1) select([target]) } : undefined)
  }
  private marqueeDrag(from: Pt, add: boolean, target: string | null): Drag {
    const before = add ? ed().selection : []
    let moved = false
    return {
      move: (p) => {
        moved ||= Math.hypot(p.x - from.x, p.y - from.y) * this.zoom > 3
        if (!moved) return
        this.marquee = boundsOf([from, p])
        select([...new Set([...before, ...marqueeHits(this.model, this.marquee, null)])])
      },
      end: () => { this.marquee = null; if (!moved) select(target ? [...before.filter((b) => b !== target), target] : before) },
      cancel: () => { this.marquee = null },
    }
  }

  private moveDrag(from: Pt, onClick?: () => void): Drag {
    const m = this.model
    let ids: string[] = [], start: Map<string, Mat>, box: Box, snapper: Snapper, moving: Set<string>, moved = false
    const parents = new Set<string>()
    const begin = (dup: boolean) => {
      moved = true
      m.beginGesture()
      if (dup) duplicateSelection(m, 0, 0)
      ids = topmost(m, ed().selection).filter((i) => !isVirtual(i) && !m.raw(i)?.locked)
      moving = new Set(ids)
      start = new Map(ids.map((i) => [i, worldMatrix(m, i)]))
      box = unionBounds(m, ids)
      for (const i of ids) { const q = m.raw(i)!.parentId; if (q) { parents.add(q); m.paused.add(q) } }
      snapper = new Snapper(m, moving, ids.map((i) => m.raw(i)!.parentId), this.view())
    }
    return {
      move: (p, e) => {
        let dx = p.x - from.x, dy = p.y - from.y
        if (!moved) { if (Math.hypot(dx, dy) * this.zoom < 3) return; begin(e.altKey) }
        if (!ids.length) return
        if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0 }
        const { snapGrid, snapObjects } = ed()
        const b = { ...box, x: box.x + dx, y: box.y + dy }
        live.guides = []
        if (snapObjects && !(e.ctrlKey || e.metaKey)) { const s = snapper.snap(b, 6 / this.zoom); dx += s.dx ?? 0; dy += s.dy ?? 0; live.guides = s.guides; if (s.dx === null) dx = snapTo(box.x + dx, snapGrid) - box.x; if (s.dy === null) dy = snapTo(box.y + dy, snapGrid) - box.y }
        else { dx = snapTo(box.x + dx, snapGrid) - box.x; dy = snapTo(box.y + dy, snapGrid) - box.y }
        // Layers join whichever frame they are over; layers inside a group stay in it.
        const free = ids.every((i) => { const q = m.raw(i)!.parentId; return !q || m.raw(q)?.type !== 'group' })
        if (free && !e.metaKey) {
          const over = dropTarget(m, p, moving)
          this.dropFrame = over
          if (ids.some((i) => m.raw(i)!.parentId !== over)) {
            if (over) { parents.add(over); m.paused.add(over) }
            m.reparent(ids, over)
            snapper = new Snapper(m, moving, [over], this.view())
          }
        }
        m.transact(() => {
          for (const i of ids) {
            const n = m.raw(i)!, w0 = start.get(i)!
            const world: Mat = [w0[0], w0[1], w0[2], w0[3], w0[4] + dx, w0[5] + dy]
            m.set(i, decompose(mul(invert(worldMatrix(m, n.parentId)), world), n.w, n.h, !!n.flipX))
          }
        })
        this.insertion = this.insertionAt(p, moving)?.line ?? null
      },
      end: (p) => {
        if (!moved) { onClick?.(); return }
        const slot = this.insertionAt(p, moving)
        m.paused.clear()
        if (slot) m.reparent(ids, slot.frame, slot.index)
        m.relayout(parents)
        m.endGesture()
        this.insertion = null; this.dropFrame = null
      },
      cancel: () => { if (moved) { m.paused.clear(); m.relayout(parents); m.endGesture() } this.insertion = null; this.dropFrame = null },
    }
  }
  /** Where a drop would land in the auto-layout frame under the pointer. */
  private insertionAt(p: Pt, moving: Set<string>) {
    const f = this.dropFrame ? this.model.get(this.dropFrame) : undefined
    if (!f?.layout) return null
    const row = f.layout.mode === 'horizontal', q = localPoint(this.model, f.id, p)
    const all = this.model.children(f.id), kids = all.filter((c) => !moving.has(c))
    let i = kids.findIndex((c) => { const n = this.model.get(c)!; return row ? q.x < n.x + n.w / 2 : q.y < n.y + n.h / 2 })
    if (i < 0) i = kids.length
    const prev = kids[i - 1] && this.model.get(kids[i - 1])!, next = kids[i] && this.model.get(kids[i])!
    const at = row
      ? prev && next ? (prev.x + prev.w + next.x) / 2 : prev ? prev.x + prev.w + f.layout.gap / 2 : next ? next.x - f.layout.gap / 2 : f.layout.padL
      : prev && next ? (prev.y + prev.h + next.y) / 2 : prev ? prev.y + prev.h + f.layout.gap / 2 : next ? next.y - f.layout.gap / 2 : f.layout.padT
    const w = worldMatrix(this.model, f.id)
    const line = row ? { a: apply(w, at, f.layout.padT), b: apply(w, at, Math.max(f.layout.padT + 8, f.h - f.layout.padB)) } : { a: apply(w, f.layout.padL, at), b: apply(w, Math.max(f.layout.padL + 8, f.w - f.layout.padR), at) }
    return { frame: f.id, index: kids[i] ? all.indexOf(kids[i]) : all.length, line }
  }

  // ---------------------------------------------------------------- handles
  /** Single selection uses the layer's own rotated box; several share an upright one. */
  private selectionBox(): { m: Mat; w: number; h: number; single?: DesignNode } | null {
    const { selection, editingPath, editingText } = ed()
    if (!selection.length || editingPath || editingText) return null
    if (selection.length === 1) { const n = this.model.get(selection[0]); return n ? { m: worldMatrix(this.model, n.id), w: n.w, h: n.h, single: n } : null }
    const b = unionBounds(this.model, selection)
    return { m: [1, 0, 0, 1, b.x, b.y], w: b.w, h: b.h }
  }
  private handleAt(p: Pt, touch: boolean): Handle | null {
    const s = this.selectionBox()
    if (!s || (s.single && (isVirtual(s.single.id) || s.single.locked))) return null
    const z = this.zoom, r = (touch ? 16 : 7) / z
    if (ed().rightTab === 'prototype' && s.single) { const c = apply(s.m, s.w, s.h / 2); if (Math.hypot(c.x - p.x, c.y - p.y) < 11 / z) return { kind: 'link', id: s.single.id } }
    if (s.single && (s.single.type === 'line' || s.single.type === 'arrow')) {
      for (const which of [0, 1] as const) { const c = apply(s.m, which * s.w, s.h / 2); if (Math.hypot(c.x - p.x, c.y - p.y) < r * 1.4) return { kind: 'end', which } }
      return null
    }
    const q = apply(invert(s.m), p.x, p.y)
    const small = Math.min(s.w, s.h) * z < 18
    const nearX = (x: number) => Math.abs(q.x - x) < r, nearY = (y: number) => Math.abs(q.y - y) < r
    const hx = nearX(s.w) ? 1 : nearX(0) ? -1 : 0, hy = nearY(s.h) ? 1 : nearY(0) ? -1 : 0
    const inX = q.x > -r && q.x < s.w + r, inY = q.y > -r && q.y < s.h + r
    if (hx && hy) return { kind: 'resize', hx, hy }
    if (hx && inY && !(small && contains({ x: 0, y: 0, w: s.w, h: s.h }, q))) return { kind: 'resize', hx, hy: 0 }
    if (hy && inX && !(small && contains({ x: 0, y: 0, w: s.w, h: s.h }, q))) return { kind: 'resize', hx: 0, hy }
    const ox = Math.max(-q.x, q.x - s.w), oy = Math.max(-q.y, q.y - s.h), band = ROTATE_BAND / z
    if (!touch && ox > 0 && oy > 0 && ox < band && oy < band) return { kind: 'rotate' }
    return null
  }
  private resizeCursor(hx: number, hy: number) {
    const s = this.selectionBox()!
    const a = Math.atan2(s.m[1] * hx + s.m[3] * hy, s.m[0] * hx + s.m[2] * hy)
    return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][((Math.round(a / (Math.PI / 4)) % 4) + 4) % 4]
  }
  private resizeDrag(hx: number, hy: number, from: Pt): Drag {
    const m = this.model, s = this.selectionBox()!
    const inv = invert(s.m), ids = topmost(m, ed().selection).filter((i) => !isVirtual(i) && !m.raw(i)?.locked)
    const origin = new Map(ids.map((i) => [i, { n: m.get(i)!, w: worldMatrix(m, i) }]))
    const grab = apply(inv, from.x, from.y)
    const upright = !s.single || Math.abs(normAngle((Math.atan2(s.m[1], s.m[0]) * 180) / Math.PI)) < 0.01
    const snapper = new Snapper(m, new Set(ids), ids.map((i) => m.raw(i)!.parentId), this.view())
    const layoutParents = new Set(ids.map((i) => m.raw(i)!.parentId).filter((q): q is string => !!q))
    m.beginGesture()
    return {
      move: (p, e) => {
        const { snapGrid, snapObjects } = ed()
        const edge = { x: (hx > 0 ? s.w : 0) + s.m[4], y: (hy > 0 ? s.h : 0) + s.m[5] }
        let wx = p.x, wy = p.y
        live.guides = []
        if (upright && s.m[0] > 0 && s.m[3] > 0) {
          let ex = edge.x + p.x - from.x, ey = edge.y + p.y - from.y
          if (snapObjects && !(e.ctrlKey || e.metaKey)) {
            const r = snapper.snap({ x: ex, y: ey, w: 0, h: 0 }, 6 / this.zoom, hx ? [ex] : [], hy ? [ey] : [])
            ex = r.dx !== null ? ex + r.dx : snapTo(ex, snapGrid); ey = r.dy !== null ? ey + r.dy : snapTo(ey, snapGrid); live.guides = r.guides
          } else { ex = snapTo(ex, snapGrid); ey = snapTo(ey, snapGrid) }
          wx = from.x + ex - edge.x; wy = from.y + ey - edge.y
        }
        const q = apply(inv, wx, wy)
        let w = s.w + (q.x - grab.x) * hx * (e.altKey ? 2 : 1), h = s.h + (q.y - grab.y) * hy * (e.altKey ? 2 : 1)
        const locked = s.single?.lockAspect !== undefined ? s.single.lockAspect !== e.shiftKey : e.shiftKey
        if (locked && s.w && s.h) {
          const k = !hy ? w / s.w : !hx ? h / s.h : Math.max(w / s.w, h / s.h)
          w = s.w * k; h = s.h * k
        }
        w = Math.max(1, w); h = Math.max(1, h)
        // The opposite edge (or the centre, with Alt) stays put.
        const cx = e.altKey ? s.w / 2 : hx > 0 ? w / 2 : hx < 0 ? s.w - w / 2 : s.w / 2
        const cy = e.altKey ? s.h / 2 : hy > 0 ? h / 2 : hy < 0 ? s.h - h / 2 : s.h / 2
        const sizeW = hx !== 0 || locked, sizeH = hy !== 0 || locked
        m.transact(() => {
          if (s.single) {
            const { n } = origin.get(ids[0]) ?? {}
            if (!n) return
            const c = apply(localMatrix(n), cx, cy)
            applySize(m, n.id, sizeW ? w : undefined, sizeH ? h : undefined)
            const now = m.get(n.id)!
            // Text decides its own height, so keep its top edge where it was.
            const top = now.type === 'text' && !sizeH ? c.y - s.h / 2 : c.y - now.h / 2
            m.set(n.id, { x: c.x - now.w / 2, y: top })
            return
          }
          const kx = w / (s.w || 1), ky = h / (s.h || 1), x0 = s.m[4] + cx - w / 2, y0 = s.m[5] + cy - h / 2
          for (const [id, { n, w: wm }] of origin) {
            const c = apply(wm, n.w / 2, n.h / 2), nx = x0 + (c.x - s.m[4]) * kx, ny = y0 + (c.y - s.m[5]) * ky
            const turned = Math.abs(Math.sin(Math.atan2(wm[1], wm[0]))) > 0.7
            applySize(m, id, n.w * (turned ? ky : kx), n.h * (turned ? kx : ky))
            const now = m.get(id)!, lc = apply(invert(worldMatrix(m, now.parentId)), nx, ny)
            m.set(id, { x: lc.x - now.w / 2, y: lc.y - now.h / 2 })
          }
        })
      },
      end: () => { m.relayout(layoutParents); m.endGesture() },
      cancel: () => m.endGesture(),
    }
  }
  private rotateDrag(from: Pt): Drag {
    const m = this.model, s = this.selectionBox()!, c = apply(s.m, s.w / 2, s.h / 2)
    const ids = topmost(m, ed().selection).filter((i) => !isVirtual(i)), start = new Map(ids.map((i) => [i, worldMatrix(m, i)]))
    const a0 = Math.atan2(from.y - c.y, from.x - c.x), base = s.single?.rotation ?? 0
    m.beginGesture()
    return {
      cursor: ROTATE_CURSOR,
      move: (p, e) => {
        let d = ((Math.atan2(p.y - c.y, p.x - c.x) - a0) * 180) / Math.PI
        if (e.shiftKey) d = Math.round((base + d) / 15) * 15 - base; else d = Math.round(d)
        const r = (d * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r)
        const R: Mat = [cos, sin, -sin, cos, c.x - c.x * cos + c.y * sin, c.y - c.x * sin - c.y * cos]
        m.transact(() => { for (const [id, w] of start) { const n = m.raw(id)!; m.set(id, decompose(mul(invert(worldMatrix(m, n.parentId)), mul(R, w)), m.get(id)!.w, m.get(id)!.h, !!n.flipX)) } })
      },
      end: () => m.endGesture(), cancel: () => m.endGesture(),
    }
  }
  private endpointDrag(which: 0 | 1): Drag {
    const m = this.model, id = ed().selection[0], w = worldMatrix(m, id), n = m.get(id)!
    const fixed = apply(w, which ? 0 : n.w, n.h / 2)
    m.beginGesture()
    return {
      move: (p, e) => { const q = e.shiftKey ? constrain(fixed, p) : { x: snapTo(p.x, ed().snapGrid), y: snapTo(p.y, ed().snapGrid) }; m.update({ [id]: linePatch(m, n.parentId, which ? fixed : q, which ? q : fixed) }) },
      end: () => m.endGesture(), cancel: () => m.endGesture(),
    }
  }
  private linkDrag(from: string): Drag {
    return {
      move: (p) => { const t = this.topFrameAt(p); this.link = { from, to: p, target: t && !this.model.get(from)?.id.startsWith(t) ? t : null } },
      end: () => {
        const t = this.link?.target
        this.link = null
        if (!t) return
        const n = this.model.get(from)!
        this.model.update({ [from]: { interactions: [...(n.interactions ?? []), { id: crypto.randomUUID(), trigger: 'click', action: 'navigate', target: t, transition: 'dissolve', duration: 300 }] } })
      },
      cancel: () => { this.link = null },
    }
  }
  private topFrameAt(p: Pt) { return [...this.model.children(null)].reverse().find((id) => this.model.get(id)!.type === 'frame' && contains(worldBounds(this.model, id), p)) ?? null }

  // ---------------------------------------------------------------- creating
  private createDrag(tool: Exclude<Tool, 'select' | 'hand' | 'pen' | 'pencil' | 'comment'>, from: Pt): Drag {
    const m = this.model
    const start = { x: snapTo(from.x, ed().snapGrid), y: snapTo(from.y, ed().snapGrid) }
    const parent = tool === 'frame' ? this.frameParent(from) : dropTarget(m, from, new Set())
    let id: string | null = null
    const line = tool === 'line' || tool === 'arrow'
    const begin = () => { m.beginGesture(); const n = createNode(m, tool as NodeType, { parentId: parent, x: 0, y: 0, w: 1, h: 1 }); if (tool === 'text') n.textResize = 'height'; m.insert([n]); id = n.id; if (parent) m.paused.add(parent); select([n.id]) }
    const place = (b: Box): Patch => { const inv = invert(worldMatrix(m, parent)); const c = apply(inv, b.x + b.w / 2, b.y + b.h / 2); return { x: c.x - b.w / 2, y: c.y - b.h / 2, w: b.w, h: b.h } }
    return {
      move: (p, e) => {
        if (!id) { if (Math.hypot(p.x - from.x, p.y - from.y) * this.zoom < 4) return; begin() }
        let q = { x: snapTo(p.x, ed().snapGrid), y: snapTo(p.y, ed().snapGrid) }
        if (line) { if (e.shiftKey) q = constrain(start, p); m.update({ [id!]: linePatch(m, parent, start, q) }); return }
        if (e.shiftKey) { const d = Math.max(Math.abs(q.x - start.x), Math.abs(q.y - start.y)); q = { x: start.x + d * Math.sign(q.x - start.x || 1), y: start.y + d * Math.sign(q.y - start.y || 1) } }
        const b = e.altKey ? boundsOf([q, { x: 2 * start.x - q.x, y: 2 * start.y - q.y }]) : boundsOf([start, q])
        b.w = Math.max(1, b.w); b.h = Math.max(1, b.h)
        const patch = place(b)
        if (tool === 'text') delete patch.h
        m.update({ [id!]: patch })
      },
      end: () => {
        if (!id) {
          if (tool === 'text') { m.beginGesture(); const n = createNode(m, 'text', { parentId: parent }); n.textResize = 'auto'; m.insert([n]); id = n.id; const q = m.get(id)!; m.update({ [id]: place({ x: start.x, y: start.y - q.h / 2, w: q.w, h: q.h }) }) ; m.update({ [id]: { textResize: 'auto' } }) }
          else { begin(); const size = tool === 'frame' ? 200 : 100; m.update({ [id!]: line ? linePatch(m, parent, start, { x: start.x + size, y: start.y }) : place({ ...start, w: size, h: size }) }) }
        }
        m.paused.clear()
        finishCreate(m, id!, tool === 'frame')
        m.endGesture()
        select([id!]); set({ tool: 'select' })
        if (tool === 'text') this.beginTextEdit(id!)
      },
      cancel: () => { m.paused.clear(); if (id) { m.remove([id]); m.endGesture() } },
    }
  }
  private frameParent(p: Pt) { return dropTarget(this.model, p, new Set()) }

  private penDown(p: Pt, e: PointerEvent): Drag {
    const pen = (this.pen ??= { points: [], hover: null })
    const first = pen.points[0], z = this.zoom
    if (first && pen.points.length > 1 && Math.hypot(first.x - p.x, first.y - p.y) * z < 10) { return { move() {}, end: () => this.finishPen(true) } }
    const prev = pen.points[pen.points.length - 1]
    const q = e.shiftKey && prev ? constrain(prev, p) : { x: snapTo(p.x, ed().snapGrid), y: snapTo(p.y, ed().snapGrid) }
    const pt: PathPoint = { x: q.x, y: q.y }
    pen.points.push(pt)
    return {
      move: (m) => { if (Math.hypot(m.x - q.x, m.y - q.y) * z < 3) return; pt.ox = m.x - q.x; pt.oy = m.y - q.y; pt.ix = -pt.ox; pt.iy = -pt.oy },
      end() {}, cancel: () => { pen.points.pop() },
    }
  }
  finishPen(closed: boolean) {
    const pts = this.pen?.points ?? []
    this.pen = null
    if (pts.length > 1) this.insertPath(pts, closed)
    set({ tool: 'select' })
  }
  private pencilDown(p: Pt): Drag {
    this.pencil = [p]
    return {
      move: (q) => { this.pencil!.push(q) },
      end: () => {
        const pts = simplify(this.pencil!, 1.4 / this.zoom); this.pencil = null
        if (pts.length > 1) { this.pencilStroke = true; this.insertPath(smooth(pts), false); this.pencilStroke = false }
      },
      cancel: () => { this.pencil = null },
    }
  }
  private insertPath(points: PathPoint[], closed: boolean) {
    const m = this.model, parent = dropTarget(m, points[0], new Set())
    const box = pathNode(points, closed)
    const n = createNode(m, 'path', { parentId: parent, ...box, name: this.pencilStroke ? 'Pencil' : 'Vector' })
    if (!closed) n.fills = []
    Object.assign(n, decompose(mul(invert(worldMatrix(m, parent)), [1, 0, 0, 1, box.x, box.y]), box.w, box.h))
    m.undo.stopCapturing(); m.insert([n]); finishCreate(m, n.id, false); m.undo.stopCapturing()
    select([n.id])
  }

  // ---------------------------------------------------------------- vector editing
  /** Anchors in the layer's current pixel space. */
  private anchors(n: DesignNode): PathPoint[] {
    const p = n.path!, sx = p.w ? n.w / p.w : 1, sy = p.h ? n.h / p.h : 1
    return p.points.map((a) => ({ x: a.x * sx, y: a.y * sy, ...(a.ix !== undefined ? { ix: a.ix * sx, iy: (a.iy ?? 0) * sy } : {}), ...(a.ox !== undefined ? { ox: a.ox * sx, oy: (a.oy ?? 0) * sy } : {}) }))
  }
  private writeAnchors(n: DesignNode, pts: PathPoint[], closed: boolean) {
    const b = pathNode(pts, closed), c = apply(localMatrix(n), b.x + b.w / 2, b.y + b.h / 2)
    this.model.transact(() => this.model.set(n.id, { x: c.x - b.w / 2, y: c.y - b.h / 2, w: b.w, h: b.h, path: b.path }))
  }
  private pathDown(id: string, p: Pt, e: PointerEvent): Drag | null {
    const n = this.model.get(id)
    if (!n?.path) return null
    const inv = invert(worldMatrix(this.model, id)), q = apply(inv, p.x, p.y), z = this.zoom, pts = this.anchors(n), closed = n.path.closed
    const near = (x: number, y: number) => Math.hypot(x - q.x, y - q.y) * z < 9
    const drag = (fn: (a: PathPoint, d: Pt, ev: PointerEvent) => PathPoint, i: number): Drag => {
      this.model.beginGesture()
      return { move: (w, ev) => { const r = apply(inv, w.x, w.y); this.writeAnchors(n, pts.map((a, k) => (k === i ? fn(a, { x: r.x - q.x, y: r.y - q.y }, ev) : a)), closed) }, end: () => this.model.endGesture(), cancel: () => this.model.endGesture() }
    }
    const a = pts[this.anchor]
    if (a?.ox !== undefined && near(a.x + a.ox, a.y + a.oy!)) return drag((v, d, ev) => ({ ...v, ox: v.ox! + d.x, oy: v.oy! + d.y, ...(ev.altKey ? {} : { ix: -(v.ox! + d.x), iy: -(v.oy! + d.y) }) }), this.anchor)
    if (a?.ix !== undefined && near(a.x + a.ix, a.y + a.iy!)) return drag((v, d, ev) => ({ ...v, ix: v.ix! + d.x, iy: v.iy! + d.y, ...(ev.altKey ? {} : { ox: -(v.ix! + d.x), oy: -(v.iy! + d.y) }) }), this.anchor)
    const i = pts.findIndex((v) => near(v.x, v.y))
    if (i >= 0) {
      this.anchor = i
      if (e.altKey) { // toggle between corner and smooth
        const v = pts[i], prev = pts[(i - 1 + pts.length) % pts.length], next = pts[(i + 1) % pts.length]
        const dx = (next.x - prev.x) / 5, dy = (next.y - prev.y) / 5
        this.writeAnchors(n, pts.map((x, k) => (k === i ? (v.ix !== undefined || v.ox !== undefined ? { x: v.x, y: v.y } : { ...v, ix: -dx, iy: -dy, ox: dx, oy: dy }) : x)), closed)
        return { move() {}, end() {} }
      }
      return drag((v, d) => ({ ...v, x: v.x + d.x, y: v.y + d.y }), i)
    }
    for (let k = 0; k < (closed ? pts.length : pts.length - 1); k++) {
      const j = (k + 1) % pts.length, hit = nearestOnSegment(pts[k], pts[j], q)
      if (hit.d * z < 7) {
        const s = splitSegment(pts[k], pts[j], hit.t), next = [...pts]
        next[k] = s.a; next[j] = s.b; next.splice(k + 1, 0, s.mid)
        this.writeAnchors(n, next, closed); this.anchor = k + 1
        return { move() {}, end() {} }
      }
    }
    return null
  }
  /** Deletes the chosen anchor while editing a path. Returns false when there is nothing to delete. */
  deleteAnchor(): boolean {
    const id = ed().editingPath, n = id ? this.model.get(id) : undefined
    if (!n?.path || this.anchor < 0) return !!n
    const pts = this.anchors(n).filter((_, i) => i !== this.anchor)
    this.anchor = -1
    if (pts.length < 2) { this.model.remove([n.id]); set({ editingPath: null }) } else this.writeAnchors(n, pts, n.path.closed)
    this.renderOverlay()
    return true
  }

  // ---------------------------------------------------------------- text editing
  private onDouble = (e: MouseEvent) => {
    if (this.editing || ed().tool !== 'select' || !(e.target instanceof HTMLCanvasElement)) return
    e.stopPropagation()
    const p = this.toWorld(e), chain = this.hitAt(p), { selection } = ed()
    if (!chain.length || ed().editingPath) return
    let i = chain.findIndex((c) => selection.includes(c))
    const cur = i >= 0 ? this.model.get(chain[i]) : undefined
    if (i >= 0 && i < chain.length - 1) i++
    const id = chain[Math.max(0, i)], n = this.model.get(id)!
    select([id])
    if (!canEdit()) return
    if (n.type === 'text') this.beginTextEdit(id)
    else if (n.type === 'path' && cur?.id === id && !isVirtual(id)) set({ editingPath: id })
    else if (cur?.id === id && n.fills?.some((f) => f.type === 'image')) set({ crop: id })
  }
  beginTextEdit(id: string) {
    this.endTextEdit()
    const n = this.model.get(id)
    if (!n || n.type !== 'text' || !canEdit()) return
    const obj = makeText(styled(n, this.session.lib), true) as IText
    obj.set({ selectable: true, evented: true, hasControls: false, hasBorders: false, lockMovementX: true, lockMovementY: true, editable: true, originX: 'left', originY: 'top', cursorColor: accent(), selectionColor: 'rgba(127,155,198,0.35)', padding: 0 })
    this.editing = { id, obj, done: () => {} }
    this.renderer.opts.hidden = id
    this.model.beginGesture()
    set({ editingText: id })
    this.placeEditor()
    this.canvas.add(obj); this.canvas.setActiveObject(obj)
    obj.enterEditing(); obj.selectAll()
    this.canvas.requestRenderAll()
  }
  private placeEditor() {
    const e = this.editing!, n = this.model.get(e.id)
    if (!n) { this.endTextEdit(); return }
    const m = worldMatrix(this.model, e.id), at = apply(m, 0, textOffset(n, e.obj.height)), d = decompose(m, n.w, n.h, false)
    e.obj.set({ left: at.x, top: at.y, angle: d.rotation, flipX: false, flipY: d.flipY })
    if (e.obj instanceof Textbox && Math.abs(e.obj.width - n.w) > 0.5) e.obj.set({ width: n.w })
    e.obj.setCoords()
  }
  private textChanged() {
    const e = this.editing
    if (!e) return
    const n = this.model.get(e.id)
    if (!n) return
    const before = n.w
    this.model.update({ [e.id]: { text: e.obj.text } })
    const now = this.model.get(e.id)!
    // Auto-width text grows from the side it is aligned to.
    if ((n.textResize ?? 'auto') === 'auto' && !isVirtual(e.id) && n.textAlign && n.textAlign !== 'left' && !this.model.get(n.parentId ?? '')?.layout) {
      const k = n.textAlign === 'center' ? 0.5 : 1
      this.model.update({ [e.id]: { x: now.x - (now.w - before) * k } })
    }
    this.placeEditor()
  }
  endTextEdit() {
    const e = this.editing
    if (!e) return
    this.editing = null
    this.renderer.opts.hidden = null
    if (e.obj.isEditing) e.obj.exitEditing()
    this.canvas.discardActiveObject(); this.canvas.remove(e.obj)
    if (!e.obj.text.trim() && !isVirtual(e.id) && this.model.raw(e.id)) { this.model.remove([e.id]); select([]) }
    else if (this.model.get(e.id)?.name === 'Text' && !isVirtual(e.id)) this.model.update({ [e.id]: { name: e.obj.text.trim().split('\n')[0].slice(0, 40) || 'Text' } })
    this.model.endGesture()
    set({ editingText: null })
    this.render()
  }

  // ---------------------------------------------------------------- keys the canvas owns
  private onKey = (e: KeyboardEvent) => {
    if (e.code === 'Space' && !isTyping(e) && !e.repeat) { this.space = true; if (!this.drag) this.host.style.cursor = 'grab' }
    if (e.code === 'Space' && !isTyping(e) && !(e.target instanceof HTMLButtonElement)) e.preventDefault()
    if (isTyping(e)) return
    if (this.pen && (e.key === 'Enter' || e.key === 'Escape')) { e.preventDefault(); e.stopPropagation(); this.finishPen(false) }
    else if (this.pen && (e.key === 'Backspace' || e.key === 'Delete')) { e.preventDefault(); e.stopPropagation(); this.pen.points.pop(); if (!this.pen.points.length) this.pen = null; this.renderOverlay() }
    else if (this.drag && e.key === 'Escape') { e.stopPropagation(); const d = this.drag; this.endDrag(); d.cancel?.(); live.guides = []; this.renderOverlay() }
  }
  private onKeyUp = (e: KeyboardEvent) => { if (e.code === 'Space') { this.space = false; if (!this.drag) this.host.style.cursor = this.baseCursor() } }
  private toolChanged(t: Tool) { if (t !== 'pen' && this.pen) { const p = this.pen.points; this.pen = null; if (p.length > 1) this.insertPath(p, false) } this.host.style.cursor = this.baseCursor() }
  get pointer() { return this.last }

  // ---------------------------------------------------------------- overlay
  renderOverlay() { this.overlayFrame ||= requestAnimationFrame(() => { this.overlayFrame = 0; this.paintOverlay() }) }
  private paintOverlay() {
    const c = this.overlay.getContext('2d')!, r = devicePixelRatio || 1, s = ed(), m = this.model
    const css = getComputedStyle(document.documentElement)
    const blue = css.getPropertyValue('--accent').trim(), muted = css.getPropertyValue('--muted').trim(), panel = css.getPropertyValue('--panel').trim(), lineC = css.getPropertyValue('--line').trim()
    c.setTransform(r, 0, 0, r, 0, 0)
    c.clearRect(0, 0, this.width, this.height)
    c.font = '500 11px "Inter Variable", system-ui, sans-serif'
    const S = (p: Pt) => this.toScreen(p), z = this.zoom
    if (s.showGrid) this.paintGrid(c, muted)

    const poly = (pts: Pt[]) => { c.beginPath(); pts.forEach((p, i) => { const q = S(p); if (i) c.lineTo(q.x, q.y); else c.moveTo(q.x, q.y) }); c.closePath() }
    const box = (id: string) => { const n = m.get(id); if (n) poly(corners(worldMatrix(m, id), n.w, n.h)); return !!n }
    const shape = (id: string) => { // vectors get a contour, everything else a box
      const n = m.get(id); if (!n) return
      if (n.type !== 'path' && n.type !== 'ellipse' && n.type !== 'line' && n.type !== 'arrow') { box(id); c.stroke(); return }
      const w = worldMatrix(m, id), p = new Path2D(); p.addPath(new Path2D(outline(n)), new DOMMatrix([z * w[0], z * w[1], z * w[2], z * w[3], z * w[4] + this.vpt[4], z * w[5] + this.vpt[5]])); c.stroke(p)
    }

    // Artboard names
    for (const id of m.children(null)) {
      const n = m.get(id)!
      if (n.type !== 'frame' || n.visible === false) continue
      const w = worldMatrix(m, id), p = S(apply(w, 0, 0)), width = n.w * z
      if (p.x > this.width || p.y > this.height + 20 || p.x + width < 0 || width < 24) continue
      c.save(); c.translate(p.x, p.y); c.rotate(Math.atan2(w[1], w[0]))
      c.fillStyle = s.selection.includes(id) ? blue : muted
      c.fillText(clip(c, (n.component ? '◆ ' : '') + n.name, width), 0, -7); c.restore()
    }

    if (this.dropFrame && m.get(this.dropFrame)) { c.strokeStyle = blue; c.lineWidth = 2; box(this.dropFrame); c.stroke() }
    if (live.hover && !s.selection.includes(live.hover) && !this.drag) { c.strokeStyle = blue; c.lineWidth = 1.5; shape(live.hover) }

    // Other people's selections
    for (const p of s.peers) {
      const k = live.cursors.get(p.id)
      if (p.me || !k || k.page !== s.pageId) continue
      c.strokeStyle = p.color; c.lineWidth = 1.5
      for (const id of k.sel) if (box(id)) c.stroke()
    }

    const sel = this.selectionBox()
    if (s.selection.length && !s.editingPath) {
      c.strokeStyle = blue; c.lineWidth = 1
      if (s.selection.length > 1 || s.editingText) for (const id of s.selection) { box(id); c.stroke() }
      if (sel) {
        const isLine = sel.single?.type === 'line' || sel.single?.type === 'arrow'
        const pts = corners(sel.m, sel.w, sel.h)
        c.lineWidth = 1.25
        if (!isLine) { poly(pts); if (sel.single && isVirtual(sel.single.id)) c.setLineDash([4, 3]); c.stroke(); c.setLineDash([]) }
        const editable = canEdit() && !(sel.single && (isVirtual(sel.single.id) || sel.single.locked))
        if (editable) {
          const knobs = isLine ? [apply(sel.m, 0, sel.h / 2), apply(sel.m, sel.w, sel.h / 2)] : pts
          c.fillStyle = panel
          for (const k of knobs) { const q = S(k); c.save(); c.translate(q.x, q.y); c.rotate(Math.atan2(sel.m[1], sel.m[0])); c.beginPath(); if (isLine) c.arc(0, 0, 4.5, 0, 7); else c.rect(-HANDLE / 2, -HANDLE / 2, HANDLE, HANDLE); c.fill(); c.stroke(); c.restore() }
        }
        // Size tag
        const b = boundsOf(pts.map(S)), text = isLine ? `${round(sel.w, 1)}` : `${round(sel.w, 1)} × ${round(sel.h, 1)}`, tw = c.measureText(text).width + 12
        if (!s.editingText) { c.fillStyle = blue; c.beginPath(); c.roundRect(b.x + b.w / 2 - tw / 2, b.y + b.h + 8, tw, 18, 4); c.fill(); c.fillStyle = css.getPropertyValue('--accent-fg'); c.fillText(text, b.x + b.w / 2 - tw / 2 + 6, b.y + b.h + 21) }
      }
    }
    if (s.rightTab === 'prototype') this.paintLinks(c, blue, panel, sel)
    if (s.editingPath) this.paintAnchors(c, s.editingPath, blue, panel)

    if (this.insertion) { const a = S(this.insertion.a), b = S(this.insertion.b); c.strokeStyle = blue; c.lineWidth = 2; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke() }
    c.strokeStyle = css.getPropertyValue('--error').trim(); c.lineWidth = 1
    for (const g of live.guides) {
      const a = S(g.axis === 'x' ? { x: g.at, y: g.from } : { x: g.from, y: g.at }), b = S(g.axis === 'x' ? { x: g.at, y: g.to } : { x: g.to, y: g.at })
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke()
    }
    if (this.marquee) { const a = S(this.marquee); c.strokeStyle = blue; c.fillStyle = blue; c.globalAlpha = 0.12; c.fillRect(a.x, a.y, this.marquee.w * z, this.marquee.h * z); c.globalAlpha = 1; c.strokeRect(a.x, a.y, this.marquee.w * z, this.marquee.h * z) }
    if (this.pencil) { c.strokeStyle = blue; c.lineWidth = 2; c.beginPath(); this.pencil.forEach((p, i) => { const q = S(p); if (i) c.lineTo(q.x, q.y); else c.moveTo(q.x, q.y) }); c.stroke() }
    if (this.pen?.points.length) {
      const pts = this.pen.points, h = this.pen.hover
      c.save(); c.translate(this.vpt[4], this.vpt[5]); c.scale(z, z); c.lineWidth = 1.5 / z; c.strokeStyle = blue
      c.stroke(new Path2D(pathString({ points: pts, closed: false, w: 0, h: 0 })))
      if (h && !this.drag) { c.setLineDash([4 / z, 3 / z]); c.stroke(new Path2D(pathString({ points: [pts[pts.length - 1], { x: h.x, y: h.y }], closed: false, w: 0, h: 0 }))) }
      c.restore()
      pts.forEach((p, i) => this.knob(c, S(p), blue, i === 0 ? blue : panel))
      const l = pts[pts.length - 1]; if (l.ox !== undefined) for (const k of [{ x: l.x + l.ox, y: l.y + l.oy! }, { x: l.x + l.ix!, y: l.y + l.iy! }]) { const a = S(l), b = S(k); c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); this.knob(c, b, blue, panel, 3) }
    }
    if (s.showRulers) this.paintRulers(c, muted, panel, lineC, blue)

    for (const p of s.peers) {
      const k = live.cursors.get(p.id)
      if (p.me || !k || k.page !== s.pageId) continue
      const q = S(k)
      c.save(); c.translate(q.x, q.y)
      c.fillStyle = p.color; c.strokeStyle = '#fff'; c.lineWidth = 1
      c.beginPath(); c.moveTo(0, 0); c.lineTo(4.5, 14); c.lineTo(7.5, 8.5); c.lineTo(13.5, 6.5); c.closePath(); c.fill(); c.stroke()
      const w = c.measureText(p.name).width + 12
      c.beginPath(); c.roundRect(12, 14, w, 18, 4); c.fill(); c.fillStyle = '#18181b'; c.fillText(p.name, 18, 27); c.restore()
    }
  }
  private knob(c: CanvasRenderingContext2D, p: Pt, stroke: string, fill: string, r = 4) { c.beginPath(); c.arc(p.x, p.y, r, 0, 7); c.fillStyle = fill; c.strokeStyle = stroke; c.lineWidth = 1.25; c.fill(); c.stroke() }
  private paintAnchors(c: CanvasRenderingContext2D, id: string, blue: string, panel: string) {
    const n = this.model.get(id); if (!n?.path) return
    const w = worldMatrix(this.model, id), at = (x: number, y: number) => this.toScreen(apply(w, x, y)), pts = this.anchors(n)
    const z = this.zoom, path = new Path2D(); path.addPath(new Path2D(outline(n)), new DOMMatrix([z * w[0], z * w[1], z * w[2], z * w[3], z * w[4] + this.vpt[4], z * w[5] + this.vpt[5]]))
    c.strokeStyle = blue; c.lineWidth = 1.25; c.stroke(path)
    const a = pts[this.anchor]
    if (a) for (const [dx, dy] of [[a.ix, a.iy], [a.ox, a.oy]]) if (dx !== undefined) { const p = at(a.x, a.y), q = at(a.x + dx, a.y + dy!); c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(q.x, q.y); c.stroke(); this.knob(c, q, blue, panel, 3.5) }
    pts.forEach((p, i) => this.knob(c, at(p.x, p.y), blue, i === this.anchor ? blue : panel))
  }
  private paintLinks(c: CanvasRenderingContext2D, blue: string, panel: string, sel: ReturnType<CanvasEngine['selectionBox']>) {
    const curve = (a: Pt, b: Pt) => {
      const d = Math.max(30, Math.abs(b.x - a.x) / 2)
      c.beginPath(); c.moveTo(a.x, a.y); c.bezierCurveTo(a.x + d, a.y, b.x - d, b.y, b.x, b.y); c.stroke()
      c.beginPath(); c.moveTo(b.x, b.y); c.lineTo(b.x - 8, b.y - 4.5); c.lineTo(b.x - 8, b.y + 4.5); c.closePath(); c.fill()
    }
    c.strokeStyle = c.fillStyle = blue; c.lineWidth = 1.5
    for (const id of this.model.ids()) for (const i of this.model.raw(id)?.interactions ?? []) {
      if (!i.target || !this.model.raw(i.target)) continue
      const a = worldBounds(this.model, id), b = worldBounds(this.model, i.target)
      c.globalAlpha = sel?.single?.id === id ? 1 : 0.45
      curve(this.toScreen({ x: a.x + a.w, y: a.y + a.h / 2 }), this.toScreen({ x: b.x, y: b.y + b.h / 2 }))
    }
    c.globalAlpha = 1
    if (this.link) {
      const n = this.model.get(this.link.from)!, w = worldMatrix(this.model, n.id)
      if (this.link.target) { const b = worldBounds(this.model, this.link.target), p = this.toScreen(b); c.strokeRect(p.x, p.y, b.w * this.zoom, b.h * this.zoom) }
      curve(this.toScreen(apply(w, n.w, n.h / 2)), this.toScreen(this.link.to))
    } else if (sel?.single && canEdit() && !isVirtual(sel.single.id)) {
      const p = this.toScreen(apply(sel.m, sel.w, sel.h / 2)); this.knob(c, p, blue, panel, 7)
      c.beginPath(); c.moveTo(p.x - 3, p.y); c.lineTo(p.x + 3, p.y); c.moveTo(p.x, p.y - 3); c.lineTo(p.x, p.y + 3); c.stroke()
    }
  }
  private paintGrid(c: CanvasRenderingContext2D, color: string) {
    const v = this.view(); let step = GRID
    while (step * this.zoom < 7) step *= 4
    c.strokeStyle = color; c.lineWidth = 1; c.globalAlpha = 0.16; c.beginPath()
    for (let x = Math.ceil(v.x / step) * step; x < v.x + v.w; x += step) { const p = Math.round(this.toScreen({ x, y: 0 }).x) + 0.5; c.moveTo(p, 0); c.lineTo(p, this.height) }
    for (let y = Math.ceil(v.y / step) * step; y < v.y + v.h; y += step) { const p = Math.round(this.toScreen({ x: 0, y }).y) + 0.5; c.moveTo(0, p); c.lineTo(this.width, p) }
    c.stroke(); c.globalAlpha = 1
  }
  private paintRulers(c: CanvasRenderingContext2D, ink: string, panel: string, line: string, blue: string) {
    const v = this.view(), z = this.zoom
    const step = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000].find((s) => s * z >= 60) ?? 25000
    c.fillStyle = panel; c.fillRect(0, 0, this.width, RULER); c.fillRect(0, 0, RULER, this.height)
    c.strokeStyle = line; c.beginPath(); c.moveTo(0, RULER + 0.5); c.lineTo(this.width, RULER + 0.5); c.moveTo(RULER + 0.5, 0); c.lineTo(RULER + 0.5, this.height); c.stroke()
    const s = ed().selection
    if (s.length) { const b = unionBounds(this.model, s), a = this.toScreen(b); c.fillStyle = blue; c.globalAlpha = 0.22; c.fillRect(Math.max(RULER, a.x), 0, b.w * z, RULER); c.fillRect(0, Math.max(RULER, a.y), RULER, b.h * z); c.globalAlpha = 1 }
    c.fillStyle = ink; c.strokeStyle = ink; c.font = '9px "Inter Variable", system-ui'; c.beginPath()
    for (let x = Math.ceil(v.x / step) * step; x < v.x + v.w; x += step) { const p = Math.round(this.toScreen({ x, y: 0 }).x) + 0.5; if (p < RULER) continue; c.moveTo(p, RULER - 6); c.lineTo(p, RULER); c.fillText(String(x), p + 3, 10) }
    for (let y = Math.ceil(v.y / step) * step; y < v.y + v.h; y += step) { const p = Math.round(this.toScreen({ x: 0, y }).y) + 0.5; if (p < RULER) continue; c.moveTo(RULER - 6, p); c.lineTo(RULER, p); c.save(); c.translate(10, p - 3); c.rotate(-Math.PI / 2); c.fillText(String(y), 0, 0); c.restore() }
    c.stroke(); c.fillStyle = panel; c.fillRect(0, 0, RULER, RULER)
  }
}

export const GRID = 8
const snapTo = (v: number, grid: boolean) => (grid ? Math.round(v / GRID) * GRID : Math.round(v))
const accent = () => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()
const constrain = (a: Pt, p: Pt): Pt => { const t = Math.round(Math.atan2(p.y - a.y, p.x - a.x) / (Math.PI / 4)) * (Math.PI / 4), d = Math.hypot(p.x - a.x, p.y - a.y); return { x: a.x + Math.cos(t) * d, y: a.y + Math.sin(t) * d } }
function linePatch(m: DocModel, parent: string | null, a: Pt, b: Pt): Patch {
  const inv = invert(worldMatrix(m, parent)), p = apply(inv, a.x, a.y), q = apply(inv, b.x, b.y), w = Math.hypot(q.x - p.x, q.y - p.y)
  return { w, h: 0, x: (p.x + q.x) / 2 - w / 2, y: (p.y + q.y) / 2, rotation: normAngle((Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI), flipX: false, flipY: false }
}
function clip(c: CanvasRenderingContext2D, s: string, w: number) { if (c.measureText(s).width <= w) return s; while (s.length > 1 && c.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…' }
export const isTyping = (e: Event) => { const t = e.target as HTMLElement | null; return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) }
const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20"><g fill="none" stroke="#fff" stroke-width="4"><path d="M4 12a6 6 0 0 1 12 0M13 10l3 3 3-3"/></g><g fill="none" stroke="#18181b" stroke-width="1.6"><path d="M4 12a6 6 0 0 1 12 0M13 10l3 3 3-3"/></g></svg>')}") 10 10, crosshair`

/** Called whenever the canvas pans or zooms, for DOM elements pinned to it. */
export const viewListeners = new Set<() => void>()
