// Runs a prototype: frames as screens, with overlays, triggers and transitions.
import { ChevronLeft, ChevronRight, Maximize, RotateCcw, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Empty, IconButton } from '@/components/ui/button'
import { hitTest } from '../canvas/hit'
import { descendants, worldBounds, type Box } from '../model/geometry'
import type { Interaction, TransitionKind, Tree } from '../model/types'
import type { Renderer } from '../render/renderer'

interface Screen { id: string; key: number; via: TransitionKind; ms: number; leaving?: boolean }
let seq = 0
export function Player({ tree, renderer, start, version, onClose, title }: { tree: Tree; renderer: Renderer; start?: string; version?: unknown; onClose(): void; title: string }) {
  const frames = useMemo(() => tree.children(null).filter((id) => tree.get(id)?.type === 'frame' && tree.get(id)?.visible !== false).sort((a, b) => { const p = tree.get(a)!, q = tree.get(b)!; return Math.abs(p.y - q.y) > 200 ? p.y - q.y : p.x - q.x }), [tree, version]) // eslint-disable-line react-hooks/exhaustive-deps
  const linked = useMemo(() => frames.find((f) => [f, ...descendants(tree, f)].some((id) => tree.get(id)?.interactions?.length)), [frames, tree])
  const first = start && frames.includes(start) ? start : linked ?? frames[0]
  const [screens, setScreens] = useState<Screen[]>(() => (first ? [{ id: first, key: ++seq, via: 'instant', ms: 0 }] : [])), [overlays, setOverlays] = useState<Screen[]>([]), [history, setHistory] = useState<string[]>([])
  const root = useRef<HTMLDivElement>(null), current = screens.at(-1)?.id
  const show = useCallback((id: string, via: TransitionKind = 'instant', ms = 0) => { setOverlays([]); setScreens((s) => [...s.slice(-1).map((x) => ({ ...x, leaving: true })), { id, key: ++seq, via, ms }]) }, [])
  const run = useCallback((i: Interaction) => {
    if (i.action === 'navigate' && i.target && tree.get(i.target)) { setHistory((h) => (current ? [...h, current] : h)); show(i.target, i.transition, i.transition === 'instant' ? 0 : i.duration) }
    else if (i.action === 'overlay' && i.target && tree.get(i.target)) setOverlays((o) => [...o, { id: i.target!, key: ++seq, via: i.transition, ms: i.transition === 'instant' ? 0 : i.duration }])
    else if (i.action === 'close') setOverlays((o) => o.slice(0, -1))
    else if (i.action === 'back') { const p = history.at(-1); if (p) { setHistory(history.slice(0, -1)); show(p, i.transition, i.transition === 'instant' ? 0 : i.duration) } }
  }, [current, history, show, tree])
  const step = useCallback((d: number) => { const i = frames.indexOf(current ?? ''), n = frames[i + d]; if (n) { setHistory([]); show(n) } }, [current, frames, show])
  useEffect(() => { root.current?.focus(); const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement) { e.stopPropagation(); onClose() } else if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); step(1) } else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1) } }; addEventListener('keydown', k, true); return () => removeEventListener('keydown', k, true) }, [onClose, step])
  const close = () => { if (document.fullscreenElement) void document.exitFullscreen(); onClose() }
  return <div ref={root} role="dialog" aria-modal aria-label={`Preview of ${title}`} tabIndex={-1} className="fixed inset-0 z-50 flex flex-col bg-canvas outline-none">
    <div className="flex h-11 shrink-0 items-center gap-1 border-b border-line bg-sidebar px-2">
      <span className="min-w-0 flex-1 truncate px-2 text-[13px]">{current ? tree.get(current)?.name : title}</span>
      <IconButton label="Previous frame" disabled={frames.indexOf(current ?? '') <= 0} onClick={() => step(-1)}><ChevronLeft /></IconButton><span className="text-xs tabular-nums text-muted">{frames.indexOf(current ?? '') + 1} / {frames.length}</span><IconButton label="Next frame" disabled={frames.indexOf(current ?? '') >= frames.length - 1} onClick={() => step(1)}><ChevronRight /></IconButton>
      <IconButton label="Start again" disabled={!first} onClick={() => { setHistory([]); show(first!) }}><RotateCcw /></IconButton>
      {document.fullscreenEnabled && <IconButton label="Full screen" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : root.current!.requestFullscreen())}><Maximize /></IconButton>}
      <IconButton label="Close preview" onClick={close}><X /></IconButton></div>
    <div className="relative min-h-0 flex-1 overflow-hidden">
      {!first ? <Empty title="No frames to present" action={<Button onClick={close}>Back to the design</Button>}>Put each screen in a frame, then present.</Empty> : <>
        {screens.map((s) => <View key={s.key} s={s} tree={tree} renderer={renderer} version={version} run={run} active={!s.leaving && !overlays.length} onEntered={() => setScreens((l) => l.filter((x) => !x.leaving))} />)}
        {overlays.map((s, i) => <View key={s.key} s={s} overlay tree={tree} renderer={renderer} version={version} run={run} active={i === overlays.length - 1} onOutside={() => setOverlays((o) => o.slice(0, -1))} />)}</>}
    </div>
  </div>
}

function View({ s, tree, renderer, version, run, active, overlay, onOutside, onEntered }: { s: Screen; tree: Tree; renderer: Renderer; version?: unknown; run(i: Interaction): void; active: boolean; overlay?: boolean; onOutside?(): void; onEntered?(): void }) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), hovered = useRef<string | null>(null), [scale, setScale] = useState(0), [flash, setFlash] = useState(false)
  const n = tree.get(s.id), w = n?.w ?? 1, h = n?.h ?? 1
  useEffect(() => { const el = box.current!; const fit = () => setScale(Math.min(1, (el.clientWidth - (el.clientWidth < 600 ? 0 : 48)) / w, h > 1300 && !overlay ? 1 : (el.clientHeight - (el.clientWidth < 600 ? 0 : 32)) / h)); fit(); const o = new ResizeObserver(fit); o.observe(el); return () => o.disconnect() }, [w, h, overlay])
  useEffect(() => { const c = canvas.current; if (!c || !scale || !n) return; const r = Math.min(3, devicePixelRatio || 1) * scale; c.width = Math.max(1, Math.round(w * r)); c.height = Math.max(1, Math.round(h * r)); const x = c.getContext('2d')!; x.setTransform(r, 0, 0, r, -n.x * r, -n.y * r); renderer.drawNode(x, tree, s.id) }, [scale, n, w, h, renderer, s.id, tree, version])
  const ready = scale > 0
  useEffect(() => {
    if (!ready) return
    const el = box.current!, d = { 'slide-left': 'translateX(100%)', 'slide-right': 'translateX(-100%)', 'slide-up': 'translateY(100%)', 'slide-down': 'translateY(-100%)' }[s.via as string]
    if (!s.ms || s.leaving) { onEntered?.(); return }
    const a = el.animate(d ? [{ transform: d }, { transform: 'none' }] : [{ opacity: 0 }, { opacity: 1 }], { duration: s.ms, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'backwards' })
    a.onfinish = () => onEntered?.()
    return () => a.cancel()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])
  useEffect(() => { // timers run while this screen is on top
    if (!active) return
    const timers = [s.id, ...descendants(tree, s.id)].flatMap((id) => (tree.get(id)?.interactions ?? []).filter((i) => i.trigger === 'delay').map((i) => setTimeout(() => run(i), i.delay ?? 1000)))
    return () => timers.forEach(clearTimeout)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, s.id])
  const chain = (e: React.PointerEvent | React.MouseEvent) => { const r = canvas.current!.getBoundingClientRect(); return hitTest(unlocked(tree), { x: (e.clientX - r.left) / scale + n!.x, y: (e.clientY - r.top) / scale + n!.y }, 2).filter((id, i, a) => a[0] === s.id || i > 0) }
  const find = (ids: string[], t: Interaction['trigger']) => { for (const id of [...ids].reverse()) { const i = tree.get(id)?.interactions?.find((x) => x.trigger === t); if (i) return { id, i } } return null }
  const spots: Box[] = useMemo(() => (flash && n ? [s.id, ...descendants(tree, s.id)].filter((id) => tree.get(id)?.interactions?.some((i) => i.trigger !== 'delay')).map((id) => worldBounds(tree, id)) : []), [flash, n, s.id, tree])
  if (!n) return null
  return <div ref={box} className={`absolute inset-0 flex overflow-auto scroll-thin ${overlay ? 'bg-black/40' : 'bg-canvas'}`} onClick={(e) => { if (overlay && e.target === e.currentTarget) onOutside?.() }}>
    <div className="relative m-auto shrink-0" style={{ width: w * scale, height: h * scale }}>
      <canvas ref={canvas} className="block size-full"
        onClick={(e) => { const f = active && find(chain(e), 'click'); if (f) run(f.i); else { setFlash(true); setTimeout(() => setFlash(false), 450) } }}
        onPointerMove={(e) => { if (!active) return; const c = chain(e), f = find(c, 'hover'); (e.target as HTMLElement).style.cursor = find(c, 'click') ? 'pointer' : 'default'; if (f && hovered.current !== f.id) run(f.i); hovered.current = f?.id ?? null }} />
      {spots.map((b, i) => <span key={i} className="pointer-events-none absolute border-2 border-accent bg-accent/20" style={{ left: (b.x - n.x) * scale, top: (b.y - n.y) * scale, width: b.w * scale, height: b.h * scale }} />)}
    </div></div>
}
/** Locked layers still respond when presenting. */
const unlocked = (t: Tree): Tree => ({ children: (id) => t.children(id), get: (id) => { const n = t.get(id); return n?.locked ? { ...n, locked: false } : n } })
