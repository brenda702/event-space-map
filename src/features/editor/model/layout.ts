// Resizing rules, constraints and auto layout. Pure functions over a tree, so
// the document and virtual component instances share the same behaviour.
import { apply, boundsOf, corners, localMatrix, pathTo } from './geometry'
import type { DesignNode, MutableTree } from './types'

const near = (a: number, b: number) => Math.abs(a - b) < 0.005
const MIN = 0.01

/** Sets a node's size and lets its contents respond. Text re-wraps via the tree's own rules. */
export function resizeNode(t: MutableTree, id: string, w: number, h: number) {
  const n = t.get(id)
  if (!n) return
  w = Math.max(w, n.type === 'line' || n.type === 'arrow' ? 0 : MIN); h = Math.max(h, n.type === 'line' || n.type === 'arrow' ? 0 : MIN)
  if (near(n.w, w) && near(n.h, h)) return
  const ow = n.w, oh = n.h
  t.set(id, { w, h })
  const now = t.get(id)!
  if (n.type === 'group') return scaleChildren(t, id, now.w / (ow || 1), now.h / (oh || 1))
  if (n.type === 'frame' || (n.type === 'instance' && !t.sealed)) {
    if (n.layout) layoutFrame(t, id)
    else applyConstraints(t, id, ow, oh)
  }
}

function scaleChildren(t: MutableTree, id: string, sx: number, sy: number) {
  for (const c of t.children(id)) {
    const n = t.get(c)!
    const cx = (n.x + n.w / 2) * sx, cy = (n.y + n.h / 2) * sy
    // A rotated child scales along its own axes by the nearest matching factor.
    const turned = Math.abs(Math.sin((n.rotation * Math.PI) / 180)) > 0.7
    resizeNode(t, c, n.w * (turned ? sy : sx), n.h * (turned ? sx : sy))
    const m = t.get(c)!
    t.set(c, { x: cx - m.w / 2, y: cy - m.h / 2 })
  }
}

function applyConstraints(t: MutableTree, id: string, ow: number, oh: number) {
  const f = t.get(id)!
  const axis = (mode: string | undefined, pos: number, size: number, from: number, to: number): [number, number] => {
    switch (mode) {
      case 'right': case 'bottom': return [pos + to - from, size]
      case 'both': return [pos, Math.max(MIN, size + to - from)]
      case 'center': return [pos + (to - from) / 2, size]
      case 'scale': { const k = from ? to / from : 1; return [pos * k, size * k] }
      default: return [pos, size]
    }
  }
  for (const c of t.children(id)) {
    const n = t.get(c)!
    const [x, w] = axis(n.constraintH, n.x, n.w, ow, f.w), [y, h] = axis(n.constraintV, n.y, n.h, oh, f.h)
    if (!near(w, n.w) || !near(h, n.h)) resizeNode(t, c, w, h)
    const m = t.get(c)!
    if (!near(x, m.x) || !near(y, m.y)) t.set(c, { x, y })
  }
}

/** Positions an auto-layout frame's children, then grows or shrinks the frame where it hugs. */
export function layoutFrame(t: MutableTree, id: string) {
  const f = t.get(id)
  const l = f?.layout
  if (!f || !l) return
  const kids = t.children(id).filter((c) => t.get(c)!.visible !== false)
  const row = l.mode === 'horizontal'
  const main = row ? 'w' : 'h', cross = row ? 'h' : 'w'
  const hugMain = row ? l.hugW : l.hugH, hugCross = row ? l.hugH : l.hugW
  const padMain = row ? l.padL + l.padR : l.padT + l.padB, padCross = row ? l.padT + l.padB : l.padL + l.padR
  const fillsMain = (n: DesignNode) => !hugMain && !!(row ? n.fillW : n.fillH)
  const fillsCross = (n: DesignNode) => !!(row ? n.fillH : n.fillW)
  const get = (c: string) => t.get(c)!
  const size = (c: string, axis: 'w' | 'h', v: number) => { const n = get(c); if (!near(n[axis], v)) resizeNode(t, c, axis === 'w' ? v : n.w, axis === 'h' ? v : n.h) }

  // Cross size first: text heights depend on their width.
  const crossAvail = hugCross ? Math.max(0, ...kids.filter((c) => !fillsCross(get(c))).map((c) => get(c)[cross])) : f[cross] - padCross
  for (const c of kids) if (fillsCross(get(c)) && crossAvail > 0) size(c, cross, crossAvail)

  const fixed = kids.filter((c) => !fillsMain(get(c)))
  const flexible = kids.filter((c) => fillsMain(get(c)))
  const between = l.justify === 'between' && !hugMain && !flexible.length && kids.length > 1
  const gaps = between ? 0 : l.gap * Math.max(0, kids.length - 1)
  if (flexible.length) {
    const share = Math.max(1, (f[main] - padMain - gaps - fixed.reduce((s, c) => s + get(c)[main], 0)) / flexible.length)
    for (const c of flexible) size(c, main, share)
  }
  const used = kids.reduce((s, c) => s + get(c)[main], 0) + gaps
  const w = { ...f }
  if (hugMain) w[main] = Math.max(1, used + padMain)
  if (hugCross) w[cross] = Math.max(1, Math.max(0, ...kids.map((c) => get(c)[cross])) + padCross)
  if (kids.length && (!near(w.w, f.w) || !near(w.h, f.h))) t.set(id, { w: w.w, h: w.h })
  else { w.w = f.w; w.h = f.h }

  const free = w[main] - padMain - used
  let pos = (row ? l.padL : l.padT) + (between ? 0 : l.justify === 'center' ? free / 2 : l.justify === 'end' ? free : 0)
  const step = between ? free / (kids.length - 1) : l.gap
  for (const c of kids) {
    const n = get(c)
    const slack = w[cross] - padCross - n[cross]
    const off = (row ? l.padT : l.padL) + (l.align === 'center' ? slack / 2 : l.align === 'end' ? slack : 0)
    const x = row ? pos : off, y = row ? off : pos
    if (!near(n.x, x) || !near(n.y, y)) t.set(c, { x, y })
    pos += n[main] + step
  }
}

/** Shrinks or grows a group so its box matches its children, without moving them on screen. */
export function refitGroup(t: MutableTree, id: string) {
  const g = t.get(id)
  const kids = t.children(id)
  if (!g || !kids.length) return
  const b = boundsOf(kids.flatMap((c) => { const n = t.get(c)!; return corners(localMatrix(n), n.w, n.h) }))
  if (near(b.x, 0) && near(b.y, 0) && near(b.w, g.w) && near(b.h, g.h)) return
  const c = apply(localMatrix(g), b.x + b.w / 2, b.y + b.h / 2)
  if (!near(b.x, 0) || !near(b.y, 0)) for (const k of kids) { const n = t.get(k)!; t.set(k, { x: n.x - b.x, y: n.y - b.y }) }
  t.set(id, { x: c.x - b.w / 2, y: c.y - b.h / 2, w: b.w, h: b.h })
}

/** Re-runs layout for the given nodes and everything above them, deepest first. */
export function reflow(t: MutableTree, ids: Iterable<string>, skip?: Set<string>) {
  const depth = new Map<string, number>()
  for (const id of ids) pathTo(t, id).forEach((a, i) => depth.set(a, i))
  for (const [id] of [...depth].sort((a, b) => b[1] - a[1])) {
    if (skip?.has(id)) continue
    const n = t.get(id)
    if (n?.type === 'instance' && t.sealed) continue
    if (n?.layout && n.type !== 'group') layoutFrame(t, id)
    else if (n?.type === 'group') refitGroup(t, id)
  }
}
