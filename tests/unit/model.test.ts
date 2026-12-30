import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { DocModel, LOCAL, REMOTE, seedUpdate } from '@/features/editor/model/doc'
import { apply, decompose, localMatrix, pathNode, splitSegment, worldBounds, worldMatrix } from '@/features/editor/model/geometry'
import { snapshotComponent } from '@/features/editor/model/instances'
import type { AutoLayout, ComponentDef, DesignNode, Library, NodeType, Patch } from '@/features/editor/model/types'

class Lib implements Library {
  version = 1
  defs = new Map<string, ComponentDef>()
  component(k: string) { return this.defs.get(k) }
  style() { return undefined }
  measure(n: DesignNode) { const per = 10; return n.textResize === 'height' ? { w: n.w, h: Math.ceil(((n.text ?? '').length * per) / Math.max(n.w, 1)) * 20 } : { w: (n.text ?? '').length * per, h: 20 } }
}
let seq = 0
const node = (type: NodeType, p: Patch = {}): DesignNode => ({ id: `n${++seq}`, type, name: type, parentId: null, order: seq, x: 0, y: 0, w: 100, h: 100, rotation: 0, ...p })
const make = (...nodes: DesignNode[]) => { const lib = new Lib(), m = new DocModel(lib); m.insert(nodes); m.undo.clear(); return { lib, m } }
const auto = (p: Partial<AutoLayout> = {}): AutoLayout => ({ mode: 'horizontal', gap: 10, padT: 5, padR: 5, padB: 5, padL: 5, align: 'start', justify: 'start', hugW: true, hugH: true, ...p })
const link = (a: DocModel, b: DocModel) => { a.ydoc.on('update', (u, o) => o !== REMOTE && Y.applyUpdate(b.ydoc, u, REMOTE)); b.ydoc.on('update', (u, o) => o !== REMOTE && Y.applyUpdate(a.ydoc, u, REMOTE)) }

describe('geometry', () => {
  it('decompose reverses localMatrix, including flips', () => {
    for (const [fx, fy, r] of [[false, false, 30], [true, false, 75], [false, true, -120], [true, true, 10]] as const) {
      const n = node('rect', { x: 12, y: -7, w: 40, h: 90, rotation: r, flipX: fx, flipY: fy }), m = localMatrix(n)
      const back = localMatrix({ ...n, ...decompose(m, n.w, n.h, fx) })
      m.forEach((v, i) => expect(back[i]).toBeCloseTo(v, 1))
    }
  })
  it('bounds curves by their extremes, not their handles', () => {
    const b = pathNode([{ x: 0, y: 0, ox: 0, oy: -100 }, { x: 100, y: 0, ix: 0, iy: -100 }], false)
    expect(b.y).toBeCloseTo(-75); expect(b.h).toBeCloseTo(75)
  })
  it('splitting a curve keeps the point on it', () => {
    const s = splitSegment({ x: 0, y: 0, ox: 0, oy: -100 }, { x: 100, y: 0, ix: 0, iy: -100 }, 0.5)
    expect(s.mid.x).toBeCloseTo(50); expect(s.mid.y).toBeCloseTo(-75)
  })
})

describe('layers', () => {
  it('keeps layers in place on screen when moved into a rotated frame', () => {
    const f = node('frame', { x: 100, y: 50, w: 300, h: 200, rotation: 30 }), r = node('rect', { x: 180, y: 90, w: 40, h: 20, rotation: 10 })
    const { m } = make(f, r), before = worldBounds(m, r.id)
    m.reparent([r.id], f.id)
    expect(m.get(r.id)!.parentId).toBe(f.id)
    const after = worldBounds(m, r.id)
    for (const k of ['x', 'y', 'w', 'h'] as const) expect(after[k]).toBeCloseTo(before[k], 0)
  })
  it('refuses to put a frame inside itself', () => {
    const a = node('frame'), b = node('frame', { parentId: a.id }), { m } = make(a, b)
    m.reparent([a.id], b.id)
    expect(m.get(a.id)!.parentId).toBe(null)
  })
  it('groups follow their children and vanish when empty', () => {
    const g = node('group', { w: 100, h: 100 }), a = node('rect', { parentId: g.id }), b = node('rect', { parentId: g.id, x: 50, y: 50, w: 50, h: 50 })
    const { m } = make(g, a, b)
    m.update({ [b.id]: { x: 150 } })
    expect(m.get(g.id)!.w).toBe(200)
    m.update({ [a.id]: { x: -20 } })
    expect(m.get(g.id)!.x).toBe(-20); expect(worldBounds(m, b.id).x).toBe(150)
    m.remove([a.id, b.id])
    expect(m.get(g.id)).toBeUndefined()
  })
  it('scales group contents and applies frame constraints', () => {
    const f = node('frame', { w: 200, h: 100 }), a = node('rect', { parentId: f.id, x: 150, w: 40, h: 40, constraintH: 'right' }), b = node('rect', { parentId: f.id, x: 10, w: 100, h: 10, constraintH: 'both' })
    const { m } = make(f, a, b)
    m.update({ [f.id]: { w: 300 } })
    expect(m.get(a.id)).toMatchObject({ x: 250, w: 40 }); expect(m.get(b.id)).toMatchObject({ x: 10, w: 200 })
  })
  it('reordering many times never runs out of room between layers', () => {
    const ns = Array.from({ length: 4 }, () => node('rect')), { m } = make(...ns)
    for (let i = 0; i < 300; i++) m.reparent([m.children(null)[3]], null, 1)
    const o = m.children(null).map((c) => m.raw(c)!.order)
    expect(new Set(o).size).toBe(4)
  })
})

describe('auto layout', () => {
  it('spaces children and hugs them', () => {
    const f = node('frame', { layout: auto() }), a = node('rect', { parentId: f.id, w: 50, h: 20 }), b = node('rect', { parentId: f.id, w: 30, h: 40 })
    const { m } = make(f, a, b)
    expect(m.get(f.id)).toMatchObject({ w: 100, h: 50 }); expect(m.get(b.id)).toMatchObject({ x: 65, y: 5 })
    m.update({ [a.id]: { visible: false } })
    expect(m.get(f.id)!.w).toBe(40)
  })
  it('shares free space between filling children and rewraps text', () => {
    const f = node('frame', { w: 210, h: 100, layout: auto({ hugW: false, hugH: false, align: 'center' }) })
    const a = node('text', { parentId: f.id, text: 'abcdefghijklmnopqrst', textResize: 'height', fillW: true, w: 40 }), b = node('rect', { parentId: f.id, w: 90, h: 20 })
    const { m } = make(f, a, b)
    expect(m.get(a.id)).toMatchObject({ w: 100, h: 40, y: 30 }); expect(m.get(b.id)!.x).toBe(115)
  })
  it('nested layouts update outwards from a text change', () => {
    const o = node('frame', { layout: auto({ mode: 'vertical' }) }), i = node('frame', { parentId: o.id, layout: auto() }), t = node('text', { parentId: i.id, text: 'ab', textResize: 'auto' })
    const { m } = make(o, i, t)
    m.update({ [t.id]: { text: 'abcdef' } })
    expect(m.get(i.id)!.w).toBe(70); expect(m.get(o.id)!.w).toBe(80)
  })
})

describe('components', () => {
  const setup = () => {
    const main = node('frame', { layout: auto(), fills: [{ type: 'solid', color: '#111111', opacity: 1 }], component: { key: 'btn' } }), label = node('text', { parentId: main.id, text: 'OK', textResize: 'auto' })
    const { m, lib } = make(main, label)
    const publish = () => { lib.defs.set('btn', { key: 'btn', fileId: null, name: 'Button', props: {}, data: { nodes: snapshotComponent(m, m.raw, main.id) } }); lib.version++ }
    publish()
    const inst = node('instance', { componentKey: 'btn', w: 30, h: 30, x: 200 })
    m.insert([inst])
    return { m, lib, main, label, inst, publish, inner: `${inst.id}/${label.id}` }
  }
  it('main edits reach instances but overrides survive', () => {
    const { m, main, label, inst, inner, publish } = setup()
    m.update({ [inner]: { text: 'Cancel' } })
    expect(m.get(inner)!.text).toBe('Cancel'); expect(m.get(inst.id)!.w).toBe(70) // hugs its own text
    m.update({ [main.id]: { fills: [{ type: 'solid', color: '#222222', opacity: 1 }] }, [label.id]: { fontWeight: 700 } }); publish()
    expect(m.get(inst.id)!.fills![0]).toMatchObject({ color: '#222222' }); expect(m.get(inner)).toMatchObject({ text: 'Cancel', fontWeight: 700 })
    m.update({ [inst.id]: { fills: [{ type: 'solid', color: '#333333', opacity: 1 }] } })
    m.update({ [main.id]: { fills: [{ type: 'solid', color: '#444444', opacity: 1 }] } }); publish()
    expect(m.get(inst.id)!.fills![0]).toMatchObject({ color: '#333333' })
  })
  it('does not let geometry inside an instance drift from the main component', () => {
    const { m, inner } = setup(), x = m.get(inner)!.x
    m.update({ [inner]: { x: 999 } })
    expect(m.get(inner)!.x).toBe(x)
  })
  it('stops at components that contain themselves', () => {
    const { m, lib, main, inst } = setup()
    m.insert([node('instance', { parentId: main.id, componentKey: 'btn', w: 10, h: 10 })])
    lib.defs.set('btn', { key: 'btn', fileId: null, name: 'Button', props: {}, data: { nodes: snapshotComponent(m, m.raw, main.id) } }); lib.version++
    expect(m.get(inst.id)).toBeDefined()
  })
})

describe('collaboration', () => {
  it('merges simultaneous edits to different properties and converges on conflicts', () => {
    const r = node('rect'), a = make(r).m, b = new DocModel(new Lib())
    Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc), REMOTE)
    const before = [Y.encodeStateVector(a.ydoc), Y.encodeStateVector(b.ydoc)]
    a.update({ [r.id]: { x: 50, opacity: 0.2 } }); b.update({ [r.id]: { rotation: 45, opacity: 0.8 } })
    const ua = Y.encodeStateAsUpdate(a.ydoc, before[1]), ub = Y.encodeStateAsUpdate(b.ydoc, before[0])
    Y.applyUpdate(a.ydoc, ub, REMOTE); Y.applyUpdate(b.ydoc, ua, REMOTE)
    expect(a.get(r.id)).toMatchObject({ x: 50, rotation: 45 }); expect(b.get(r.id)).toEqual(a.get(r.id))
  })
  it('undo leaves other people\'s work alone', () => {
    const r = node('rect'), a = make(r).m, b = new DocModel(new Lib())
    Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc), REMOTE); link(a, b)
    a.update({ [r.id]: { x: 10 } }); const s = node('ellipse'); b.insert([s]); b.update({ [r.id]: { y: 77 } })
    a.undo.undo()
    expect(a.get(r.id)).toMatchObject({ x: 0, y: 77 }); expect(a.get(s.id)).toBeDefined(); expect(b.get(r.id)!.x).toBe(0)
    a.undo.redo(); expect(b.get(r.id)!.x).toBe(10)
  })
  it('restoring a version is an ordinary edit that merges and can be undone', () => {
    const r = node('rect'), a = make(r).m, snap = a.toJSON(), b = new DocModel(new Lib())
    Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc), REMOTE); link(a, b)
    const extra = node('star'); a.insert([extra]); a.update({ [r.id]: { x: 500 } })
    a.replaceAll(snap)
    expect(b.toJSON()).toEqual(snap); a.undo.undo(); expect(b.get(extra.id)).toBeDefined()
  })
  it('imported canvas data seeds identically for everyone, and edits still merge', () => {
    const data = make(node('rect', { x: 5 }), node('ellipse')).m.toJSON(), a = new DocModel(new Lib()), b = new DocModel(new Lib())
    expect(seedUpdate(data)).toEqual(seedUpdate(structuredClone(data)))
    Y.applyUpdate(a.ydoc, seedUpdate(data), REMOTE); Y.applyUpdate(b.ydoc, seedUpdate(data), REMOTE); link(a, b)
    expect(a.toJSON()).toEqual(data)
    const id = data.nodes[0].id
    b.update({ [id]: { x: 80 } }); expect(a.get(id)!.x).toBe(80); a.update({ [id]: { x: 90 } }); expect(b.get(id)!.x).toBe(90)
  })
  it('read-only documents ignore edits', () => {
    const r = node('rect'), { m } = make(r); m.readOnly = true
    m.update({ [r.id]: { x: 5 } }); m.remove([r.id])
    expect(m.get(r.id)!.x).toBe(0)
  })
  it('a long drag is a single undo step', () => {
    const r = node('rect'), { m } = make(r)
    m.beginGesture(); for (let i = 1; i <= 50; i++) m.update({ [r.id]: { x: i } }); m.endGesture()
    m.update({ [r.id]: { y: 9 } }); m.undo.undo(); expect(m.get(r.id)).toMatchObject({ x: 50, y: 0 }); m.undo.undo(); expect(m.get(r.id)!.x).toBe(0)
  })
  it('handles thousands of layers quickly', () => {
    const f = node('frame', { w: 5000, h: 5000 }), kids = Array.from({ length: 5000 }, (_, i) => node('rect', { parentId: f.id, x: i, y: i, w: 10, h: 10 }))
    const t = performance.now(), { m } = make(f, ...kids)
    for (let i = 0; i < 60; i++) m.update({ [kids[i].id]: { x: i + 1 } })
    expect(apply(worldMatrix(m, kids[0].id), 0, 0).x).toBe(1)
    expect(performance.now() - t).toBeLessThan(3000); expect(LOCAL).toBeDefined()
  })
})
