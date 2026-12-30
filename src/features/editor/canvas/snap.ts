import { worldBounds, type Box } from '../model/geometry'
import type { Tree } from '../model/types'

export interface Guide { axis: 'x' | 'y'; at: number; from: number; to: number }
interface Line { at: number; from: number; to: number }
export class Snapper {
  private xs: Line[] = []; private ys: Line[] = []
  constructor(t: Tree, moving: Set<string>, parents: (string | null)[], view: Box) {
    for (const p of new Set(parents)) {
      const boxes = t.children(p).filter((c) => !moving.has(c) && t.get(c)!.visible !== false).slice(0, 400).map((c) => worldBounds(t, c))
      if (p) boxes.push(worldBounds(t, p))
      for (const b of boxes) {
        if (b.x > view.x + view.w || b.x + b.w < view.x || b.y > view.y + view.h || b.y + b.h < view.y) continue
        for (const at of [b.x, b.x + b.w / 2, b.x + b.w]) this.xs.push({ at, from: b.y, to: b.y + b.h })
        for (const at of [b.y, b.y + b.h / 2, b.y + b.h]) this.ys.push({ at, from: b.x, to: b.x + b.w })
      }
    }
  }
  private best(lines: Line[], points: number[], tol: number) {
    let d = Infinity
    for (const l of lines) for (const p of points) if (Math.abs(l.at - p) < Math.abs(d)) d = l.at - p
    return Math.abs(d) <= tol ? d : null
  }
  /** Adjustment that lines the box up with its neighbours, plus the guides to draw. */
  snap(b: Box, tol: number, xs = [b.x, b.x + b.w / 2, b.x + b.w], ys = [b.y, b.y + b.h / 2, b.y + b.h]) {
    const dx = this.best(this.xs, xs, tol), dy = this.best(this.ys, ys, tol)
    const guides: Guide[] = []
    const add = (axis: 'x' | 'y', lines: Line[], points: number[], d: number | null, lo: number, hi: number) => {
      if (d === null) return
      for (const p of points) {
        const on = lines.filter((l) => Math.abs(l.at - p - d) < 0.01)
        if (on.length) guides.push({ axis, at: p + d, from: Math.min(lo, ...on.map((l) => l.from)), to: Math.max(hi, ...on.map((l) => l.to)) })
      }
    }
    add('x', this.xs, xs, dx, b.y + (dy ?? 0), b.y + b.h + (dy ?? 0))
    add('y', this.ys, ys, dy, b.x + (dx ?? 0), b.x + b.w + (dx ?? 0))
    return { dx, dy, guides }
  }
}
