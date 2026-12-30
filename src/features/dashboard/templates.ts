// Built-in starters. Each returns ordinary layers, so they stay fully editable.
import { nid } from '@/lib/utils'
import type { DesignNode, Fill, Interaction, NodeType, Patch } from '../editor/model/types'

const fill = (color: string, opacity = 1): Fill[] => [{ type: 'solid', color, opacity }]
class Sketch {
  nodes: DesignNode[] = []
  add(type: NodeType, name: string, parent: string | null, x: number, y: number, w: number, h: number, p: Patch = {}) {
    const n: DesignNode = { id: nid(), type, name, parentId: parent, order: this.nodes.length + 1, x, y, w, h, rotation: 0, ...p }
    this.nodes.push(n); return n.id
  }
  text(s: string, parent: string | null, x: number, y: number, w: number, size: number, p: Patch = {}) {
    const lh = p.lineHeight ?? 1.3, lines = s.split('\n').length
    return this.add('text', s.split('\n')[0].slice(0, 40), parent, x, y, w, Math.ceil(size * lh * lines) + 2, { text: s, fontFamily: 'Inter', fontSize: size, fontWeight: 400, lineHeight: lh, letterSpacing: 0, textAlign: 'left', textResize: 'fixed', fills: fill('#18181b'), ...p })
  }
}
const go = (target: string, transition: Interaction['transition'] = 'slide-left'): Interaction[] => [{ id: nid(), trigger: 'click', action: 'navigate', target, transition, duration: 300 }]

function booth() {
  const s = new Sketch(), M = 60 // 60 px = 1 m
  const hall = s.add('frame', 'Hall section', null, 0, 0, 23 * M, 20 * M, { fills: fill('#f4f4f5'), clip: true })
  const X = 4 * M, Y = 3.5 * M
  s.text('Secondary walkway', hall, X, 1.5 * M, 15 * M, 18, { textAlign: 'center', fills: fill('#52525b') })
  s.text('Main walkway', hall, X, Y + 12 * M + 1.6 * M, 15 * M, 22, { textAlign: 'center', fontWeight: 600, fills: fill('#52525b') })
  const b = s.add('frame', 'Booth 15 m × 12 m', hall, X, Y, 15 * M, 12 * M, { fills: fill('#ffffff'), stroke: { color: '#18181b', opacity: 1, width: 3, align: 'inside' }, clip: false })
  for (let i = 1; i < 15; i++) s.add('line', `${i} m`, b, i * M - 6 * M, 6 * M, 12 * M, 0, { rotation: 90, locked: true, stroke: { color: '#d4d4d8', opacity: 1, width: 1, align: 'center' } })
  for (let i = 1; i < 12; i++) s.add('line', `${i} m`, b, 0, i * M, 15 * M, 0, { locked: true, stroke: { color: '#d4d4d8', opacity: 1, width: 1, align: 'center' } })
  const block = (name: string, x: number, y: number, w: number, h: number, color: string, note = '') => {
    const g = s.add('frame', name, b, x * M, y * M, w * M, h * M, { fills: fill(color), radius: 4, stroke: { color: '#52525b', opacity: 1, width: 1, align: 'inside' } })
    const thin = h < 0.8
    s.text(thin ? `${name}, ${note}` : `${name}\n${note || `${w} × ${h} m`}`, g, 6, h * M / 2 - (thin ? 9 : 17), w * M - 12, 13, { textAlign: 'center', fontWeight: 500, constraintH: 'center', constraintV: 'center' })
  }
  block('Stock room', 5.5, 0.5, 4, 2, '#d4d4d8'); block('Display wall', 0.5, 0.5, 3.5, 0.6, '#e4d8c4', '3.5 m'); block('Display wall', 11, 0.5, 3.5, 0.6, '#e4d8c4', '3.5 m')
  block('Product island', 2, 4.5, 3, 2, '#c9d3e3'); block('Product island', 10, 4.5, 3, 2, '#c9d3e3'); block('Demo area', 6, 4.5, 3, 3, '#e3cfd3')
  block('Counter', 1.5, 9.5, 3, 0.9, '#d9d0e6'); block('Counter', 10.5, 9.5, 3, 0.9, '#d9d0e6')
  s.text('15 m', b, 0, -28, 15 * M, 16, { textAlign: 'center', fontWeight: 600 }); s.text('12 m', b, -62, 6 * M - 12, 50, 16, { textAlign: 'right', fontWeight: 600 })
  s.text('Scale: 60 px = 1 m. Turn on Snap to grid to move blocks in steps of about 13 cm.', hall, X, 19 * M, 15 * M, 14, { textAlign: 'center', fills: fill('#71717a') })
  return s.nodes
}
function mobile() {
  const s = new Sketch(), W = 390, H = 844, card = '#ffffff'
  const screen = (name: string, i: number) => s.add('frame', name, null, i * (W + 90), 0, W, H, { fills: fill('#fafafa'), radius: 28 })
  const home = screen('Home', 0), detail = screen('Details', 1), done = screen('Booked', 2)
  s.text('Good morning', home, 24, 64, 300, 15, { fills: fill('#71717a') }); s.text('Find a workshop', home, 24, 86, 320, 28, { fontWeight: 600 })
  const search = s.add('frame', 'Search', home, 24, 140, 342, 48, { fills: fill('#f0f0f2'), radius: 8 }); s.text('Search by topic or place', search, 16, 14, 280, 14, { fills: fill('#71717a') })
  ;[['Pottery for beginners', 'Sat 10:00 · 2 hours', '#d9c8b8'], ['Linocut printing', 'Sun 14:00 · 3 hours', '#c6cede'], ['Natural dyeing', 'Wed 19:00 · 2 hours', '#dcc6d0']].forEach(([a, b, c], i) => {
    const k = s.add('frame', a, home, 24, 212 + i * 186, 342, 170, { fills: fill(card), radius: 12, stroke: { color: '#e4e4e7', opacity: 1, width: 1, align: 'inside' }, interactions: go(detail) })
    s.add('rect', 'Photo', k, 0, 0, 342, 96, { fills: fill(c) }); s.text(a, k, 16, 108, 300, 16, { fontWeight: 600 }); s.text(b, k, 16, 132, 300, 13, { fills: fill('#52525b') })
  })
  s.add('rect', 'Photo', detail, 0, 0, W, 320, { fills: fill('#d9c8b8') })
  const back = s.add('frame', 'Back', detail, 24, 56, 40, 40, { fills: fill('#ffffff'), radius: 20, interactions: go(home, 'slide-right') }); s.text('‹', back, 0, 3, 40, 24, { textAlign: 'center' })
  s.text('Pottery for beginners', detail, 24, 348, 342, 26, { fontWeight: 600 }); s.text('Saturday 10:00 · 2 hours · 8 places', detail, 24, 388, 342, 14, { fills: fill('#52525b') })
  s.text('Learn to centre clay, pull a wall and\ntrim a foot. You will make two pieces,\nglazed and fired for you to collect.', detail, 24, 424, 342, 15, { lineHeight: 1.5 })
  const btn = s.add('frame', 'Book button', detail, 24, 748, 342, 52, { fills: fill('#18181b'), radius: 10, interactions: go(done, 'slide-up') }); s.text('Book a place', btn, 0, 15, 342, 16, { textAlign: 'center', fontWeight: 600, fills: fill('#ffffff') })
  const tick = s.add('ellipse', 'Circle', done, 155, 280, 80, 80, { fills: fill('#18181b') }); void tick
  s.add('path', 'Tick', done, 178, 306, 34, 26, { stroke: { color: '#ffffff', opacity: 1, width: 5, align: 'center' }, path: { w: 34, h: 26, closed: false, points: [{ x: 0, y: 13 }, { x: 12, y: 26 }, { x: 34, y: 0 }] } })
  s.text('You are booked', done, 24, 392, 342, 26, { fontWeight: 600, textAlign: 'center' }); s.text('We have emailed you the details.', done, 24, 432, 342, 15, { textAlign: 'center', fills: fill('#52525b') })
  const again = s.add('frame', 'Back to workshops', done, 24, 748, 342, 52, { fills: fill('#ffffff'), radius: 10, stroke: { color: '#d4d4d8', opacity: 1, width: 1, align: 'inside' }, interactions: go(home, 'dissolve') }); s.text('Back to workshops', again, 0, 15, 342, 16, { textAlign: 'center', fontWeight: 600 })
  return s.nodes
}
function landing() {
  const s = new Sketch(), W = 1440, f = s.add('frame', 'Desktop', null, 0, 0, W, 1240, { fills: fill('#fafafa') }), text = '#52525b'
  s.text('Harbour Press', f, 96, 40, 240, 18, { fontWeight: 600 }); s.text('Services      Work      Prices      Contact', f, 940, 41, 404, 15, { textAlign: 'right', fills: fill(text) })
  s.text('Small print runs,\ndone properly', f, 96, 180, 640, 68, { fontWeight: 600, lineHeight: 1.08, letterSpacing: -1.5 })
  s.text('Books, posters and packaging from 50 copies.\nSend a file today and see a proof by Friday.', f, 96, 360, 560, 20, { lineHeight: 1.5, fills: fill(text) })
  const b = s.add('frame', 'Primary button', f, 96, 450, 176, 52, { fills: fill('#18181b'), radius: 8 }); s.text('Get a quote', b, 0, 15, 176, 16, { textAlign: 'center', fontWeight: 600, fills: fill('#ffffff') })
  s.add('rect', 'Main photo', f, 800, 160, 544, 420, { radius: 8, fills: [{ type: 'linear', angle: 60, opacity: 1, stops: [{ pos: 0, color: '#c9b8a8', opacity: 1 }, { pos: 1, color: '#8c93a8', opacity: 1 }] }] })
  ;[['Books', 'Section sewn or perfect bound,\nwith a printed proof first.'], ['Posters', 'Up to B1 on papers you can\nfeel before you order.'], ['Packaging', 'Boxes and sleeves cut to size,\nfrom 100 pieces.']].forEach(([a, d], i) => {
    const c = s.add('frame', a, f, 96 + i * 424, 700, 400, 380, { fills: fill('#ffffff'), radius: 8, stroke: { color: '#e4e4e7', opacity: 1, width: 1, align: 'inside' } })
    s.add('rect', 'Photo', c, 0, 0, 400, 220, { fills: fill(['#d8cfc4', '#c6ccd8', '#d6c7cf'][i]) }); s.text(a, c, 24, 244, 350, 22, { fontWeight: 600 }); s.text(d, c, 24, 284, 350, 16, { lineHeight: 1.5, fills: fill(text) })
  })
  return s.nodes
}
function social() {
  const s = new Sketch(), f = s.add('frame', 'Post 1080 × 1080', null, 0, 0, 1080, 1080, { fills: [{ type: 'linear', angle: 90, opacity: 1, stops: [{ pos: 0, color: '#2b2f45', opacity: 1 }, { pos: 1, color: '#6b5570', opacity: 1 }] }] })
  s.add('ellipse', 'Moon', f, 660, 120, 300, 300, { fills: fill('#f2dfc6'), effects: [{ type: 'drop-shadow', x: 0, y: 0, blur: 90, spread: 0, color: '#f2dfc6', opacity: 0.5 }] })
  s.text('Open late\non Friday', f, 90, 560, 900, 132, { fontFamily: 'DM Serif Display', lineHeight: 1.05, fills: fill('#ffffff') })
  s.text('Music, food and the whole collection until 11 pm', f, 90, 890, 900, 34, { fills: fill('#e9dfe8') })
  return s.nodes
}
export const TEMPLATES = [
  { id: 'booth', name: 'Booth floor plan', note: '15 m × 12 m, drawn to scale', make: booth },
  { id: 'mobile', name: 'Mobile app', note: 'Three linked screens', make: mobile },
  { id: 'landing', name: 'Landing page', note: 'Desktop, 1440 px wide', make: landing },
  { id: 'social', name: 'Social post', note: '1080 × 1080 px', make: social },
]
