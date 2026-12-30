// Resolves component instances into virtual layers: the main component's
// layers, with this instance's overrides and size applied on top.
import { layoutFrame, resizeNode } from './layout'
import { ROOT, TEXT_PROPS, type DesignNode, type Library, type MutableTree, type Patch, type Tree } from './types'

/** Fields stored on the instance itself. Everything else is an override of the component. */
export const OWN = new Set<keyof DesignNode>(['id', 'type', 'name', 'parentId', 'order', 'x', 'y', 'w', 'h', 'rotation', 'flipX', 'flipY', 'opacity',
  'visible', 'locked', 'blend', 'isMask', 'lockAspect', 'fillW', 'fillH', 'constraintH', 'constraintV', 'componentKey', 'componentFile', 'overrides', 'interactions', 'key'])
/** Geometry of layers inside an instance always comes from the main component. */
export const INNER_LOCKED = new Set<keyof DesignNode>(['id', 'type', 'parentId', 'order', 'x', 'y', 'w', 'h', 'rotation', 'component', 'componentFile', 'key', 'overrides', 'constraintH', 'constraintV'])

export class VirtualTree implements MutableTree {
  nodes = new Map<string, DesignNode>()
  kids = new Map<string, string[]>()
  constructor(private lib: Library) {}
  get(id: string) { return this.nodes.get(id) }
  children(id: string | null) { return this.kids.get(id ?? '') ?? [] }
  set(id: string, patch: Patch) {
    const n = this.nodes.get(id)
    if (n) this.nodes.set(id, fitText({ ...n, ...patch }, patch, this.lib))
  }
}

/** Applies a text layer's sizing mode after a change to its content, type or width. */
export function fitText(n: DesignNode, patch: Patch, lib: Library): DesignNode {
  if (n.type !== 'text' || n.textResize === 'fixed') return n
  if (!TEXT_PROPS.some((k) => k in patch) && !('w' in patch) && !('h' in patch)) return n
  // Dragging an auto-width text's edge turns it into a wrapping box.
  const mode = n.textResize ?? 'auto'
  const m = lib.measure(n)
  return mode === 'auto' ? { ...n, w: m.w, h: m.h } : { ...n, h: m.h }
}

export function resolveInstance(inst: DesignNode, lib: Library, depth = 0, extra: Record<string, Patch> = {}): VirtualTree {
  const tree = new VirtualTree(lib)
  const def = lib.component(inst.componentKey ?? '', inst.componentFile)
  const root = def?.data.nodes.find((n) => n.id === ROOT)
  if (!def || !root || depth > 8) {
    tree.nodes.set(inst.id, inst); tree.kids.set(inst.id, [])
    return tree
  }
  const overrides: Record<string, Patch> = { ...inst.overrides }
  for (const [k, v] of Object.entries(extra)) overrides[k] = { ...overrides[k], ...v }

  const own: Patch = {}
  for (const k of Object.keys(inst) as (keyof DesignNode)[]) if (OWN.has(k) && inst[k] !== undefined) (own as Record<string, unknown>)[k] = inst[k]
  const merged: DesignNode = { ...root, component: null, ...overrides[ROOT], ...own, id: inst.id, type: 'instance' } as DesignNode
  const size = { w: merged.w, h: merged.h }
  tree.nodes.set(inst.id, { ...merged, w: root.w, h: root.h })

  const byParent = new Map<string, DesignNode[]>()
  for (const n of def.data.nodes) if (n.id !== ROOT) { const k = n.parentId ?? ROOT; byParent.set(k, [...(byParent.get(k) ?? []), n]) }
  const nested: DesignNode[] = []
  let textChanged = false
  const add = (srcParent: string, parentId: string) => {
    const list = (byParent.get(srcParent) ?? []).sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))
    tree.kids.set(parentId, list.map((n) => `${inst.id}/${n.id}`))
    for (const src of list) {
      const id = `${inst.id}/${src.id}`
      const patch = overrides[src.id] ?? {}
      let n = { ...src, ...patch, id, parentId } as DesignNode
      if (n.type === 'text' && TEXT_PROPS.some((k) => k in patch)) { n = fitText(n, patch, lib); textChanged = true }
      tree.nodes.set(id, n)
      if (n.type === 'instance') nested.push(n)
      add(src.id, id)
    }
  }
  add(ROOT, inst.id)

  for (const n of nested) {
    const prefix = n.id.slice(inst.id.length + 1) + '/'
    const inner: Record<string, Patch> = {}
    for (const [k, v] of Object.entries(overrides)) if (k.startsWith(prefix)) inner[k.slice(prefix.length)] = v
    const direct = overrides[prefix.slice(0, -1)]
    if (direct) inner[ROOT] = { ...inner[ROOT], ...direct }
    const sub = resolveInstance(n, lib, depth + 1, inner)
    for (const [k, v] of sub.nodes) tree.nodes.set(k, k === n.id ? { ...v, parentId: n.parentId } : v)
    for (const [k, v] of sub.kids) tree.kids.set(k, v)
  }

  if (textChanged || Object.values(overrides).some((o) => 'visible' in o || 'layout' in o)) relayout(tree, inst.id)
  const hug = root.layout ? { ...root.layout, ...(overrides[ROOT]?.layout ?? {}) } : null
  const cur = tree.get(inst.id)!
  resizeNode(tree, inst.id, hug?.hugW ? cur.w : size.w, hug?.hugH ? cur.h : size.h)
  return tree
}
function relayout(t: VirtualTree, id: string) {
  for (const c of t.children(id)) relayout(t, c)
  if (t.get(id)?.layout) layoutFrame(t, id)
}

/** Copies a layer and everything inside it into component form, keyed by stable layer keys. */
export function snapshotComponent(t: Tree, raw: (id: string) => DesignNode | undefined, rootId: string): DesignNode[] {
  const out: DesignNode[] = []
  const visit = (id: string, parent: string | null) => {
    const n = raw(id)
    if (!n) return
    const key = parent === null ? ROOT : n.key ?? n.id
    out.push({ ...n, id: key, parentId: parent, ...(parent === null ? { x: 0, y: 0, rotation: 0 } : {}) })
    if (n.type !== 'instance') for (const c of t.children(id)) visit(c, key)
  }
  visit(rootId, null)
  return out
}
