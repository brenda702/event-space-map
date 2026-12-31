import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, MessageCircle, Play, Share2 } from 'lucide-react'
import { Button, Empty, IconButton, Loading } from '@/components/ui/button'
import { ContextMenu } from '@/components/ui/overlay'
import { isNetworkError } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { useAuth } from '@/stores/auth'
import { useTheme } from '@/stores/ui'
import { PublicFile } from '../share/SharedPage'
import * as A from './actions'
import { CanvasEngine } from './canvas/engine'
import { FileSession, session } from './collab/session'
import { Renderer } from './render/renderer'
import { useShortcuts } from './shortcuts'
import { canEdit, ed, set, useEditor } from './store'
import { CommentsButton, CommentsLayer } from './ui/Comments'
import { EditorDialogs } from './ui/Dialogs'
import { dragged, LeftSidebar } from './ui/LeftSidebar'
import { layerMenu } from './ui/menus'
import { Player } from './ui/Player'
import { PropertiesPanel } from './ui/PropertiesPanel'
import { Toolbar } from './ui/Toolbar'
import { Select } from '@/components/ui/overlay'

const useNarrow = () => { const q = '(max-width: 767px)', [n, setN] = useState(() => matchMedia(q).matches); useEffect(() => { const m = matchMedia(q), f = () => setN(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, []); return n }

export function EditorPage() {
  const { id = '' } = useParams(), user = useAuth((s) => s.session!.user), profile = useAuth((s) => s.profile), go = useNavigate(), narrow = useNarrow()
  const [state, setState] = useState<{ s: FileSession; error?: unknown } | null>(null), ready = useEditor((s) => !!s.file), name = useEditor((s) => s.file?.name), present = useEditor((s) => s.present)
  const who = useRef(profile); who.current = profile
  useEffect(() => {
    const s = new FileSession(id, { id: user.id, name: who.current?.full_name || user.email?.split('@')[0] || 'Someone', avatar: who.current?.avatar_url ?? null })
    setState({ s })
    s.start().catch((error) => setState((c) => (c?.s === s ? { s, error } : c)))
    return () => { void s.stop() }
  }, [id, user.id, user.email])
  useEffect(() => { document.title = name ? `${name} · Gridwell` : 'Gridwell' }, [name])
  useShortcuts(ready && !narrow)
  if (state?.error) {
    const offline = isNetworkError(state.error), problem = <Empty title={offline ? 'You are offline' : 'File not available'} action={<div className="flex gap-2"><Button onClick={() => go('/files')}>Go to your files</Button>{offline && <Button variant="primary" onClick={() => location.reload()}>Try again</Button>}</div>}>{offline ? 'This file has not been opened on this device before, so it needs a connection.' : 'It may have been deleted, or it has not been shared with this account.'}</Empty>
    return offline ? problem : <PublicFile missing={problem} />
  }
  if (!state || !ready) return <Loading label="Opening file" />
  return <div className="flex h-dvh flex-col overflow-hidden bg-bg">
    {narrow ? <MobileBar /> : <Toolbar />}
    <Workspace key={id} s={state.s} narrow={narrow} />
    <EditorDialogs />
    {present && <Present />}
  </div>
}
function Present() {
  const present = useEditor((s) => s.present)!, lib = useEditor((s) => s.lib), props = useEditor((s) => s.props), renderer = useMemo(() => new Renderer(session.lib, { image: session.assets.image }), [lib])
  const close = useCallback(() => set({ present: null }), [])
  return <Player tree={session.model} renderer={renderer} start={present.start} version={`${lib}-${props}`} onClose={close} title={ed().file!.name} />
}
function MobileBar() {
  const { file, pageId } = useEditor(), go = useNavigate()
  return <header className="flex h-12 shrink-0 items-center gap-1 border-b border-line bg-sidebar px-2"><IconButton label="Back to files" onClick={() => go('/files')}><ArrowLeft /></IconButton><span className="min-w-0 flex-1 truncate text-[13px] font-medium">{file?.name}</span>
    {file && file.pages.length > 1 && <span className="w-28"><Select compact label="Page" value={pageId ?? undefined} onChange={(p) => void session.openPage(p)} options={file.pages.map((p) => ({ value: p.id, label: p.name }))} /></span>}
    <IconButton label="Present" onClick={() => set({ present: {} })}><Play /></IconButton><IconButton label="Share" onClick={() => set({ dialog: 'share' })}><Share2 /></IconButton></header>
}

function Workspace({ s, narrow }: { s: FileSession; narrow: boolean }) {
  const host = useRef<HTMLDivElement>(null), { leftOpen, rightOpen, panels, pageReady, editingPath, tool } = useEditor(), background = useEditor((x) => (x.props, session?.model.background)), dark = useTheme((t) => t.dark)
  const [widths, setWidths] = useState(() => { try { return { l: 240, r: 260, ...JSON.parse(localStorage.getItem('gridwell-panels') ?? '{}') } } catch { return { l: 240, r: 260 } } })
  useEffect(() => { const e = new CanvasEngine(host.current!, s); s.engine = e; e.syncAll(); if (ed().pageReady) e.restoreView(ed().pageId!); return () => { s.engine = null; e.destroy() } }, [s])
  useEffect(() => { if (s.engine) s.engine.interactive = !narrow }, [narrow, s])
  useEffect(() => { s.engine?.render() }, [dark, s])
  const save = (w: typeof widths) => { setWidths(w); try { localStorage.setItem('gridwell-panels', JSON.stringify(w)) } catch { /* private mode */ } }
  const show = panels && !narrow
  return <div className="flex min-h-0 flex-1">
    {show && leftOpen && <Resizable side="left" width={widths.l} onWidth={(l) => save({ ...widths, l })}><LeftSidebar /></Resizable>}
    <main aria-label="Canvas" className="relative min-w-0 flex-1 overflow-hidden bg-canvas" style={background ? { background } : undefined}
      onDragOver={(e) => { if (canEdit() && (e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes('application/x-gridwell-component'))) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' } }}
      onDrop={(e) => { e.preventDefault(); const p = s.engine!.toWorld(e), files = [...e.dataTransfer.files]; if (dragged.def && e.dataTransfer.types.includes('application/x-gridwell-component')) { A.insertInstance(dragged.def, p); dragged.def = null } else if (files.length) { const json = files.find((f) => f.name.endsWith('.json')); if (json) void A.importNative(json); else void A.insertImages(files.filter((f) => f.type.startsWith('image/')), p) } }}>
      <ContextMenu items={layerMenu}><div className="absolute inset-0"><div ref={host} data-canvas data-testid="canvas" tabIndex={0} role="application" aria-label="Design canvas. Tab moves between layers and arrow keys move the selected one." className="absolute inset-0 touch-none outline-offset-[-2px]" /></div></ContextMenu>
      <CommentsLayer />
      {!pageReady && <div className="absolute inset-0 bg-canvas"><Loading label="Loading page" /></div>}
      <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center gap-2 [&>*]:pointer-events-auto">
        {editingPath && <div className="flex items-center gap-3 rounded-md border border-line bg-panel py-1 pl-3 pr-1 text-xs shadow-pop"><span>Drag points to move them. Click a line to add one. Alt-click switches corner and curve.</span><Button size="sm" variant="primary" onClick={() => set({ editingPath: null })}>Done</Button></div>}
        {tool === 'comment' && <p className="flex items-center gap-2 rounded-md border border-line bg-panel px-3 py-1.5 text-xs shadow-pop"><MessageCircle className="size-3.5 text-muted" />Click where you want to comment</p>}
        {!narrow && !editingPath && tool !== 'comment' && <CommentsButton />}
        {narrow && <p className="rounded-md border border-line bg-panel px-3 py-1.5 text-xs text-muted">Preview only on small screens. Edit on a tablet or computer.</p>}
      </div>
    </main>
    {show && rightOpen && <Resizable side="right" width={widths.r} onWidth={(r) => save({ ...widths, r })}><PropertiesPanel /></Resizable>}
  </div>
}
function Resizable({ side, width, onWidth, children }: { side: 'left' | 'right'; width: number; onWidth(w: number): void; children: React.ReactNode }) {
  const drag = useRef<{ x: number; w: number } | null>(null), fit = (w: number) => Math.min(420, Math.max(200, w))
  return <div className={cn('relative shrink-0 border-line', side === 'left' ? 'border-r' : 'border-l')} style={{ width }}>{children}
    <div role="separator" aria-orientation="vertical" aria-label={`Resize ${side} panel`} aria-valuenow={width} aria-valuemin={200} aria-valuemax={420} tabIndex={0} className={cn('absolute inset-y-0 z-10 w-1.5 cursor-col-resize touch-none transition-colors hover:bg-accent/50', side === 'left' ? '-right-1' : '-left-1')}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, w: width } }} onPointerMove={(e) => { if (drag.current) onWidth(fit(drag.current.w + (e.clientX - drag.current.x) * (side === 'left' ? 1 : -1))) }} onPointerUp={() => { drag.current = null }}
      onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? 16 : e.key === 'ArrowLeft' ? -16 : 0; if (d) { e.preventDefault(); e.stopPropagation(); onWidth(fit(width + (side === 'left' ? d : -d))) } }} /></div>
}
