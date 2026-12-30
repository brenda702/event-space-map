import { apply, contains, invert, localMatrix, mul, outline, worldMatrix, worldBounds, intersects, IDENTITY, type Box, type Mat, type Pt } from '../model/geometry'
import type { DesignNode, Tree } from '../model/types'

let probe: CanvasRenderingContext2D | null = null
const ctx = () => (probe ??= document.createElement('canvas').getContext('2d')!)

function onShape(n: DesignNode, p: Pt, tol: number) {
  if (n.type === 'rect' || n.type === 'text' || n.type === 'frame' || n.type === 'instance') return contains({ x: 0, y: 0, w: n.w, h: n.h }, p)
  const path = new Path2D(outline(n)), c = ctx()
  const open = n.type === 'line' || n.type === 'arrow' || (n.type === 'path' && !n.path?.closed)
  if (!open && c.isPointInPath(path, p.x, p.y)) return true
  c.lineWidth = (n.stroke?.width ?? 0) + tol * 2
  return (open || !!n.stroke) && c.isPointInStroke(path, p.x, p.y)
}

/** Deepest layer under a point, as a chain from the outermost ancestor. Empty when nothing is hit. */
export function hitTest(t: Tree, p: Pt, tol: number, skip?: Set<string>): string[] {
  const visit = (id: string, world: Mat): string[] | null => {
    const n = t.get(id)
    if (!n || n.visible === false || n.locked || skip?.has(id)) return null
    const m = mul(world, localMatrix(n)), q = apply(invert(m), p.x, p.y)
    const container = n.type === 'frame' || n.type === 'instance'
    if (container && n.clip !== false && !contains({ x: 0, y: 0, w: n.w, h: n.h }, q)) return null
    const kids = t.children(id)
    for (let i = kids.length - 1; i >= 0; i--) { const r = visit(kids[i], m); if (r) return [id, ...r] }
    if (n.type === 'group') return null
    return onShape(n, q, tol) ? [id] : null
  }
  const roots = t.children(null)
  for (let i = roots.length - 1; i >= 0; i--) { const r = visit(roots[i], IDENTITY); if (r) return r }
  return []
}

/** Which layer in a hit chain a click should select, given what is selected now. */
export function pickTarget(t: Tree, chain: string[], selection: string[], deep: boolean): string | null {
  if (!chain.length) return null
  if (deep) return chain[chain.length - 1]
  let i = t.get(chain[0])?.type === 'frame' && chain.length > 1 ? 1 : 0
  const entered = new Set<string>()
  for (const s of selection) for (let n = t.get(s)?.parentId; n; n = t.get(n)?.parentId) entered.add(n)
  while (i < chain.length - 1 && entered.has(chain[i])) i++
  return chain[i]
}

/** Innermost frame under a point that can receive dropped layers. */
export function dropTarget(t: Tree, p: Pt, skip: Set<string>): string | null {
  let best: string | null = null
  const visit = (ids: string[], world: Mat): boolean => {
    for (let i = ids.length - 1; i >= 0; i--) {
      const n = t.get(ids[i])
      if (!n || n.type !== 'frame' || n.visible === false || n.locked || skip.has(n.id)) continue
      const m = mul(world, localMatrix(n))
      if (!contains({ x: 0, y: 0, w: n.w, h: n.h }, apply(invert(m), p.x, p.y))) continue
      best = n.id
      visit(t.children(n.id), m)
      return true
    }
    return false
  }
  visit(t.children(null), IDENTITY)
  return best
}

export function marqueeHits(t: Tree, box: Box, scope: string | null): string[] {
  const out: string[] = []
  const inside = (b: Box) => b.x >= box.x && b.y >= box.y && b.x + b.w <= box.x + box.w && b.y + b.h <= box.y + box.h
  for (const id of t.children(scope)) {
    const n = t.get(id)!
    if (n.visible === false || n.locked) continue
    const b = worldBounds(t, id)
    if (!intersects(b, box)) continue
    // Top-level frames are selected only when fully enclosed; otherwise look inside.
    if (!scope && n.type === 'frame' && t.children(id).length && !inside(b)) out.push(...marqueeHits(t, box, id))
    else out.push(id)
  }
  return out
}
export const localPoint = (t: Tree, id: string, p: Pt) => apply(invert(worldMatrix(t, id)), p.x, p.y)
