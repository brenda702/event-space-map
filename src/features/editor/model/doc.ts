// The page document: a Yjs map of layers with a plain-object mirror that the
// renderer and panels read. All edits go through transact(), so undo only ever
// reverses this person's own changes.
import * as Y from 'yjs'
import { nid } from '@/lib/utils'
import { decompose, descendants, invert, mul, topmost, worldMatrix } from './geometry'
import { fitText, INNER_LOCKED, OWN, resolveInstance, type VirtualTree } from './instances'
import { reflow, resizeNode } from './layout'
import { isContainer, isVirtual, ROOT, type CanvasData, type DesignNode, type Library, type MutableTree, type Patch } from './types'

export const LOCAL = Symbol('local')
export const REMOTE = Symbol('remote')
type Listener = (changed: Set<string>, local: boolean) => void

export class DocModel implements MutableTree {
  readonly ydoc: Y.Doc
  readonly yNodes: Y.Map<Y.Map<unknown>>
  readonly yMeta: Y.Map<unknown>
  readonly undo: Y.UndoManager
  readonly sealed = true
  readOnly = false
  /** Frames whose auto layout is paused while one of their layers is dragged. */
  paused = new Set<string>()
  private nodes = new Map<string, DesignNode>()
  private kids: Map<string, string[]> | null = null
  private virtual = new Map<string, { raw: DesignNode; version: number; tree: VirtualTree }>()
  private listeners = new Set<Listener>()
  private touched: Set<string> | null = null

  constructor(readonly lib: Library, ydoc = new Y.Doc()) {
    this.ydoc = ydoc
    this.yNodes = ydoc.getMap('nodes')
    this.yMeta = ydoc.getMap('meta')
    this.rebuild()
    this.undo = new Y.UndoManager([this.yNodes, this.yMeta], { trackedOrigins: new Set([LOCAL]), captureTimeout: 400 })
    this.yNodes.observeDeep((events, tr) => {
      const changed = new Set<string>()
      for (const e of events) {
        if (e.target === (this.yNodes as unknown)) e.changes.keys.forEach((_, id) => changed.add(id))
        else changed.add(e.path[0] as string)
      }
      for (const id of changed) {
        const y = this.yNodes.get(id)
        if (y) this.nodes.set(id, readNode(id, y)); else this.nodes.delete(id)
      }
      this.kids = null
      this.emit(changed, tr.origin === LOCAL || tr.origin === this.undo)
    })
    this.yMeta.observe((_e, tr) => this.emit(new Set(), tr.origin === LOCAL || tr.origin === this.undo))
  }
  destroy() { this.undo.destroy(); this.listeners.clear(); this.ydoc.destroy() }
  on(l: Listener) { this.listeners.add(l); return () => { this.listeners.delete(l) } }
  private emit(changed: Set<string>, local: boolean) { for (const l of this.listeners) l(changed, local) }
  private rebuild() {
    this.nodes.clear(); this.kids = null
    this.yNodes.forEach((y, id) => this.nodes.set(id, readNode(id, y)))
  }
  /** Call when components or styles change so instances re-resolve. */
  refresh() { this.virtual.clear(); this.emit(new Set(), false) }

  // ---------------------------------------------------------------- reading
  get background() { return this.yMeta.get('background') as string | undefined }
  /** The node as stored, without resolving instances. */
  raw = (id: string) => this.nodes.get(id)
  get size() { return this.nodes.size }
  ids() { return [...this.nodes.keys()] }
  private resolved(instId: string): VirtualTree | undefined {
    const raw = this.nodes.get(instId)
    if (raw?.type !== 'instance') return undefined
    let v = this.virtual.get(instId)
    if (!v || v.raw !== raw || v.version !== this.lib.version) {
      v = { raw, version: this.lib.version, tree: resolveInstance(raw, this.lib) }
      this.virtual.set(instId, v)
    }
    return v.tree
  }
  get(id: string): DesignNode | undefined {
    const slash = id.indexOf('/')
    if (slash > 0) return this.resolved(id.slice(0, slash))?.get(id)
    const n = this.nodes.get(id)
    return n?.type === 'instance' ? this.resolved(id)?.get(id) ?? n : n
  }
  children(id: string | null): string[] {
    if (id) {
      const slash = id.indexOf('/')
      if (slash > 0) return this.resolved(id.slice(0, slash))?.children(id) ?? []
      if (this.nodes.get(id)?.type === 'instance') return this.resolved(id)?.children(id) ?? []
    }
    if (!this.kids) {
      this.kids = new Map()
      for (const n of this.nodes.values()) {
        const k = n.parentId ?? ''
        const list = this.kids.get(k)
        if (list) list.push(n.id); else this.kids.set(k, [n.id])
      }
      for (const list of this.kids.values()) list.sort((a, b) => this.nodes.get(a)!.order - this.nodes.get(b)!.order || (a < b ? -1 : 1))
    }
    return this.kids.get(id ?? '') ?? []
  }
  toJSON(): CanvasData {
    const nodes: DesignNode[] = []
    const visit = (id: string) => { nodes.push(this.nodes.get(id)!); if (this.nodes.get(id)!.type !== 'instance') this.children(id).forEach(visit) }
    this.children(null).forEach(visit)
    return { version: 1, ...(this.background ? { background: this.background } : {}), nodes }
  }

  // ---------------------------------------------------------------- writing
  /** Groups everything until endGesture() into one undo step, however long it takes. */
  beginGesture() { this.undo.stopCapturing(); this.undo.captureTimeout = 1e9 }
  endGesture() { this.undo.captureTimeout = 400; this.undo.stopCapturing() }
  transact<T>(fn: () => T, layout = true): T | undefined {
    if (this.readOnly) return undefined
    if (this.touched) return fn() // nested call joins the outer one
    this.touched = new Set()
    try {
      return this.ydoc.transact(() => {
        const out = fn()
        if (layout) reflow(this, this.touched!, this.paused)
        this.removeEmptyGroups()
        return out
      }, LOCAL)
    } finally { this.touched = null }
  }
  private removeEmptyGroups() {
    for (const id of this.touched!) {
      let n = this.nodes.get(id)
      while (n?.type === 'group' && !this.children(n.id).length) { const p: string | null = n.parentId; this.drop(n.id); n = p ? this.nodes.get(p) : undefined }
    }
  }
  private drop(id: string) { this.yNodes.delete(id); this.nodes.delete(id); this.kids = null }

  /** Low-level write used by layout code. Prefer update() from features. */
  set(id: string, patch: Patch) {
    const slash = id.indexOf('/')
    if (slash > 0) return this.override(id.slice(0, slash), id.slice(slash + 1), patch)
    const y = this.yNodes.get(id), cur = this.nodes.get(id)
    if (!y || !cur) return
    if (cur.type === 'instance') {
      const own: Patch = {}, style: Patch = {}
      for (const [k, v] of Object.entries(patch)) (OWN.has(k as keyof DesignNode) ? own : style)[k as 'name'] = v as string
      if (Object.keys(style).length) this.override(id, ROOT, style)
      patch = own
    }
    this.write(id, y, this.nodes.get(id)!, patch)
  }
  private write(id: string, y: Y.Map<unknown>, cur: DesignNode, patch: Patch) {
    const next = fitText({ ...cur, ...patch, id }, patch, this.lib)
    let dirty = false
    for (const k of Object.keys(next) as (keyof DesignNode)[]) {
      if (k === 'id' || Object.is(next[k], cur[k])) continue
      if (typeof next[k] === 'object' && JSON.stringify(next[k]) === JSON.stringify(cur[k])) continue
      dirty = true
      if (next[k] === undefined) y.delete(k); else y.set(k, next[k])
    }
    if (!dirty) return
    this.nodes.set(id, next)
    if ('parentId' in patch || 'order' in patch) this.kids = null
    this.touched?.add(id)
  }
  private override(instId: string, key: string, patch: Patch) {
    const y = this.yNodes.get(instId), cur = this.nodes.get(instId)
    if (!y || !cur) return
    const clean = Object.fromEntries(Object.entries(patch).filter(([k]) => key === ROOT || !INNER_LOCKED.has(k as keyof DesignNode)))
    if (!Object.keys(clean).length) return
    this.write(instId, y, cur, { overrides: { ...cur.overrides, [key]: { ...cur.overrides?.[key], ...clean } } })
  }

  update(patches: Record<string, Patch>) {
    this.transact(() => {
      for (const [id, patch] of Object.entries(patches)) {
        const { w, h, ...rest } = patch
        const n = this.get(id)
        if (!n) continue
        if (w !== undefined || h !== undefined) {
          // A width typed or dragged onto auto-width text makes it wrap at that width.
          if (n.type === 'text' && (n.textResize ?? 'auto') === 'auto') this.set(id, { textResize: h !== undefined && Math.abs(h - n.h) > 0.5 ? 'fixed' : 'height' })
          else if (n.type === 'text' && n.textResize === 'height' && h !== undefined && Math.abs(h - n.h) > 0.5) this.set(id, { textResize: 'fixed' })
          if (!isVirtual(id)) resizeNode(this, id, w ?? n.w, h ?? n.h)
        }
        if (Object.keys(rest).length) this.set(id, rest)
      }
    })
  }
  /** Re-applies auto layout to these containers, e.g. after a drag ends. */
  relayout(ids: Iterable<string>) { this.transact(() => { for (const id of ids) if (this.nodes.has(id)) this.touched!.add(id) }) }
  insert(nodes: DesignNode[]) {
    this.transact(() => {
      for (const n of nodes) {
        const y = new Y.Map<unknown>()
        for (const [k, v] of Object.entries(n)) if (k !== 'id' && v !== undefined) y.set(k, v)
        this.yNodes.set(n.id, y)
        this.nodes.set(n.id, n)
        this.touched!.add(n.id)
      }
      this.kids = null
    })
  }
  remove(ids: string[]) {
    this.transact(() => {
      for (const id of topmost(this, ids.filter((i) => !isVirtual(i)))) {
        const parent = this.nodes.get(id)?.parentId
        const inner = this.nodes.get(id)?.type === 'instance' ? [] : descendants(this, id)
        for (const d of [...inner, id]) this.drop(d)
        if (parent) this.touched!.add(parent)
      }
    })
  }
  setBackground(color: string | undefined) { this.transact(() => { if (color) this.yMeta.set('background', color); else this.yMeta.delete('background') }) }

  /** Order value that places something at index among a parent's children. */
  orderAt(parentId: string | null, index: number, ignore: Set<string> = new Set()) {
    const list = this.children(parentId).filter((c) => !ignore.has(c)).map((c) => this.nodes.get(c)!.order)
    const lo = list[index - 1], hi = list[index]
    if (lo === undefined && hi === undefined) return 1
    if (hi === undefined) return lo! + 1
    if (lo === undefined) return hi - 1
    return (lo + hi) / 2
  }
  topOrder(parentId: string | null) { return this.orderAt(parentId, this.children(parentId).length) }

  /** Moves layers to a new parent and position, keeping them where they are on screen. */
  reparent(ids: string[], parentId: string | null, index?: number) {
    const parent = parentId ? this.get(parentId) : undefined
    if (parentId && (!isContainer(parent) || parent!.type === 'instance' || isVirtual(parentId))) return
    this.transact(() => {
      const list = topmost(this, ids.filter((i) => !isVirtual(i))).filter((i) => i !== parentId && !descendants(this, i).includes(parentId ?? ''))
      const moving = new Set(list)
      const siblings = this.children(parentId)
      const at = index === undefined ? siblings.filter((s) => !moving.has(s)).length : siblings.slice(0, index).filter((s) => !moving.has(s)).length
      const inv = invert(worldMatrix(this, parentId))
      const rest = siblings.filter((s) => !moving.has(s))
      const lo = rest[at - 1] ? this.nodes.get(rest[at - 1])!.order : undefined, hi = rest[at] ? this.nodes.get(rest[at])!.order : undefined
      const start = lo ?? (hi === undefined ? 0 : hi - list.length - 1), step = hi === undefined || lo === undefined ? 1 : (hi - lo) / (list.length + 1)
      const matrices = list.map((id) => worldMatrix(this, id))
      list.forEach((id, i) => {
        const n = this.nodes.get(id)!
        if (n.parentId) this.touched!.add(n.parentId)
        const place = n.parentId === parentId ? {} : decompose(mul(inv, matrices[i]), n.w, n.h, !!n.flipX)
        this.set(id, { parentId, order: start + step * (i + 1), ...place })
      })
      if (step < 1e-6) this.children(parentId).forEach((c, i) => this.set(c, { order: i + 1 })) // gaps used up: renumber
    })
  }

  /** Copies layers with fresh ids. keepKeys preserves layer keys so variant overrides carry over. */
  clone(ids: string[], keepKeys = false): { nodes: DesignNode[]; roots: string[] } {
    const nodes: DesignNode[] = [], roots: string[] = []
    const visit = (id: string, parent: string | null | undefined) => {
      const n = this.nodes.get(id)
      if (!n) return
      const copy: DesignNode = { ...structuredClone(n), id: nid(), parentId: parent === undefined ? n.parentId : parent }
      if (keepKeys) copy.key = n.key ?? n.id; else delete copy.key
      if (!keepKeys) copy.component = null
      nodes.push(copy)
      if (parent === undefined) roots.push(copy.id)
      if (n.type !== 'instance') for (const c of this.children(id)) visit(c, copy.id)
    }
    for (const id of topmost(this, ids.filter((i) => !isVirtual(i)))) visit(id, undefined)
    return { nodes, roots }
  }
  /** Replaces the page's contents as an ordinary edit, so it merges and can be undone. */
  replaceAll(data: CanvasData) {
    this.undo.stopCapturing()
    this.transact(() => {
      const keep = new Set(data.nodes.map((n) => n.id))
      for (const id of this.ids()) if (!keep.has(id)) this.drop(id)
      for (const n of data.nodes) {
        const y = this.yNodes.get(n.id)
        if (!y) { this.insert([n]); continue }
        const cur = this.nodes.get(n.id)!
        for (const k of Object.keys(cur)) if (!(k in n) && k !== 'id') y.delete(k)
        for (const [k, v] of Object.entries(n)) if (k !== 'id' && JSON.stringify(v) !== JSON.stringify(cur[k as 'name'])) y.set(k, v)
        this.nodes.set(n.id, n)
      }
      this.kids = null
      if (data.background) this.yMeta.set('background', data.background); else this.yMeta.delete('background')
    }, false)
    this.undo.stopCapturing()
  }
}
function readNode(id: string, y: Y.Map<unknown>): DesignNode {
  const n = y.toJSON() as DesignNode
  n.id = id
  return n
}

/** Turns plain canvas data into a Yjs update. The fixed client id makes every
 * browser produce identical history, so several people can open it at once. */
export function seedUpdate(data: CanvasData): Uint8Array {
  const doc = new Y.Doc()
  doc.clientID = 1
  doc.transact(() => {
    const nodes = doc.getMap('nodes')
    for (const n of data.nodes) {
      const y = new Y.Map<unknown>()
      for (const k of Object.keys(n).sort()) if (k !== 'id' && n[k as 'name'] !== undefined) y.set(k, n[k as 'name'])
      nodes.set(n.id, y)
    }
    if (data.background) doc.getMap('meta').set('background', data.background)
  })
  const u = Y.encodeStateAsUpdate(doc)
  doc.destroy()
  return u
}
