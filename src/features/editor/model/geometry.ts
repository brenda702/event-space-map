import type { DesignNode, PathData, PathPoint, Tree } from './types'

export type Mat = [number, number, number, number, number, number]
export interface Pt { x: number; y: number }
export interface Box { x: number; y: number; w: number; h: number }

export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0]
export const mul = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
]
export const apply = (m: Mat, x: number, y: number): Pt => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] })
export function invert(m: Mat): Mat {
  const d = m[0] * m[3] - m[1] * m[2] || 1e-12
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]
}
export const rad = (deg: number) => (deg * Math.PI) / 180
export const normAngle = (d: number) => { const a = ((d % 360) + 360) % 360; return Math.round((a > 180 ? a - 360 : a) * 100) / 100 || 0 }

type Placed = Pick<DesignNode, 'x' | 'y' | 'w' | 'h' | 'rotation' | 'flipX' | 'flipY'>
/** Maps a node's own space (0..w, 0..h) to its parent's space. */
export function localMatrix(n: Placed): Mat {
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2
  const c = Math.cos(rad(n.rotation || 0)), s = Math.sin(rad(n.rotation || 0))
  const fx = n.flipX ? -1 : 1, fy = n.flipY ? -1 : 1
  const m: Mat = [c * fx, s * fx, -s * fy, c * fy, 0, 0]
  m[4] = cx - m[0] * (n.w / 2) - m[2] * (n.h / 2)
  m[5] = cy - m[1] * (n.w / 2) - m[3] * (n.h / 2)
  return m
}
export function worldMatrix(t: Tree, id: string | null): Mat {
  let m = IDENTITY, n = id ? t.get(id) : undefined
  for (let i = 0; n && i < 100; i++) { m = mul(localMatrix(n), m); n = n.parentId ? t.get(n.parentId) : undefined }
  return m
}
/** Position, rotation and flip that reproduce matrix m for a w x h node. */
export function decompose(m: Mat, w: number, h: number, flipX = false): Pick<DesignNode, 'x' | 'y' | 'rotation' | 'flipX' | 'flipY'> {
  const c = apply(m, w / 2, h / 2)
  const mirrored = m[0] * m[3] - m[1] * m[2] < 0
  const fx = flipX, fy = mirrored !== fx
  const s = fx ? -1 : 1
  return { x: c.x - w / 2, y: c.y - h / 2, rotation: normAngle((Math.atan2(m[1] * s, m[0] * s) * 180) / Math.PI), flipX: fx, flipY: fy }
}
export const corners = (m: Mat, w: number, h: number): Pt[] => [apply(m, 0, 0), apply(m, w, 0), apply(m, w, h), apply(m, 0, h)]
export function boundsOf(pts: Pt[]): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
  return pts.length ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 0, h: 0 }
}
export const worldBounds = (t: Tree, id: string): Box => { const n = t.get(id); return n ? boundsOf(corners(worldMatrix(t, id), n.w, n.h)) : { x: 0, y: 0, w: 0, h: 0 } }
export const unionBounds = (t: Tree, ids: string[]): Box => boundsOf(ids.flatMap((id) => { const n = t.get(id); return n ? corners(worldMatrix(t, id), n.w, n.h) : [] }))
export const intersects = (a: Box, b: Box) => a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y
export const contains = (a: Box, p: Pt) => p.x >= a.x && p.x <= a.x + a.w && p.y >= a.y && p.y <= a.y + a.h

/** Ancestor chain from the outermost node to id. */
export function pathTo(t: Tree, id: string): string[] {
  const out: string[] = []
  for (let n = t.get(id), i = 0; n && i < 100; i++) { out.unshift(n.id); n = n.parentId ? t.get(n.parentId) : undefined }
  return out
}
/** Drops ids whose ancestor is also in the list. */
export function topmost(t: Tree, ids: string[]): string[] {
  const set = new Set(ids)
  return ids.filter((id) => t.get(id) && !pathTo(t, id).slice(0, -1).some((a) => set.has(a)))
}
export function descendants(t: Tree, id: string, out: string[] = []): string[] {
  for (const c of t.children(id)) { out.push(c); descendants(t, c, out) }
  return out
}

// ---------------------------------------------------------------- shapes
export function polygonPoints(sides: number, w: number, h: number, ratio?: number): Pt[] {
  const n = ratio === undefined ? sides : sides * 2
  const raw = Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n, r = ratio !== undefined && i % 2 ? ratio : 1
    return { x: Math.cos(a) * r, y: Math.sin(a) * r }
  })
  const b = boundsOf(raw) // stretch to fill the box, as people expect when resizing
  return raw.map((p) => ({ x: ((p.x - b.x) / b.w) * w, y: ((p.y - b.y) / b.h) * h }))
}

/** SVG path for a node's outline in its own space. */
export function outline(n: DesignNode): string {
  const { w, h } = n
  switch (n.type) {
    case 'ellipse': return `M0 ${h / 2}A${w / 2} ${h / 2} 0 1 1 ${w} ${h / 2}A${w / 2} ${h / 2} 0 1 1 0 ${h / 2}Z`
    case 'polygon': return poly(polygonPoints(n.sides ?? 3, w, h), n.radius ?? 0)
    case 'star': return poly(polygonPoints(n.sides ?? 5, w, h, n.starRatio ?? 0.4), n.radius ?? 0)
    case 'line': case 'arrow': return `M0 ${h / 2}L${w} ${h / 2}`
    case 'path': return n.path ? pathString(n.path, w, h) : ''
    default: return roundRect(w, h, n.radii ?? [n.radius ?? 0, n.radius ?? 0, n.radius ?? 0, n.radius ?? 0])
  }
}
function roundRect(w: number, h: number, r: number[]) {
  const k = Math.min(1, w / Math.max(r[0] + r[1], r[3] + r[2], 1e-6), h / Math.max(r[0] + r[3], r[1] + r[2], 1e-6))
  const [a, b, c, d] = r.map((v) => Math.max(0, v) * k)
  if (!(a || b || c || d)) return `M0 0H${w}V${h}H0Z`
  return `M${a} 0H${w - b}A${b} ${b} 0 0 1 ${w} ${b}V${h - c}A${c} ${c} 0 0 1 ${w - c} ${h}H${d}A${d} ${d} 0 0 1 0 ${h - d}V${a}A${a} ${a} 0 0 1 ${a} 0Z`
}
function poly(p: Pt[], radius: number) {
  if (radius <= 0) return 'M' + p.map((q) => `${q.x} ${q.y}`).join('L') + 'Z'
  return p.map((q, i) => {
    const a = p[(i - 1 + p.length) % p.length], b = p[(i + 1) % p.length]
    const la = Math.hypot(a.x - q.x, a.y - q.y), lb = Math.hypot(b.x - q.x, b.y - q.y)
    const r = Math.min(radius, la / 2, lb / 2)
    return `${i ? 'L' : 'M'}${q.x + ((a.x - q.x) / la) * r} ${q.y + ((a.y - q.y) / la) * r}Q${q.x} ${q.y} ${q.x + ((b.x - q.x) / lb) * r} ${q.y + ((b.y - q.y) / lb) * r}`
  }).join('') + 'Z'
}
function segment(a: PathPoint, b: PathPoint, sx: number, sy: number) {
  if (a.ox === undefined && b.ix === undefined) return `L${b.x * sx} ${b.y * sy}`
  return `C${(a.x + (a.ox ?? 0)) * sx} ${(a.y + (a.oy ?? 0)) * sy} ${(b.x + (b.ix ?? 0)) * sx} ${(b.y + (b.iy ?? 0)) * sy} ${b.x * sx} ${b.y * sy}`
}
export function pathString(p: PathData, w = p.w, h = p.h) {
  if (!p.points.length) return ''
  const sx = p.w ? w / p.w : 1, sy = p.h ? h / p.h : 1
  let d = `M${p.points[0].x * sx} ${p.points[0].y * sy}`
  for (let i = 1; i < p.points.length; i++) d += segment(p.points[i - 1], p.points[i], sx, sy)
  if (p.closed && p.points.length > 1) d += segment(p.points[p.points.length - 1], p.points[0], sx, sy) + 'Z'
  return d
}
const bez = (a: number, b: number, c: number, d: number, t: number) => { const u = 1 - t; return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d }
function extrema(a: number, b: number, c: number, d: number) {
  const A = -a + 3 * b - 3 * c + d, B = 2 * (a - 2 * b + c), C = b - a
  const ts = Math.abs(A) < 1e-9 ? (Math.abs(B) < 1e-9 ? [] : [-C / B]) : (() => { const q = B * B - 4 * A * C; if (q < 0) return []; const s = Math.sqrt(q); return [(-B + s) / (2 * A), (-B - s) / (2 * A)] })()
  return ts.filter((t) => t > 0 && t < 1).map((t) => bez(a, b, c, d, t))
}
export function pathBounds(points: PathPoint[], closed: boolean): Box {
  const xs: Pt[] = points.map((p) => ({ x: p.x, y: p.y }))
  const n = points.length
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = points[i], b = points[(i + 1) % n]
    if (a.ox === undefined && b.ix === undefined) continue
    for (const x of extrema(a.x, a.x + (a.ox ?? 0), b.x + (b.ix ?? 0), b.x)) xs.push({ x, y: a.y })
    for (const y of extrema(a.y, a.y + (a.oy ?? 0), b.y + (b.iy ?? 0), b.y)) xs.push({ x: a.x, y })
  }
  return boundsOf(xs)
}
/** Point at t on segment a-b, plus the two halves' handles, for inserting an anchor. */
export function splitSegment(a: PathPoint, b: PathPoint, t: number): { a: PathPoint; mid: PathPoint; b: PathPoint } {
  if (a.ox === undefined && b.ix === undefined) return { a, mid: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, b }
  const L = (p: Pt, q: Pt): Pt => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t })
  const p1 = { x: a.x + (a.ox ?? 0), y: a.y + (a.oy ?? 0) }, p2 = { x: b.x + (b.ix ?? 0), y: b.y + (b.iy ?? 0) }
  const q0 = L(a, p1), q1 = L(p1, p2), q2 = L(p2, b), r0 = L(q0, q1), r1 = L(q1, q2), m = L(r0, r1)
  return { a: { ...a, ox: q0.x - a.x, oy: q0.y - a.y }, mid: { x: m.x, y: m.y, ix: r0.x - m.x, iy: r0.y - m.y, ox: r1.x - m.x, oy: r1.y - m.y }, b: { ...b, ix: q2.x - b.x, iy: q2.y - b.y } }
}
export function nearestOnSegment(a: PathPoint, b: PathPoint, p: Pt) {
  let best = { t: 0, d: Infinity }
  for (let i = 0; i <= 40; i++) {
    const t = i / 40
    const x = bez(a.x, a.x + (a.ox ?? 0), b.x + (b.ix ?? 0), b.x, t), y = bez(a.y, a.y + (a.oy ?? 0), b.y + (b.iy ?? 0), b.y, t)
    const d = Math.hypot(x - p.x, y - p.y); if (d < best.d) best = { t, d }
  }
  return best
}
/** Ramer-Douglas-Peucker simplification for pencil strokes. */
export function simplify(p: Pt[], tol: number): Pt[] {
  if (p.length < 3) return p
  const a = p[0], b = p[p.length - 1], len = Math.hypot(b.x - a.x, b.y - a.y) || 1e-9
  let max = 0, at = 0
  for (let i = 1; i < p.length - 1; i++) {
    const d = Math.abs((b.x - a.x) * (a.y - p[i].y) - (a.x - p[i].x) * (b.y - a.y)) / len
    if (d > max) { max = d; at = i }
  }
  return max <= tol ? [a, b] : [...simplify(p.slice(0, at + 1), tol).slice(0, -1), ...simplify(p.slice(at), tol)]
}
/** Smooth anchors through points (Catmull-Rom handles). */
export const smooth = (p: Pt[]): PathPoint[] => p.map((q, i) => {
  if (!i || i === p.length - 1) return { ...q }
  const dx = (p[i + 1].x - p[i - 1].x) / 6, dy = (p[i + 1].y - p[i - 1].y) / 6
  return { ...q, ix: -dx, iy: -dy, ox: dx, oy: dy }
})
/** Turns absolute anchors into a node box plus path data relative to it. */
export function pathNode(points: PathPoint[], closed: boolean): Box & { path: PathData } {
  const b = pathBounds(points, closed)
  return { ...b, path: { closed, w: b.w, h: b.h, points: points.map((p) => ({ ...p, x: p.x - b.x, y: p.y - b.y })) } }
}
