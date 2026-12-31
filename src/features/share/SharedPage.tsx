import { Maximize, Minus, Play, Plus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { Logo } from '@/components/Global'
import { Button, Empty, IconButton, Loading } from '@/components/ui/button'
import { Select } from '@/components/ui/overlay'
import { loadFont } from '@/lib/fonts'
import { isNetworkError, rpc, supabase } from '@/lib/supabase'
import { timeAgo } from '@/lib/utils'
import { useAuth } from '@/stores/auth'
import { AssetStore } from '../editor/assets'
import { FileLibrary, toDef } from '../editor/library'
import { DocModel } from '../editor/model/doc'
import type { CanvasData, DesignStyle } from '../editor/model/types'
import { Renderer } from '../editor/render/renderer'
import { styled } from '../editor/render/text'
import { Player } from '../editor/ui/Player'
import { StaticViewer } from '../editor/ui/StaticViewer'

interface SharedFile { id: string; name: string; needs_login?: boolean; pages: { id: string; name: string; canvas: CanvasData }[]; components: Parameters<typeof toDef>[0][]; styles: DesignStyle[] }
/** Opens a share link: signed-in people join the file, everyone else gets a read-only view. */
export function SharedPage() {
  const { token = '' } = useParams()
  return <SharedView token={token} />
}
/** A public file can be opened by its own id. `missing` is shown when it is not public. */
export function PublicFile({ missing }: { missing?: ReactNode }) {
  const { id = '' } = useParams()
  return <SharedView key={id} token={id} open missing={missing} />
}
/** What people see without an account: the one public file, a list of them, or the login page if there are none. */
export function PublicHome() {
  const [files, setFiles] = useState<{ id: string; name: string; updated_at: string }[] | null>(null), [error, setError] = useState<unknown>(null)
  useEffect(() => { document.title = 'Gridwell'; rpc<NonNullable<typeof files>>('public_files').then(setFiles, setError) }, [])
  if (error) return isNetworkError(error) ? <Offline /> : <Navigate to="/login" replace />
  if (!files) return <Loading label="Loading" />
  if (!files.length) return <Navigate to="/login" replace />
  if (files.length === 1) return <SharedView token={files[0].id} open />
  return <div className="flex min-h-dvh flex-col bg-bg"><header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-sidebar px-3"><Logo /><span className="flex-1 text-[13px] font-medium">Gridwell</span><Link to="/login" className="text-xs text-muted hover:text-fg">Log in</Link></header>
    <main className="mx-auto w-full max-w-2xl px-4 py-10"><h1 className="mb-6 text-xl">Files</h1><ul className="divide-y divide-line rounded-md border border-line">{files.map((f) => <li key={f.id}><Link to={`/file/${f.id}`} className="flex min-h-12 items-center gap-4 px-4 py-2.5 hover:bg-hover"><span className="min-w-0 flex-1 truncate text-sm">{f.name}</span><span className="text-xs text-muted">Edited {timeAgo(f.updated_at)}</span></Link></li>)}</ul></main></div>
}
const Offline = () => <Empty title="You are offline" action={<Button onClick={() => location.reload()}>Try again</Button>}>Connect to the internet to open shared files.</Empty>

function SharedView({ token, open = false, missing }: { token: string; open?: boolean; missing?: ReactNode }) {
  const { ready, session } = useAuth(), go = useNavigate()
  const [file, setFile] = useState<SharedFile | null>(null), [error, setError] = useState<unknown>(null)
  useEffect(() => {
    if (!ready) return
    const show = () => rpc<SharedFile>('get_shared_file', { p_token: token }).then((f) => (f.needs_login ? go(`/login?next=${encodeURIComponent(`/s/${token}`)}`, { replace: true }) : setFile(f)))
    if (session && !open) rpc<string | null>('redeem_share_link', { p_token: token }).then((id) => (id ? go(`/file/${id}`, { replace: true }) : show())).catch(setError)
    else show().catch(setError)
  }, [ready, session, open, token, go])
  if (error) return isNetworkError(error) ? <Offline /> : missing ?? <Empty title="This link does not work" action={<Button onClick={() => go('/')}>Go to Gridwell</Button>}>It may have expired or been turned off. Ask the owner for a new one.</Empty>
  return file ? <Viewer file={file} token={token} open={open} signedIn={!!session} /> : <Loading label="Opening shared file" />
}
function Viewer({ file, token, open, signedIn }: { file: SharedFile; token: string; open: boolean; signedIn: boolean }) {
  const stage = useRef<HTMLDivElement>(null), press = (key: string) => stage.current?.querySelector('[role=img]')?.dispatchEvent(new KeyboardEvent('keydown', { key }))
  const [page, setPage] = useState(0), [present, setPresent] = useState(false), [version, setVersion] = useState(0)
  const env = useMemo(() => {
    const lib = new FileLibrary(file.id, false), assets = new AssetStore()
    lib.components = new Map(file.components.map((c) => [c.key, toDef(c)])); lib.styles = new Map(file.styles.map((s) => [s.key, s]))
    return { lib, assets, renderer: new Renderer(lib, { image: assets.image }) }
  }, [file])
  const canvas = file.pages[page]?.canvas, model = useMemo(() => { const m = new DocModel(env.lib); if (canvas) m.insert(canvas.nodes); m.readOnly = true; return m }, [canvas, env])
  useEffect(() => {
    document.title = `${file.name} · Gridwell`
    const bump = () => setVersion((v) => v + 1)
    env.lib.onChange = () => { env.renderer.texts.clear(); model.refresh(); bump() }; env.assets.onLoad = bump
    void supabase.functions.invoke('shared-assets', { body: { token } }).then(({ data }) => { env.assets.useShared(data?.urls ?? {}); bump() })
    return () => { env.lib.onChange = () => {}; env.assets.onLoad = () => {} }
  }, [env, file.name, token, model])
  useEffect(() => {
    const want = new Set<string>(), visit = (id: string) => { const n = model.get(id); if (!n) return; if (n.type === 'text') { const s = styled(n, env.lib); want.add([s.fontFamily, s.fontWeight ?? 400, !!s.italic].join('|')) } model.children(id).forEach(visit) }
    model.children(null).forEach(visit)
    void Promise.all([...want].map((k) => { const [f, w, i] = k.split('|'); return loadFont(f, Number(w), i === 'true') })).then((r) => { if (r.some(Boolean)) env.lib.fontsChanged() })
  }, [model, env])
  const close = useCallback(() => setPresent(false), [])
  return <div className="flex h-dvh flex-col"><header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-sidebar px-3"><Link to="/" aria-label="Gridwell"><Logo /></Link><h1 className="min-w-0 flex-1 truncate text-[13px] font-medium">{file.name}</h1>
    {file.pages.length > 1 && <span className="w-32"><Select compact label="Page" value={String(page)} onChange={(v) => setPage(Number(v))} options={file.pages.map((p, i) => ({ value: String(i), label: p.name }))} /></span>}
    <Button size="sm" onClick={() => setPresent(true)}><Play />Present</Button>{!signedIn && <Link to={`/login?next=${encodeURIComponent(open ? `/file/${file.id}` : `/s/${token}`)}`} className={`shrink-0 text-xs text-muted hover:text-fg ${open ? '' : 'max-sm:hidden'}`}>{open ? 'Log in' : 'Log in to comment'}</Link>}</header>
    {model.size ? <div ref={stage} className="relative min-h-0 flex-1"><StaticViewer tree={model} renderer={env.renderer} background={canvas?.background} version={version} className="absolute inset-0" />
      <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 rounded-md border border-line bg-panel p-1 shadow-pop"><IconButton label="Zoom out" onClick={() => press('-')}><Minus /></IconButton><IconButton label="Fit to screen" onClick={() => press('0')}><Maximize /></IconButton><IconButton label="Zoom in" onClick={() => press('+')}><Plus /></IconButton></div></div> : <Empty title="This page is empty" />}
    {present && <Player tree={model} renderer={env.renderer} version={version} onClose={close} title={file.name} />}</div>
}
