import { ChevronDown, ChevronRight, Circle, Component, Diamond, Eye, EyeOff, Folder, Frame, Image as ImageIcon, Lock, LockOpen, Minus, MoreHorizontal, MoveUpRight, PenTool, Plus, Scan, Search, Square, Star, Triangle, Type } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button, IconButton, Spinner } from '@/components/ui/button'
import { ContextMenu, Menu, Tabs } from '@/components/ui/overlay'
import { must, supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import * as A from '../actions'
import { session } from '../collab/session'
import { toDef, type StoredDef } from '../library'
import { pathTo } from '../model/geometry'
import { isContainer, isVirtual, ROOT, type DesignNode } from '../model/types'
import { rasterize, regionFor } from '../render/exporter'
import { canEdit, ed, live, select, set, useEditor, type PageInfo } from '../store'
import { layerMenu } from './menus'
import { AddButton } from './controls'
import { addPage, deletePage, movePage, promptRenamePage } from './files'

const ICON: Record<string, ReactNode> = { frame: <Frame />, group: <Folder />, rect: <Square />, ellipse: <Circle />, polygon: <Triangle />, star: <Star />, line: <Minus />, arrow: <MoveUpRight />, path: <PenTool />, text: <Type />, instance: <Diamond /> }
const iconFor = (n: DesignNode) => n.component ? <Component className="text-info" /> : n.isMask ? <Scan /> : n.type === 'rect' && n.fills?.some((f) => f.type === 'image') ? <ImageIcon /> : ICON[n.type]
const ROW = 28

export function LeftSidebar() {
  const tab = useEditor((s) => s.leftTab)
  return <aside aria-label="Layers and assets" className="flex h-full flex-col bg-sidebar">
    <Tabs label="Left panel" value={tab} onChange={(v) => set({ leftTab: v as 'layers' })} tabs={[{ value: 'layers', label: 'Layers' }, { value: 'assets', label: 'Assets' }]}>
      {tab === 'layers' ? <><Pages /><Layers /></> : <Assets />}
    </Tabs>
  </aside>
}

function Pages() {
  const pages = useEditor((s) => s.file?.pages), pageId = useEditor((s) => s.pageId), [open, setOpen] = useState(true), edit = canEdit()
  if (!pages) return null
  const menu = (p: PageInfo) => [{ label: 'Rename', disabled: !edit, onSelect: () => void promptRenamePage(p) }, { label: 'Move up', disabled: !edit || p === pages[0], onSelect: () => void movePage(p, -1) }, { label: 'Move down', disabled: !edit || p === pages.at(-1), onSelect: () => void movePage(p, 1) }, 'separator' as const, { label: 'Delete', danger: true, disabled: !edit || pages.length < 2, onSelect: () => void deletePage(p) }]
  return <section aria-label="Pages" className="shrink-0 border-b border-line py-1.5">
    <div className="flex h-7 items-center justify-between pl-1.5 pr-2"><button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-7 items-center gap-1 rounded-sm pr-2 text-xs font-medium">{open ? <ChevronDown className="size-3.5 text-muted" /> : <ChevronRight className="size-3.5 text-muted" />}Pages</button>{edit && <AddButton label="Add page" onClick={() => void addPage()} />}</div>
    {open && <ul className="max-h-40 overflow-y-auto scroll-thin px-1.5">{pages.map((p) => <ContextMenu key={p.id} items={() => menu(p)}><li className={cn('group flex h-7 items-center rounded-sm pr-0.5 hover:bg-hover', p.id === pageId && 'bg-selected hover:bg-selected')}>
      <button type="button" aria-current={p.id === pageId ? 'page' : undefined} onClick={() => void session.openPage(p.id)} onDoubleClick={() => edit && void promptRenamePage(p)} className="h-7 min-w-0 flex-1 truncate rounded-sm pl-5 text-left text-xs">{p.name}</button>
      <Menu trigger={<Button variant="ghost" size="iconSm" aria-label={`${p.name} options`} className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100"><MoreHorizontal /></Button>} items={menu(p)} /></li></ContextMenu>)}</ul>}
  </section>
}

interface Item { id: string; depth: number; n: DesignNode; parent: boolean }
type Drop = { id: string; where: 'before' | 'after' | 'inside' } | null
function Layers() {
  const tree = useEditor((s) => s.tree), selection = useEditor((s) => s.selection), lib = useEditor((s) => s.lib), ready = useEditor((s) => s.pageReady)
  const [q, setQ] = useState(''), [open, setOpen] = useState<Set<string>>(new Set()), [drop, setDrop] = useState<Drop>(null), [renaming, setRenaming] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null), [view, setView] = useState({ top: 0, h: 600 }), dragging = useRef<string[]>([]), anchor = useRef<string | null>(null)
  // Only rows in view are mounted, so files with thousands of layers stay quick.
  useEffect(() => { const el = box.current!; const m = () => setView({ top: el.scrollTop, h: el.clientHeight }); m(); const o = new ResizeObserver(m); o.observe(el); return () => o.disconnect() }, [])
  const items = useMemo(() => {
    const out: Item[] = [], m = session.model, term = q.trim().toLowerCase()
    const visit = (id: string, depth: number) => {
      const n = m.get(id); if (!n) return
      const kids = m.children(id)
      if (!term || n.name.toLowerCase().includes(term) || n.text?.toLowerCase().includes(term)) out.push({ id, depth: term ? 0 : depth, n, parent: kids.length > 0 && !term })
      if (term || open.has(id)) for (let i = kids.length - 1; i >= 0; i--) visit(kids[i], depth + 1)
    }
    const roots = m.children(null); for (let i = roots.length - 1; i >= 0; i--) visit(roots[i], 0)
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, lib, open, q, ready])
  useEffect(() => { // reveal what was selected on the canvas
    const id = selection[0]; if (!id) return
    const above = isVirtual(id) ? [id.split('/')[0], ...id.split('/').slice(1, -1).map((_, i, a) => [id.split('/')[0], ...a.slice(0, i + 1)].join('/'))] : pathTo(session.model, id).slice(0, -1)
    if (above.some((a) => !open.has(a))) setOpen((o) => new Set([...o, ...above]))
    else { const i = items.findIndex((x) => x.id === id), el = box.current; if (el && i >= 0 && (i * ROW < el.scrollTop || (i + 1) * ROW > el.scrollTop + el.clientHeight)) el.scrollTop = i * ROW - el.clientHeight / 2 }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, items])
  const pick = useCallback((id: string, e: React.MouseEvent) => {
    const cur = ed().selection
    if (e.shiftKey && anchor.current) { const a = items.findIndex((i) => i.id === anchor.current), b = items.findIndex((i) => i.id === id); if (a >= 0) { select(items.slice(Math.min(a, b), Math.max(a, b) + 1).map((i) => i.id)); return } }
    anchor.current = id
    if (e.ctrlKey || e.metaKey) select(cur.includes(id) ? cur.filter((c) => c !== id) : [...cur, id]); else select([id])
  }, [items])
  const onDrop = () => {
    const d = drop, m = session.model; setDrop(null)
    if (!d || !canEdit()) return
    const n = m.raw(d.id); if (!n) return
    m.undo.stopCapturing()
    if (d.where === 'inside') { m.reparent(dragging.current, d.id); setOpen((o) => new Set([...o, d.id])); return }
    const sib = m.children(n.parentId), i = sib.indexOf(d.id)
    m.reparent(dragging.current, n.parentId, d.where === 'before' ? i + 1 : i) // rows run top-first
    if (n.parentId) m.relayout([n.parentId])
  }
  const from = Math.max(0, Math.floor(view.top / ROW) - 8), shown = items.slice(from, from + Math.ceil(view.h / ROW) + 16)
  return <section aria-label="Layers" className="flex min-h-0 flex-1 flex-col">
    <label className="relative mx-2 my-2 block"><span className="sr-only">Search layers</span><Search className="pointer-events-none absolute left-2 top-[7px] size-3.5 text-muted" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search layers" className="field pl-7" /></label>
    <div ref={box} role="tree" aria-label="Layers" aria-multiselectable className="min-h-0 flex-1 overflow-auto scroll-thin pb-6" onScroll={(e) => setView({ top: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight })} onClick={(e) => e.target === e.currentTarget && select([])} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrop(null)}>
      {!ready ? <div className="grid place-items-center py-10"><Spinner /></div> : !items.length ? <p className="px-4 py-6 text-center text-xs text-muted">{q ? 'No layers match.' : canEdit() ? 'Nothing here yet. Press F for a frame or R for a rectangle, then drag on the canvas.' : 'This page is empty.'}</p> :
        <div style={{ height: items.length * ROW, position: 'relative' }}><div style={{ transform: `translateY(${from * ROW}px)` }}>
          {shown.map((i) => <LayerRow key={i.id} item={i} on={selection.includes(i.id)} open={open.has(i.id)} drop={drop?.id === i.id ? drop.where : null} renaming={renaming === i.id} pick={pick}
            onRename={setRenaming} onToggle={(id) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n })}
            onDragStart={(id) => { if (!ed().selection.includes(id)) select([id]); dragging.current = ed().selection.filter((s) => !isVirtual(s)) }} onDragOver={(id, where) => setDrop((d) => (d?.id === id && d.where === where ? d : { id, where }))} onDrop={onDrop} />)}
        </div></div>}
    </div>
  </section>
}
const LayerRow = memo(function LayerRow({ item: { id, depth, n, parent }, on, open, drop, renaming, pick, onToggle, onRename, onDragStart, onDragOver, onDrop }: { item: Item; on: boolean; open: boolean; drop: 'before' | 'after' | 'inside' | null; renaming: boolean; pick(id: string, e: React.MouseEvent): void; onToggle(id: string): void; onRename(id: string | null): void; onDragStart(id: string): void; onDragOver(id: string, w: 'before' | 'after' | 'inside'): void; onDrop(): void }) {
  const edit = canEdit(), hidden = n.visible === false, inner = isVirtual(id)
  return <ContextMenu items={() => { if (!ed().selection.includes(id)) select([id]); return layerMenu() }}>
    <div role="treeitem" aria-selected={on} aria-level={depth + 1} aria-expanded={parent ? open : undefined} draggable={edit && !inner && !renaming}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', n.name); onDragStart(id) }}
      onDragOver={(e) => { if (inner) return; e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(), t = (e.clientY - r.top) / r.height, into = isContainer(n) && n.type !== 'instance'; onDragOver(id, into ? (t < 0.25 ? 'before' : t > 0.75 ? 'after' : 'inside') : t < 0.5 ? 'before' : 'after') }}
      onDrop={(e) => { e.preventDefault(); onDrop() }}
      onMouseEnter={() => { live.hover = id; session.engine?.renderOverlay() }} onMouseLeave={() => { live.hover = null; session.engine?.renderOverlay() }}
      onClick={(e) => pick(id, e)} onDoubleClick={() => edit && !inner && onRename(id)} style={{ paddingLeft: 6 + depth * 14, height: ROW }}
      className={cn('group relative flex cursor-default select-none items-center gap-1.5 pr-1.5 text-xs hover:bg-hover', on && 'bg-selected hover:bg-selected', hidden && 'text-muted opacity-60', drop === 'inside' && 'outline outline-1 -outline-offset-1 outline-accent')}>
      {(drop === 'before' || drop === 'after') && <span className={cn('absolute inset-x-1 h-0.5 bg-accent', drop === 'before' ? '-top-px' : '-bottom-px')} />}
      {parent ? <button type="button" tabIndex={-1} aria-label={open ? 'Collapse' : 'Expand'} className="grid size-4 place-items-center text-muted" onClick={(e) => { e.stopPropagation(); onToggle(id) }}>{open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}</button> : <span className="w-4" />}
      <span className="text-muted [&_svg]:size-3.5">{iconFor(n)}</span>
      {renaming ? <input autoFocus aria-label="Layer name" defaultValue={n.name} maxLength={200} className="field h-5 px-1" onFocus={(e) => e.target.select()} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = n.name; e.currentTarget.blur() } }} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== n.name) session.model.update({ [id]: { name: v } }); onRename(null) }} />
        : <span className="min-w-0 flex-1 truncate">{n.name}</span>}
      {edit && !renaming && !(inner && n.type === 'instance') && <span className="flex shrink-0">
        {!inner && <button type="button" aria-label={n.locked ? 'Unlock' : 'Lock'} onClick={(e) => { e.stopPropagation(); A.toggle('locked', [id]) }} className={cn('grid size-5 place-items-center rounded-sm text-muted hover:text-fg [&_svg]:size-3', !n.locked && 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100')}>{n.locked ? <Lock /> : <LockOpen />}</button>}
        <button type="button" aria-label={hidden ? 'Show' : 'Hide'} onClick={(e) => { e.stopPropagation(); A.toggle('visible', [id]) }} className={cn('grid size-5 place-items-center rounded-sm text-muted hover:text-fg [&_svg]:size-3', !hidden && 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100')}>{hidden ? <EyeOff /> : <Eye />}</button></span>}
    </div></ContextMenu>
})

// ---------------------------------------------------------------- assets
interface Lib { fileId: string; name: string; defs: StoredDef[] }
interface ImageRow { id: string; file_name: string }
function Assets() {
  const lib = useEditor((s) => s.lib), [q, setQ] = useState(''), [shared, setShared] = useState<Lib[] | null>(null), [images, setImages] = useState<ImageRow[]>([]), edit = canEdit()
  useEffect(() => { void (async () => {
    try {
      const rows = (await must(supabase.from('components').select('file_id, key, set_key, variant_props, name, component_data').neq('file_id', session.fileId).order('name').limit(200))) as unknown as Parameters<typeof toDef>[0][]
      const ids = [...new Set(rows.map((r) => r.file_id))]
      const names = new Map(ids.length ? (await must(supabase.from('design_files').select('id, name').in('id', ids).is('deleted_at', null))).map((f) => [f.id as string, f.name as string]) : [])
      const by = new Map<string, Lib>()
      for (const r of rows) { const d = toDef(r), name = names.get(r.file_id); if (!name || d.data.deleted || !d.data.nodes?.length) continue; const l = by.get(r.file_id) ?? { fileId: r.file_id, name, defs: [] }; l.defs.push(d); by.set(r.file_id, l) }
      setShared([...by.values()])
      setImages((await must(supabase.from('assets').select('id, file_name').eq('workspace_id', ed().file!.workspace_id).order('created_at', { ascending: false }).limit(60))) as ImageRow[])
    } catch { setShared([]) }
  })() }, [])
  const match = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase())
  // A set of variants shows once; the instance chooses the variant.
  const tidy = (defs: StoredDef[]) => { const seen = new Set<string>(); return defs.filter((d) => !d.data.deleted && match(d.name) && (!d.setKey || (!seen.has(d.setKey) && seen.add(d.setKey)))) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const own = useMemo(() => tidy([...session.lib.components.values()]), [lib, q])
  const libs = (shared ?? []).map((l) => ({ ...l, defs: tidy(l.defs) })).filter((l) => l.defs.length), pics = images.filter((i) => match(i.file_name))
  return <div className="flex min-h-0 flex-1 flex-col">
    <label className="relative mx-2 my-2 block"><span className="sr-only">Search assets</span><Search className="pointer-events-none absolute left-2 top-[7px] size-3.5 text-muted" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search assets" className="field pl-7" /></label>
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto scroll-thin px-3 pb-6">
      <Group title="Components in this file">{own.length ? <Grid>{own.map((d) => <DefTile key={d.key} d={d} edit={edit} />)}</Grid> : <p className="text-xs text-muted">{q ? 'None match.' : 'Select layers and choose Create component to reuse them.'}</p>}</Group>
      {libs.map((l) => <Group key={l.fileId} title={l.name}><Grid>{l.defs.map((d) => <DefTile key={d.key} d={d} edit={edit} />)}</Grid></Group>)}
      <Group title="Images" action={edit ? <IconButton label="Upload images" size="iconSm" onClick={() => void A.pickFiles('image/png,image/jpeg,image/webp,image/gif,image/svg+xml', true).then((f) => A.insertImages(f))}><Plus /></IconButton> : undefined}>
        {shared === null ? <Spinner className="size-4" /> : pics.length ? <Grid>{pics.map((i) => <ImageTile key={i.id} i={i} edit={edit} />)}</Grid> : <p className="text-xs text-muted">{q ? 'None match.' : 'Images you upload in this workspace appear here.'}</p>}</Group>
    </div></div>
}
const Group = ({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) => <section><div className="mb-1.5 flex h-6 items-center justify-between"><h3 className="truncate text-xs font-medium">{title}</h3>{action}</div>{children}</section>
const Grid = ({ children }: { children: ReactNode }) => <ul className="grid grid-cols-2 gap-2">{children}</ul>
const tile = 'block w-full overflow-hidden rounded-md border border-line bg-canvas text-left hover:border-placeholder disabled:cursor-default'
const DefTile = memo(function DefTile({ d, edit }: { d: StoredDef; edit: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (d.fileId && d.fileId !== session.fileId) session.lib.addExternal(d)
    const nodes = new Map(d.data.nodes.map((n) => [n.id, n])), kids = (p: string | null) => d.data.nodes.filter((n) => n.parentId === p).sort((a, b) => a.order - b.order).map((n) => n.id)
    const t = { get: (id: string) => nodes.get(id), children: kids }, r = regionFor(t, ROOT)
    try { const c = rasterize(t, session.lib, { image: session.assets.image }, r, Math.min(2, 180 / r.box.w, 110 / r.box.h)); c.className = 'absolute inset-1.5 h-[calc(100%-0.75rem)] w-[calc(100%-0.75rem)] object-contain'; ref.current?.replaceChildren(c) } catch { /* preview only */ }
  }, [d])
  return <li><button type="button" draggable={edit} disabled={!edit} title={`Add ${d.name}`} className={tile} onClick={() => A.insertInstance(d)} onDragStart={(e) => { e.dataTransfer.effectAllowed = 'copy'; dragged.def = d; e.dataTransfer.setData('application/x-gridwell-component', d.key) }}>
    <span ref={ref} className="relative block h-16" /><span className="block truncate border-t border-line bg-panel px-2 py-1 text-[11px]">{d.name}</span></button></li>
})
export const dragged: { def: StoredDef | null } = { def: null }
function ImageTile({ i, edit }: { i: ImageRow; edit: boolean }) {
  const [src, setSrc] = useState<string>()
  useEffect(() => { let on = true; void session.assets.load(i.id).then(() => on && setSrc(session.assets.image(i.id)?.src)); return () => { on = false } }, [i.id])
  const add = () => { const img = session.assets.image(i.id); if (!img) return; const c = session.engine!.center(), k = Math.min(1, 480 / (img.naturalWidth || 480)), w = Math.round((img.naturalWidth || 300) * k), h = Math.round((img.naturalHeight || 300) * k); const n = A.createNode(session.model, 'rect', { name: i.file_name.replace(/\.[^.]+$/, ''), w, h, x: Math.round(c.x - w / 2), y: Math.round(c.y - h / 2), lockAspect: true, fills: [{ type: 'image', assetId: i.id, fit: 'fill', opacity: 1 }] }); session.model.insert([n]); select([n.id]) }
  return <li><button type="button" disabled={!edit || !src} className={tile} title={`Add ${i.file_name}`} onClick={add}><span className="grid h-16 place-items-center">{src ? <img src={src} alt="" className="size-full object-cover" /> : <ImageIcon className="size-4 text-muted" />}</span><span className="block truncate border-t border-line bg-panel px-2 py-1 text-[11px]">{i.file_name}</span></button></li>
}
