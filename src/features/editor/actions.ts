// Everything the toolbar, menus, panels and shortcuts can do to a design.
import { message } from '@/lib/supabase'
import { download, nid, safeName, uid } from '@/lib/utils'
import { toast } from '@/stores/ui'
import { session } from './collab/session'
import type { StoredDef } from './library'
import type { DocModel } from './model/doc'
import { apply, decompose, invert, topmost, unionBounds, worldBounds, worldMatrix, type Box } from './model/geometry'
import { ROOT, isVirtual, type AutoLayout, type CanvasData, type DesignNode, type DesignStyle, type NodeType, type Patch, type StyleKind } from './model/types'
import { styled } from './render/text'
import { canEdit, ed, select } from './store'

const LABEL: Record<NodeType, string> = { frame: 'Frame', group: 'Group', rect: 'Rectangle', ellipse: 'Ellipse', polygon: 'Triangle', star: 'Star', line: 'Line', arrow: 'Arrow', path: 'Vector', text: 'Text', instance: 'Instance' }
const M = () => session.model

export function createNode(m: DocModel, type: NodeType, patch: Patch = {}): DesignNode {
  const parentId = patch.parentId ?? null
  const base: DesignNode = { id: nid(), type, name: LABEL[type], parentId, order: m.topOrder(parentId), x: 0, y: 0, w: 100, h: 100, rotation: 0 }
  const line = { color: '#18181b', opacity: 1, width: 2, align: 'center' as const }
  if (type === 'frame') { base.fills = [{ type: 'solid', color: '#ffffff', opacity: 1 }]; base.clip = true }
  else if (type === 'text') Object.assign(base, { text: '', fontFamily: 'Inter', fontSize: 16, fontWeight: 400, lineHeight: 1.3, letterSpacing: 0, textAlign: 'left', textResize: 'auto', fills: [{ type: 'solid', color: '#18181b', opacity: 1 }] } satisfies Patch)
  else if (type === 'line' || type === 'arrow') { base.stroke = line; base.h = 0 }
  else if (type === 'path') { base.stroke = line; base.fills = [{ type: 'solid', color: '#d4d4d8', opacity: 1 }] }
  else if (type !== 'group' && type !== 'instance') base.fills = [{ type: 'solid', color: '#d4d4d8', opacity: 1 }]
  if (type === 'polygon') base.sides = 3
  if (type === 'star') { base.sides = 5; base.starRatio = 0.4 }
  return { ...base, ...patch, parentId }
}
/** After drawing: lay out the parent, and let a new frame adopt the layers it was drawn around. */
export function finishCreate(m: DocModel, id: string, adopt: boolean) {
  const n = m.get(id)
  if (!n) return
  if (adopt) {
    const b = worldBounds(m, id)
    const inside = m.children(n.parentId).filter((c) => c !== id && !m.raw(c)!.locked).filter((c) => { const k = worldBounds(m, c); return k.x >= b.x && k.y >= b.y && k.x + k.w <= b.x + b.w && k.y + k.h <= b.y + b.h })
    if (inside.length) m.reparent(inside, id)
  }
  if (n.parentId) m.relayout([n.parentId])
}

/** Resizing by hand turns off whatever was sizing that axis automatically. */
export function applySize(m: DocModel, id: string, w?: number, h?: number) {
  const n = m.get(id)
  if (!n) return
  const patch: Patch = {}
  if (w !== undefined && n.fillW) patch.fillW = false
  if (h !== undefined && n.fillH) patch.fillH = false
  if (n.layout && n.type === 'frame' && ((w !== undefined && n.layout.hugW) || (h !== undefined && n.layout.hugH))) patch.layout = { ...n.layout, hugW: n.layout.hugW && w === undefined, hugH: n.layout.hugH && h === undefined }
  if (Object.keys(patch).length) m.set(id, patch)
  m.update({ [id]: { ...(w !== undefined ? { w } : {}), ...(h !== undefined ? { h } : {}) } })
}

// ---------------------------------------------------------------- selection edits
export const selected = () => ed().selection.map((id) => M().get(id)).filter((n): n is DesignNode => !!n)
export function patchSelection(patch: Patch | ((n: DesignNode) => Patch)) {
  M().update(Object.fromEntries(selected().map((n) => [n.id, typeof patch === 'function' ? patch(n) : patch])))
}
const editable = () => topmost(M(), ed().selection).filter((id) => !isVirtual(id) && !M().raw(id)?.locked)

export function deleteSelection() {
  if (ed().editingPath && session.engine?.deleteAnchor()) return
  const ids = editable()
  if (ids.length) { M().undo.stopCapturing(); M().remove(ids); select([]) }
}
export function duplicateSelection(m = M(), dx = 10, dy = 10) {
  const ids = topmost(m, ed().selection).filter((i) => !isVirtual(i))
  const { nodes, roots } = m.clone(ids)
  if (!roots.length) return
  const byId = new Map(nodes.map((n) => [n.id, n]))
  roots.forEach((r, i) => { const src = m.raw(ids[i])!, n = byId.get(r)!; const sib = m.children(src.parentId); n.order = m.orderAt(src.parentId, sib.indexOf(src.id) + 1); n.x += dx; n.y += dy; if (src.component) n.name = `${src.name} copy` })
  m.insert(nodes)
  select(roots)
}
export function group() {
  const m = M(), ids = editable()
  if (!ids.length) return
  const parent = m.raw(ids[0])!.parentId
  m.undo.stopCapturing()
  m.transact(() => {
    const inv = invert(worldMatrix(m, parent)), b = unionBounds(m, ids), c = apply(inv, b.x + b.w / 2, b.y + b.h / 2)
    const g = createNode(m, 'group', { parentId: parent, x: c.x - b.w / 2, y: c.y - b.h / 2, w: b.w, h: b.h })
    m.insert([g]); m.reparent(sortByPaint(ids), g.id); select([g.id])
  })
}
export function wrapInFrame(layout?: AutoLayout['mode']) {
  const m = M(), ids = editable()
  if (!ids.length) return
  const parent = m.raw(ids[0])!.parentId
  m.undo.stopCapturing()
  m.transact(() => {
    const b = unionBounds(m, ids), inv = invert(worldMatrix(m, parent)), pad = layout ? 16 : 0
    const c = apply(inv, b.x + b.w / 2, b.y + b.h / 2)
    const f = createNode(m, 'frame', { parentId: parent, x: c.x - b.w / 2 - pad, y: c.y - b.h / 2 - pad, w: b.w + pad * 2, h: b.h + pad * 2 })
    m.insert([f])
    const row = layout === 'horizontal'
    m.reparent(layout ? [...ids].sort((a, z) => (row ? worldBounds(m, a).x - worldBounds(m, z).x : worldBounds(m, a).y - worldBounds(m, z).y)) : sortByPaint(ids), f.id)
    if (layout) m.set(f.id, { layout: defaultLayout(layout) })
    select([f.id])
  })
}
export const defaultLayout = (mode: AutoLayout['mode']): AutoLayout => ({ mode, gap: 8, padT: 16, padR: 16, padB: 16, padL: 16, align: 'start', justify: 'start', hugW: true, hugH: true })
function sortByPaint(ids: string[]) {
  const all: string[] = []; const visit = (p: string | null) => { for (const c of M().children(p)) { all.push(c); if (M().raw(c)?.type !== 'instance') visit(c) } }
  visit(null)
  const at = new Map(all.map((id, i) => [id, i]))
  return [...ids].sort((a, b) => at.get(a)! - at.get(b)!)
}
export function ungroup() {
  const m = M(), out: string[] = []
  m.undo.stopCapturing()
  m.transact(() => {
    for (const id of editable()) {
      const n = m.raw(id)!
      if ((n.type !== 'group' && n.type !== 'frame') || n.component) continue
      const kids = [...m.children(id)], at = m.children(n.parentId).indexOf(id)
      m.reparent(kids, n.parentId, at + 1); m.remove([id]); out.push(...kids)
    }
  })
  if (out.length) select(out)
}
export function reorder(where: 'front' | 'forward' | 'backward' | 'back') {
  const m = M()
  m.transact(() => {
    const ids = sortByPaint(editable())
    for (const id of where === 'forward' || where === 'back' ? [...ids].reverse() : ids) {
      const p = m.raw(id)!.parentId, sib = m.children(p), i = sib.indexOf(id)
      const to = where === 'front' ? sib.length : where === 'back' ? 0 : where === 'forward' ? Math.min(sib.length, i + 2) : Math.max(0, i - 1)
      m.reparent([id], p, to)
    }
  })
}
export type Align = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom'
export function align(a: Align) {
  const m = M(), ids = editable()
  if (!ids.length) return
  const parent = m.raw(ids[0])!.parentId
  if (ids.length === 1 && !parent) return
  const box = ids.length > 1 ? unionBounds(m, ids) : worldBounds(m, parent!)
  m.transact(() => {
    for (const id of ids) {
      const b = worldBounds(m, id)
      const dx = a === 'left' ? box.x - b.x : a === 'right' ? box.x + box.w - b.x - b.w : a === 'hcenter' ? box.x + box.w / 2 - b.x - b.w / 2 : 0
      const dy = a === 'top' ? box.y - b.y : a === 'bottom' ? box.y + box.h - b.y - b.h : a === 'vcenter' ? box.y + box.h / 2 - b.y - b.h / 2 : 0
      nudgeWorld(m, id, dx, dy)
    }
  })
}
function nudgeWorld(m: DocModel, id: string, dx: number, dy: number) {
  const n = m.raw(id)!, inv = invert(worldMatrix(m, n.parentId))
  m.set(id, { x: n.x + inv[0] * dx + inv[2] * dy, y: n.y + inv[1] * dx + inv[3] * dy })
}
export function distribute(axis: 'x' | 'y') {
  const m = M(), size = axis === 'x' ? 'w' : 'h'
  const list = editable().map((id) => ({ id, b: worldBounds(m, id) })).sort((p, q) => p.b[axis] - q.b[axis])
  if (list.length < 3) return
  const first = list[0].b, last = list[list.length - 1].b
  const gap = (last[axis] + last[size] - first[axis] - list.reduce((s, i) => s + i.b[size], 0)) / (list.length - 1)
  let at = first[axis]
  m.transact(() => { for (const { id, b } of list) { const d = at - b[axis]; nudgeWorld(m, id, axis === 'x' ? d : 0, axis === 'y' ? d : 0); at += b[size] + gap } })
}
export const nudge = (dx: number, dy: number) => M().transact(() => editable().forEach((id) => { if (!M().get(M().raw(id)!.parentId ?? '')?.layout) nudgeWorld(M(), id, dx, dy) }))
export const flip = (axis: 'x' | 'y') => M().transact(() => editable().forEach((id) => { const n = M().get(id)!; M().set(id, axis === 'x' ? { flipX: !n.flipX, rotation: -n.rotation } : { flipY: !n.flipY, rotation: -n.rotation }) }))
export function toggle(key: 'visible' | 'locked', ids = ed().selection) {
  const on = ids.some((id) => key === 'visible' ? M().get(id)?.visible !== false : M().get(id)?.locked)
  M().update(Object.fromEntries(ids.map((id) => [id, { [key]: !on }])))
}
export function selectAll() {
  const m = M(), first = ed().selection[0], scope = first && !isVirtual(first) ? m.raw(first)?.parentId ?? null : null
  select(m.children(scope).filter((c) => { const n = m.raw(c)!; return !n.locked && n.visible !== false }))
}
export function selectParent() { const n = M().get(ed().selection[0] ?? ''); if (n?.parentId) select([n.parentId]); else select([]) }
export function selectChildren() { const kids = ed().selection.flatMap((id) => M().children(id)); if (kids.length) select(kids) }
export function toggleMask() {
  const m = M(), ids = editable()
  if (ids.length === 1) { m.update({ [ids[0]]: { isMask: !m.get(ids[0])!.isMask } }); return }
  if (ids.length < 2) return
  m.undo.stopCapturing()
  m.transact(() => { group(); const g = ed().selection[0]; m.set(m.children(g)[0], { isMask: true }) }) // lowest layer masks the rest
}
export function undo() { session.engine?.endTextEdit(); if (canEdit()) M().undo.undo() }
export function redo() { session.engine?.endTextEdit(); if (canEdit()) M().undo.redo() }

// ---------------------------------------------------------------- clipboard
interface Clip { app: 'gridwell'; file: string; page: string | null; nodes: DesignNode[]; roots: string[]; box: Box; components: StoredDef[] }
let memory: Clip | null = null
let pasteCount = 0
export function copy(): Clip | null {
  const m = M(), ids = sortByPaint(topmost(m, ed().selection).filter((i) => !isVirtual(i)))
  if (!ids.length) return null
  const nodes: DesignNode[] = []
  const visit = (id: string, root: boolean) => { const n = structuredClone(m.raw(id)!); if (root) { Object.assign(n, decompose(worldMatrix(m, id), n.w, n.h, !!n.flipX)); n.parentId = null } nodes.push(n); if (n.type !== 'instance') m.children(id).forEach((c) => visit(c, false)) }
  ids.forEach((id) => visit(id, true))
  const components = nodes.filter((n) => n.type === 'instance').map((n) => session.lib.component(n.componentKey!, n.componentFile)).filter((d): d is StoredDef => !!d)
  memory = { app: 'gridwell', file: session.fileId, page: ed().pageId, nodes, roots: ids, box: unionBounds(m, ids), components }
  pasteCount = 0
  return memory
}
export function onCopy(e: ClipboardEvent, cut = false) {
  const c = copy()
  if (!c) return
  e.preventDefault()
  e.clipboardData?.setData('text/plain', JSON.stringify(c))
  if (cut && canEdit()) deleteSelection()
}
export function parseClip(text: string): Clip | null { try { const c = JSON.parse(text); return c?.app === 'gridwell' && Array.isArray(c.nodes) ? c : null } catch { return null } }
export function paste(c: Clip | null = memory, inPlace = false) {
  if (!c || !canEdit()) return
  const m = M(), map = new Map(c.nodes.map((n) => [n.id, nid()]))
  if (c.file !== session.fileId) for (const d of c.components) if (d.fileId) session.lib.addExternal(d)
  const nodes = c.nodes.map((n) => ({ ...structuredClone(n), id: map.get(n.id)!, parentId: n.parentId ? map.get(n.parentId) ?? null : null, component: null, key: undefined,
    ...(n.type === 'instance' && c.file !== session.fileId && !n.componentFile ? { componentFile: c.file } : {}),
    ...(n.interactions ? { interactions: n.interactions.map((i) => ({ ...i, id: uid(), target: i.target ? map.get(i.target) ?? i.target : undefined })) } : {}) }) as DesignNode)
  const roots = c.roots.map((r) => map.get(r)!)
  // Paste next to the original when it is on screen, otherwise into the middle of the view.
  const v = session.engine!.view(), shown = c.file === session.fileId && c.page === ed().pageId && c.box.x < v.x + v.w && c.box.x + c.box.w > v.x && c.box.y < v.y + v.h && c.box.y + c.box.h > v.y
  pasteCount++
  const d = inPlace ? { x: 0, y: 0 } : shown ? { x: 16 * pasteCount, y: 16 * pasteCount } : { x: v.x + v.w / 2 - c.box.x - c.box.w / 2, y: v.y + v.h / 2 - c.box.y - c.box.h / 2 }
  const top = m.topOrder(null)
  roots.forEach((r, i) => { const n = nodes.find((k) => k.id === r)!; n.x = Math.round(n.x + d.x); n.y = Math.round(n.y + d.y); n.order = top + i })
  m.undo.stopCapturing()
  m.transact(() => {
    m.insert(nodes)
    const sel = ed().selection[0], into = sel && !isVirtual(sel) ? (m.raw(sel)?.type === 'frame' ? sel : m.raw(sel)?.parentId) : null
    if (into && m.raw(into)?.type === 'frame' && !inPlace && nodes.some((n) => roots.includes(n.id) && n.type !== 'frame')) m.reparent(roots, into)
  })
  select(roots)
}
let copiedStyle: Patch | null = null
export function copyStyle() { const n = selected()[0]; if (n) { const { fills, stroke, effects, radius, radii, opacity, blend, fontFamily, fontSize, fontWeight, italic, letterSpacing, lineHeight, fillStyle, textStyle, effectStyle } = n; copiedStyle = structuredClone({ fills, stroke, effects, radius, radii, opacity, blend, fillStyle, effectStyle, ...(n.type === 'text' ? { fontFamily, fontSize, fontWeight, italic, letterSpacing, lineHeight, textStyle } : {}) }) } }
export const canPasteStyle = () => !!copiedStyle
export function pasteStyle() { if (copiedStyle) patchSelection((n) => { const p = { ...copiedStyle }; if (n.type !== 'text') for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'italic', 'letterSpacing', 'lineHeight', 'textStyle'] as const) delete p[k]; return p }) }

// ---------------------------------------------------------------- images
export async function insertImages(files: File[], at?: { x: number; y: number }) {
  if (!canEdit()) return
  const p = at ?? session.engine!.center()
  for (const [i, f] of files.entries()) {
    try {
      const a = await session.assets.upload(f, session.fileId)
      const m = M(), v = session.engine!.view(), k = Math.min(1, (v.w * 0.7) / a.w, (v.h * 0.7) / a.h, 1600 / a.w), w = Math.round(a.w * k), h = Math.round(a.h * k)
      const n = createNode(m, 'rect', { name: a.name.slice(0, 80), w, h, x: Math.round(p.x - w / 2 + i * 24), y: Math.round(p.y - h / 2 + i * 24), lockAspect: true, fills: [{ type: 'image', assetId: a.id, fit: 'fill', opacity: 1 }] })
      m.insert([n]); select([n.id])
    } catch (e) { toast(`${f.name}: ${message(e)}`, 'error') }
  }
}
export async function uploadFill(file: File): Promise<string | null> {
  try { return (await session.assets.upload(file, session.fileId)).id } catch (e) { toast(message(e), 'error'); return null }
}
export function pickFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.multiple = multiple; i.onchange = () => res([...(i.files ?? [])]); i.oncancel = () => res([]); i.click() })
}

// ---------------------------------------------------------------- components
export function createComponent() {
  const m = M(), ids = editable()
  if (!ids.length) return
  m.undo.stopCapturing()
  m.transact(() => {
    let id = ids[0]
    if (ids.length > 1 || m.raw(id)!.type !== 'frame') {
      const first = m.raw(id)!
      wrapInFrame(); id = ed().selection[0]
      m.set(id, { fills: [], clip: false, name: ids.length === 1 ? first.name : 'Component' })
    }
    if (m.raw(id)!.component) return
    m.set(id, { component: { key: nid() } }); select([id])
  })
}
export function insertInstance(def: StoredDef, at = session.engine!.center()) {
  const m = M(), root = def.data.nodes.find((n) => n.id === ROOT)
  if (!root) return
  const own = def.fileId === session.fileId || !def.fileId
  if (!own) session.lib.addExternal(def)
  const n = createNode(m, 'instance', { name: def.name, componentKey: def.key, componentFile: own ? null : def.fileId, w: root.w, h: root.h, x: Math.round(at.x - root.w / 2), y: Math.round(at.y - root.h / 2) })
  m.undo.stopCapturing(); m.insert([n]); select([n.id])
}
export function placeInstanceOf(id: string) {
  const n = M().raw(id), def = n?.component && session.lib.components.get(n.component.key)
  if (def) { const b = worldBounds(M(), id); insertInstance(def, { x: b.x + b.w * 1.5 + 40, y: b.y + b.h / 2 }) }
}
/** Turns an instance back into ordinary, independent layers. */
export function detachInstance() {
  const m = M(), out: string[] = []
  m.undo.stopCapturing()
  m.transact(() => {
    for (const id of editable()) {
      if (m.raw(id)?.type !== 'instance') continue
      const nodes: DesignNode[] = []
      const visit = (src: string, parent: string | null) => {
        const n = m.get(src)!, copy: DesignNode = { ...structuredClone(n), id: nid(), parentId: parent, key: undefined, component: null }
        const nested = src !== id && n.type === 'instance'
        if (!nested) { if (n.type === 'instance') copy.type = 'frame'; delete copy.componentKey; delete copy.componentFile; delete copy.overrides }
        nodes.push(copy)
        if (!nested) m.children(src).forEach((c) => visit(c, copy.id))
        return copy.id
      }
      out.push(visit(id, m.raw(id)!.parentId)); m.insert(nodes); m.remove([id])
    }
  })
  if (out.length) select(out)
}
export const resetOverrides = () => { const id = ed().selection[0]?.split('/')[0]; if (id && M().raw(id)?.type === 'instance') { const def = session.lib.component(M().raw(id)!.componentKey!, M().raw(id)!.componentFile), r = def?.data.nodes.find((n) => n.id === ROOT); M().transact(() => M().set(id, { overrides: {}, ...(r ? { w: r.w, h: r.h } : {}) })) } }
export function addVariant(id: string) {
  const m = M(), n = m.raw(id)
  if (!n?.component) return
  m.undo.stopCapturing()
  m.transact(() => {
    const meta = n.component!, setKey = meta.setKey ?? nid(), props = meta.props && Object.keys(meta.props).length ? meta.props : { Variant: 'Default' }
    m.set(id, { component: { ...meta, setKey, props } })
    const siblings = variantsOf(setKey).length + (meta.setKey ? 0 : 1)
    const { nodes, roots } = m.clone([id], true), root = nodes.find((k) => k.id === roots[0])!, first = Object.keys(props)[0]
    root.component = { key: nid(), setKey, props: { ...props, [first]: `${first} ${siblings + 1}` } }
    const b = [...variantNodes(setKey), id].map((v) => m.raw(v)!).reduce((x, v) => Math.max(x, v.y + v.h), -Infinity)
    root.y = b + 24; root.order = m.topOrder(root.parentId)
    m.insert(nodes); select([root.id])
  })
}
export const variantsOf = (setKey: string) => [...session.lib.components.values()].filter((d) => d.setKey === setKey && !d.data.deleted)
const variantNodes = (setKey: string) => M().ids().filter((id) => M().raw(id)?.component?.setKey === setKey)
export function setVariantProp(id: string, prop: string, value: string) { const c = M().raw(id)!.component!; M().update({ [id]: { component: { ...c, props: { ...c.props, [prop]: value } } } }) }
export function renameVariantProp(setKey: string, from: string, to: string) {
  if (!to.trim() || from === to) return
  M().transact(() => { for (const id of variantNodes(setKey)) { const c = M().raw(id)!.component!; if (c.props && from in c.props) M().set(id, { component: { ...c, props: Object.fromEntries(Object.entries(c.props).map(([k, v]) => [k === from ? to.trim() : k, v])) } }) } })
}
export function addVariantProp(setKey: string) {
  M().transact(() => { for (const id of variantNodes(setKey)) { const c = M().raw(id)!.component!; let i = Object.keys(c.props ?? {}).length + 1; while (c.props && `Property ${i}` in c.props) i++; M().set(id, { component: { ...c, props: { ...c.props, [`Property ${i}`]: 'Default' } } }) } })
}
/** Swaps to the variant that best matches the requested property value, keeping overrides. */
export function switchVariant(instId: string, options: StoredDef[], prop: string, value: string) {
  const cur = options.find((o) => o.key === M().get(instId)?.componentKey)
  const want = { ...cur?.props, [prop]: value }
  const best = options.filter((o) => o.props[prop] === value).sort((a, b) => score(b, want) - score(a, want))[0]
  if (best) swapComponent(instId, best)
}
const score = (d: StoredDef, want: Record<string, string>) => Object.entries(want).filter(([k, v]) => d.props[k] === v).length
export function swapComponent(instId: string, def: StoredDef) {
  const n = M().raw(instId), old = n && session.lib.component(n.componentKey!, n.componentFile), a = old?.data.nodes.find((k) => k.id === ROOT), b = def.data.nodes.find((k) => k.id === ROOT)
  if (!n || !b) return
  const same = a && Math.abs(a.w - n.w) < 0.5 && Math.abs(a.h - n.h) < 0.5 // follow the new size unless this one was resized
  M().transact(() => M().set(instId, { componentKey: def.key, componentFile: def.fileId === session.fileId ? null : def.fileId, name: n.name === old?.name ? def.name : n.name, ...(same ? { w: b.w, h: b.h } : {}) }))
}
export function goToMain(id: string) {
  const n = M().get(id), def = n?.componentKey && session.lib.component(n.componentKey, n.componentFile) as StoredDef | undefined
  if (!def || def.data.deleted) { toast('The main component is no longer in this file.', 'info'); return }
  if (def.fileId && def.fileId !== session.fileId) { window.open(`/file/${def.fileId}`, '_blank', 'noopener'); return }
  const show = () => { if (def.data.mainId) { select([def.data.mainId]); session.engine?.fitSelection() } }
  if (def.data.pageId && def.data.pageId !== ed().pageId) void session.openPage(def.data.pageId).then(show); else show()
}

// ---------------------------------------------------------------- styles
export async function createStyle(kind: StyleKind, name: string, value: DesignStyle['value'], link = true) {
  const s: DesignStyle = { key: nid(), kind, name, value }
  try { await session.lib.saveStyle(s); if (link) patchSelection(styleLink(kind, s.key)) } catch (e) { toast(message(e), 'error') }
}
export const styleLink = (kind: StyleKind, key: string | null): Patch => kind === 'color' ? { fillStyle: key } : kind === 'text' ? { textStyle: key } : kind === 'effect' ? { effectStyle: key } : { radiusToken: key }
/** Unlinks a style but keeps its current look on the layers. */
export function detachStyle(kind: StyleKind) {
  patchSelection((n) => { const s = styled(n, session.lib)
    return { ...styleLink(kind, null), ...(kind === 'color' ? { fills: s.fills } : kind === 'effect' ? { effects: s.effects } : kind === 'number' ? { radius: s.radius } : { fontFamily: s.fontFamily, fontSize: s.fontSize, fontWeight: s.fontWeight, italic: s.italic, letterSpacing: s.letterSpacing, lineHeight: s.lineHeight }) } })
}
export async function updateStyle(s: DesignStyle) {
  try {
    await session.lib.saveStyle(s)
    // Linked text and tokenised gaps change size, so lay this page out again.
    if (canEdit()) M().transact(() => { for (const id of M().ids()) { const n = M().raw(id)!; if (s.kind === 'text' && n.textStyle === s.key) M().set(id, { textStyle: s.key, ...s.value.text }); if (s.kind === 'number' && n.gapToken === s.key && n.layout) M().set(id, { layout: { ...n.layout, gap: s.value.number ?? 0 } }) } })
  } catch (e) { toast(message(e), 'error') }
}
export function exportTokens() {
  const out: Record<string, Record<string, unknown>> = {}
  for (const s of session.lib.styles.values()) {
    const v = s.value
    const [type, value] = s.kind === 'color' ? (v.fills?.[0]?.type === 'solid' ? ['color', v.fills[0].color + Math.round(v.fills[0].opacity * 255).toString(16).padStart(2, '0')] : ['gradient', v.fills?.[0]])
      : s.kind === 'text' ? ['typography', v.text] : s.kind === 'effect' ? ['shadow', v.effects] : ['dimension', `${v.number}px`]
    ;(out[s.kind] ??= {})[s.name] = { $type: type, $value: value }
  }
  download(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }), `${safeName(ed().file!.name)}.tokens.json`)
}

// ---------------------------------------------------------------- native document import and export
interface NativeFile { app: 'gridwell'; version: 1; name: string; pages: { name: string; canvas: CanvasData }[]; components: StoredDef[]; styles: DesignStyle[] }
export async function exportNative() {
  const { rpc } = await import('@/lib/supabase')
  await session.flush()
  const pages = await Promise.all(ed().file!.pages.map(async (p) => {
    if (p.id === ed().pageId) return { name: p.name, canvas: M().toJSON() }
    const d = await rpc<{ canvas: CanvasData | null; state: string | null }>('load_document', { p_page: p.id })
    return { name: p.name, canvas: d.state ? await decodeState(d.state) : d.canvas ?? { version: 1 as const, nodes: [] } }
  }))
  const data: NativeFile = { app: 'gridwell', version: 1, name: ed().file!.name, pages, components: [...session.lib.components.values()], styles: [...session.lib.styles.values()] }
  download(new Blob([JSON.stringify(data)], { type: 'application/json' }), `${safeName(data.name)}.gridwell.json`)
}
export async function decodeState(state: string): Promise<CanvasData> {
  const [{ DocModel, REMOTE }, Y, { fromBase64 }] = await Promise.all([import('./model/doc'), import('yjs'), import('@/lib/utils')])
  const m = new DocModel(session.lib); Y.applyUpdate(m.ydoc, fromBase64(state), REMOTE)
  const json = m.toJSON(); m.destroy(); return json
}
const TYPES = new Set(Object.keys(LABEL))
export function cleanCanvas(c: unknown): CanvasData | null {
  const v = c as CanvasData
  if (!v || !Array.isArray(v.nodes)) return null
  const nodes = v.nodes.filter((n) => n && typeof n.id === 'string' && !n.id.includes('/') && TYPES.has(n.type) && [n.x, n.y, n.w, n.h].every(Number.isFinite)).map((n) => ({ ...n, name: String(n.name ?? LABEL[n.type]).slice(0, 200), rotation: Number(n.rotation) || 0, order: Number(n.order) || 0, parentId: n.parentId ?? null }))
  const ids = new Set(nodes.map((n) => n.id))
  return { version: 1, ...(typeof v.background === 'string' ? { background: v.background } : {}), nodes: nodes.filter((n) => !n.parentId || ids.has(n.parentId)) }
}
/** Brings a native document into the current page, beside what is already there. */
export async function importNative(file: File) {
  let data: NativeFile
  try { data = JSON.parse(await file.text()) } catch { toast('That file is not a Gridwell document.', 'error'); return }
  const pages = Array.isArray(data?.pages) ? data.pages.map((p) => cleanCanvas(p?.canvas)).filter((p): p is CanvasData => !!p && p.nodes.length > 0) : []
  if (data?.app !== 'gridwell' || !pages.length) { toast('That file is not a Gridwell document, or it is empty.', 'error'); return }
  const m = M(), added: string[] = []
  for (const s of data.styles ?? []) if (s?.key && !session.lib.styles.has(s.key)) await session.lib.saveStyle({ key: s.key, kind: s.kind, name: s.name, value: s.value }).catch(() => {})
  const roots0 = m.children(null)
  let x = roots0.length ? unionBounds(m, roots0).x + unionBounds(m, roots0).w + 120 : 0
  m.undo.stopCapturing()
  m.transact(() => {
    for (const page of pages) {
      const map = new Map(page.nodes.map((n) => [n.id, nid()])), roots = page.nodes.filter((n) => !n.parentId)
      const left = Math.min(...roots.map((n) => n.x)), top = Math.min(...roots.map((n) => n.y)), right = Math.max(...roots.map((n) => n.x + n.w)), base = m.topOrder(null)
      m.insert(page.nodes.map((n) => ({ ...n, id: map.get(n.id)!, parentId: n.parentId ? map.get(n.parentId)! : null, ...(n.parentId ? {} : { x: n.x - left + x, y: n.y - top, order: base + n.order }),
        ...(n.component && session.lib.components.has(n.component.key) ? { component: null } : {}),
        ...(n.interactions ? { interactions: n.interactions.map((i) => ({ ...i, target: i.target ? map.get(i.target) : undefined })) } : {}) })))
      added.push(...roots.map((r) => map.get(r.id)!)); x += right - left + 120
    }
  })
  select(added); session.engine?.fitSelection()
  toast(`Imported ${added.length} ${added.length === 1 ? 'item' : 'items'} onto this page`)
}
