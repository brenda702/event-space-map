// Compact inputs shared by the editor panels.
import { Eye, EyeOff, Minus, Plus } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { IconButton } from '@/components/ui/button'
import { Popover, Segmented, Select } from '@/components/ui/overlay'
import { clamp, cn, round } from '@/lib/utils'
import { session } from '../collab/session'
import { pickFiles, uploadFill } from '../actions'
import { ACCEPT } from '../assets'
import type { Fill, Stop } from '../model/types'
import { rgba } from '../render/text'

const gesture = { begin: () => session?.model.beginGesture(), end: () => session?.model.endGesture() }

/** Number field: type a value or a sum, use arrow keys, or drag its label. */
export function Num({ label, value, onChange, min = -Infinity, max = Infinity, step = 1, icon, suffix = '', disabled, digits = 2, className }: { label: string; value: number | undefined; onChange(v: number): void; min?: number; max?: number; step?: number; icon?: ReactNode; suffix?: string; disabled?: boolean; digits?: number; className?: string }) {
  const show = value === undefined ? '' : `${round(value, digits)}${suffix}`
  const [text, setText] = useState(show), focus = useRef(false), drag = useRef<{ x: number; v: number } | null>(null)
  useEffect(() => { if (!focus.current) setText(show) }, [show])
  const commit = () => {
    const src = text.replace(',', '.').replace(/[^\d.+\-*/() ]/g, '')
    const v = calc(src)
    if (v !== null && (value === undefined || round(v, digits) !== round(value, digits))) onChange(clamp(v, min, max)); else setText(show)
  }
  return <label className={cn('relative flex min-w-0 items-center', className)} title={label}>
    <span className={cn('absolute left-0 grid h-7 w-6 select-none place-items-center text-[11px] text-muted [&_svg]:size-3', !disabled && 'cursor-ew-resize touch-none')}
      onPointerDown={(e) => { if (disabled || value === undefined) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, v: value }; gesture.begin() }}
      onPointerMove={(e) => { if (drag.current) onChange(clamp(round(drag.current.v + Math.round((e.clientX - drag.current.x) / 2) * step * (e.shiftKey ? 10 : 1), digits), min, max)) }}
      onPointerUp={() => { if (drag.current) { drag.current = null; gesture.end() } }}>{icon ?? label[0]}</span>
    <input aria-label={label} inputMode="decimal" className="field pl-6 pr-1 tabular-nums" value={text} placeholder={value === undefined ? 'Mixed' : ''} disabled={disabled}
      onFocus={(e) => { focus.current = true; e.target.select() }} onChange={(e) => setText(e.target.value)} onBlur={() => { focus.current = false; commit() }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { commit(); e.currentTarget.blur() } else if (e.key === 'Escape') { setText(show); focus.current = false; e.currentTarget.blur() }
        else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && value !== undefined) { e.preventDefault(); const v = clamp(round(value + step * (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1), digits), min, max); setText(`${v}${suffix}`); onChange(v) }
      }} />
  </label>
}
/** Evaluates + - * / and brackets without eval. */
export function calc(s: string): number | null {
  let i = 0
  const skip = () => { while (s[i] === ' ') i++ }
  const factor = (): number => { skip(); if (s[i] === '-') { i++; return -factor() } if (s[i] === '+') { i++; return factor() } if (s[i] === '(') { i++; const v = sum(); skip(); if (s[i++] !== ')') return NaN; return v } const m = /^\d*\.?\d+|^\d+\.?/.exec(s.slice(i)); if (!m) return NaN; i += m[0].length; return parseFloat(m[0]) }
  const term = (): number => { let v = factor(); for (skip(); s[i] === '*' || s[i] === '/'; skip()) v = s[i++] === '*' ? v * factor() : v / factor(); return v }
  const sum = (): number => { let v = term(); for (skip(); s[i] === '+' || s[i] === '-'; skip()) v = s[i++] === '+' ? v + term() : v - term(); return v }
  const v = sum(); skip()
  return i === s.length && Number.isFinite(v) ? v : null
}

export function TextInput({ value, onCommit, label, className, placeholder, disabled }: { value: string; onCommit(v: string): void; label: string; className?: string; placeholder?: string; disabled?: boolean }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  return <input aria-label={label} placeholder={placeholder} disabled={disabled} className={cn('field', className)} value={v} maxLength={200} onChange={(e) => setV(e.target.value)} onBlur={() => (v.trim() && v !== value ? onCommit(v.trim()) : setV(value))} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setV(value); requestAnimationFrame(() => (e.target as HTMLElement).blur()) } }} />
}
export function Section({ title, action, children }: { title: string; action?: ReactNode; children?: ReactNode }) {
  return <section aria-label={title} className="border-b border-line px-3 py-2.5"><div className="flex h-7 items-center justify-between"><h3 className="text-xs font-medium">{title}</h3><div className="flex items-center">{action}</div></div>{children && <div className="mt-1 space-y-2">{children}</div>}</section>
}
export const Row = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cn('grid grid-cols-2 gap-2', className)}>{children}</div>
export const AddButton = ({ label, onClick }: { label: string; onClick(): void }) => <IconButton label={label} size="iconSm" onClick={onClick}><Plus /></IconButton>
export const RemoveButton = ({ label, onClick }: { label: string; onClick(): void }) => <IconButton label={label} size="iconSm" onClick={onClick}><Minus /></IconButton>
export const EyeButton = ({ on, onClick, label }: { on: boolean; onClick(): void; label: string }) => <IconButton label={on ? `Hide ${label}` : `Show ${label}`} size="iconSm" onClick={onClick}>{on ? <Eye /> : <EyeOff />}</IconButton>

// ---------------------------------------------------------------- colour
const hsv = (hex: string): [number, number, number] => { const v = parseInt(hex.slice(1), 16) || 0, r = (v >> 16) / 255, g = ((v >> 8) & 255) / 255, b = (v & 255) / 255, M = Math.max(r, g, b), d = M - Math.min(r, g, b); const h = !d ? 0 : M === r ? ((g - b) / d + 6) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4; return [h * 60, M ? d / M : 0, M] }
const toHex = (h: number, s: number, v: number) => { const f = (n: number) => { const k = (n + h / 60) % 6; return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255).toString(16).padStart(2, '0') }; return `#${f(5)}${f(3)}${f(1)}` }
export const parseHex = (s: string) => { const t = s.trim().replace(/^#/, '').toLowerCase(); return /^[0-9a-f]{3}$/.test(t) ? '#' + [...t].map((c) => c + c).join('') : /^[0-9a-f]{6}([0-9a-f]{2})?$/.test(t) ? '#' + t.slice(0, 6) : null }

function Track({ label, value, background, onChange }: { label: string; value: number; background: string; onChange(v: number): void }) {
  const at = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); onChange(clamp((e.clientX - r.left) / r.width, 0, 1)) }
  return <div role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} className="relative h-3 touch-none rounded-sm border border-line" style={{ background }}
    onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); gesture.begin(); at(e) }} onPointerMove={(e) => e.buttons && at(e)} onPointerUp={gesture.end} onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? 0.01 : e.key === 'ArrowLeft' ? -0.01 : 0; if (d) { e.preventDefault(); onChange(clamp(value + d, 0, 1)) } }}>
    <span className="pointer-events-none absolute -top-0.5 size-3.5 -translate-x-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_#18181b]" style={{ left: `${value * 100}%` }} /></div>
}
export function ColorPicker({ color, opacity, onChange }: { color: string; opacity: number; onChange(c: string, o: number): void }) {
  const [h, setH] = useState(() => hsv(color)), last = useRef(color)
  useEffect(() => { if (color !== last.current) { last.current = color; setH(hsv(color)) } }, [color])
  const emit = (n: [number, number, number]) => { setH(n); last.current = toHex(...n); onChange(last.current, opacity) }
  const at = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); emit([h[0], clamp((e.clientX - r.left) / r.width, 0, 1), 1 - clamp((e.clientY - r.top) / r.height, 0, 1)]) }
  const dropper = (window as unknown as { EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper
  return <div className="space-y-2.5">
    <div role="application" aria-label="Saturation and brightness" className="relative h-36 cursor-crosshair touch-none overflow-hidden rounded-sm" style={{ background: `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,hsl(${h[0]} 100% 50%))` }}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); gesture.begin(); at(e) }} onPointerMove={(e) => e.buttons && at(e)} onPointerUp={gesture.end}>
      <span className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_#18181b]" style={{ left: `${h[1] * 100}%`, top: `${(1 - h[2]) * 100}%` }} /></div>
    <Track label="Hue" value={h[0] / 360} background="linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)" onChange={(v) => emit([Math.min(359.9, v * 360), h[1] || 0.01, h[2]])} />
    <Track label="Opacity" value={opacity} background={`linear-gradient(to right,transparent,${color}),repeating-conic-gradient(#bbb 0 25%,#fff 0 50%) 0/8px 8px`} onChange={(v) => onChange(color, round(v))} />
    <div className="flex gap-2"><Hex color={color} onChange={(c) => onChange(c, opacity)} /><Num label="Opacity" icon="%" className="w-20" value={opacity * 100} min={0} max={100} digits={0} onChange={(v) => onChange(color, v / 100)} />
      {dropper && <button type="button" className="rounded-sm px-2 text-xs text-muted hover:bg-hover hover:text-fg" onClick={() => void new dropper().open().then((r) => onChange(r.sRGBHex, opacity)).catch(() => {})}>Pick</button>}</div>
  </div>
}
export function Hex({ color, onChange, disabled, label = 'Colour code' }: { color: string; onChange(c: string): void; disabled?: boolean; label?: string }) {
  const [v, setV] = useState(color.slice(1).toUpperCase())
  useEffect(() => setV(color.slice(1).toUpperCase()), [color])
  return <input aria-label={label} disabled={disabled} className="field uppercase tabular-nums" value={v} onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} onBlur={() => { const p = parseHex(v); if (p && p !== color) onChange(p); else setV(color.slice(1).toUpperCase()) }} />
}
export const swatch = (f: Fill): React.CSSProperties => f.type === 'solid' ? { background: rgba(f.color, f.opacity) } : f.type === 'image' ? {} : { background: `${f.type === 'linear' ? `linear-gradient(${f.angle + 90}deg` : 'radial-gradient(circle'},${f.stops.map((s) => `${rgba(s.color, s.opacity)} ${s.pos * 100}%`).join(',')})` }
export function Swatch({ f, className }: { f: Fill; className?: string }) {
  const img = f.type === 'image' ? session?.assets.image(f.assetId) : undefined
  return <span className={cn('block size-4 shrink-0 overflow-hidden rounded-sm border border-line bg-[repeating-conic-gradient(#bbb_0_25%,#fff_0_50%)] bg-[length:8px_8px]', className)}>{img ? <img alt="" src={img.src} className="size-full object-cover" /> : <span className="block size-full" style={swatch(f)} />}</span>
}
export function FillEditor({ fill, onChange, noImage }: { fill: Fill; onChange(f: Fill): void; noImage?: boolean }) {
  const [stop, setStop] = useState(0), [busy, setBusy] = useState(false)
  const first = fill.type === 'solid' ? { color: fill.color, opacity: fill.opacity } : fill.type === 'image' ? { color: '#a1a1aa', opacity: 1 } : fill.stops[0]
  const upload = async () => { const [file] = await pickFiles(ACCEPT); if (!file) return; setBusy(true); const id = await uploadFill(file); setBusy(false); if (id) onChange({ type: 'image', assetId: id, fit: 'fill', opacity: fill.opacity, visible: fill.visible }) }
  const kind = async (t: Fill['type']) => {
    if (t === fill.type) return
    if (t === 'image') return upload()
    if (t === 'solid') return onChange({ type: 'solid', ...first, visible: fill.visible })
    const stops: Stop[] = 'stops' in fill ? fill.stops : [{ pos: 0, ...first }, { pos: 1, color: first.color, opacity: 0 }]
    onChange({ type: t, stops, angle: 'angle' in fill ? fill.angle : 90, opacity: 1, visible: fill.visible })
  }
  return <div className="w-60 space-y-3">
    <Segmented label="Fill type" value={fill.type} onChange={(t) => void kind(t)} options={[{ value: 'solid', label: 'Solid' }, { value: 'linear', label: 'Linear' }, { value: 'radial', label: 'Radial' }, ...(noImage ? [] : [{ value: 'image' as const, label: busy ? 'Adding' : 'Image' }])]} />
    {fill.type === 'solid' && <ColorPicker color={fill.color} opacity={fill.opacity} onChange={(color, opacity) => onChange({ ...fill, color, opacity })} />}
    {(fill.type === 'linear' || fill.type === 'radial') && (() => {
      const i = Math.min(stop, fill.stops.length - 1), s = fill.stops[i], put = (p: Partial<Stop>) => onChange({ ...fill, stops: fill.stops.map((x, k) => (k === i ? { ...x, ...p } : x)) })
      return <>
        <div className="relative h-6 rounded-sm border border-line" style={{ background: swatch({ ...fill, type: 'linear', angle: 0 }).background }}>{fill.stops.map((x, k) => <button key={k} type="button" aria-label={`Colour stop ${k + 1}`} aria-pressed={k === i} onClick={() => setStop(k)} style={{ left: `${x.pos * 100}%`, background: x.color }} className={cn('absolute -top-1 h-8 w-3 -translate-x-1/2 rounded-sm border-2 border-white shadow-[0_0_0_1px_#18181b]', k === i && 'shadow-[0_0_0_2px_var(--accent)]')} />)}</div>
        <div className="flex gap-2"><Num label="Stop position" icon="%" value={s.pos * 100} min={0} max={100} digits={0} onChange={(v) => put({ pos: v / 100 })} />{fill.type === 'linear' && <Num label="Angle" icon="°" value={fill.angle} digits={0} onChange={(v) => onChange({ ...fill, angle: v % 360 })} />}
          <AddButton label="Add colour stop" onClick={() => { const n = fill.stops[i + 1] ?? fill.stops[i - 1]; onChange({ ...fill, stops: [...fill.stops, { ...s, pos: round((s.pos + n.pos) / 2) }].sort((a, b) => a.pos - b.pos) }) }} />{fill.stops.length > 2 && <RemoveButton label="Remove colour stop" onClick={() => { onChange({ ...fill, stops: fill.stops.filter((_, k) => k !== i) }); setStop(0) }} />}</div>
        <ColorPicker key={i} color={s.color} opacity={s.opacity} onChange={(color, opacity) => put({ color, opacity })} /></>
    })()}
    {fill.type === 'image' && <><Swatch f={fill} className="h-32 w-full" /><div className="flex gap-2"><Select compact label="Image fit" value={fill.fit} onChange={(fit) => onChange({ ...fill, fit, ...(fit === 'crop' && !fill.crop ? { crop: { x: 0, y: 0, w: 1, h: 1 } } : {}) })} options={[{ value: 'fill', label: 'Fill' }, { value: 'fit', label: 'Fit' }, { value: 'crop', label: 'Crop' }, { value: 'tile', label: 'Tile' }]} />
      <Num label="Opacity" icon="%" value={fill.opacity * 100} min={0} max={100} digits={0} onChange={(v) => onChange({ ...fill, opacity: v / 100 })} /></div>
      <button type="button" disabled={busy} onClick={() => void upload()} className="h-7 w-full rounded-sm border border-line text-xs hover:bg-hover disabled:opacity-50">{busy ? 'Uploading' : 'Replace image'}</button></>}
  </div>
}
export function ColorField({ color, opacity, onChange, label, disabled }: { color: string; opacity: number; onChange(c: string, o: number): void; label: string; disabled?: boolean }) {
  return <div className="flex min-w-0 flex-1 items-center gap-1.5"><Popover side="left" align="start" trigger={<button type="button" disabled={disabled} aria-label={label} className="rounded-sm"><Swatch f={{ type: 'solid', color, opacity }} className="size-7" /></button>}><div className="w-60"><ColorPicker color={color} opacity={opacity} onChange={onChange} /></div></Popover>
    <Hex color={color} disabled={disabled} label={`${label} code`} onChange={(c) => onChange(c, opacity)} /><Num label={`${label} opacity`} icon="%" className="w-16 shrink-0" disabled={disabled} value={opacity * 100} min={0} max={100} digits={0} onChange={(v) => onChange(color, v / 100)} /></div>
}
