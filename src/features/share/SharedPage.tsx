import { Play } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Logo } from '@/components/Global'
import { Button, Empty, Loading } from '@/components/ui/button'
import { Select } from '@/components/ui/overlay'
import { loadFont } from '@/lib/fonts'
import { isNetworkError, rpc, supabase } from '@/lib/supabase'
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
  const { token = '' } = useParams(), { ready, session } = useAuth(), go = useNavigate()
  const [file, setFile] = useState<SharedFile | null>(null), [error, setError] = useState<unknown>(null)
  useEffect(() => {
    if (!ready) return
    if (session) { rpc<string>('redeem_share_link', { p_token: token }).then((id) => go(`/file/${id}`, { replace: true }), setError); return }
    rpc<SharedFile>('get_shared_file', { p_token: token }).then((f) => (f.needs_login ? go(`/login?next=${encodeURIComponent(`/s/${token}`)}`, { replace: true }) : setFile(f)), setError)
  }, [ready, session, token, go])
  if (error) return <Empty title={isNetworkError(error) ? 'You are offline' : 'This link does not work'} action={<Button onClick={() => (isNetworkError(error) ? location.reload() : go('/files'))}>{isNetworkError(error) ? 'Try again' : 'Go to Gridwell'}</Button>}>{isNetworkError(error) ? 'Connect to the internet to open shared files.' : 'It may have expired or been turned off. Ask the owner for a new one.'}</Empty>
  return file ? <Viewer file={file} token={token} /> : <Loading label="Opening shared file" />
}
function Viewer({ file, token }: { file: SharedFile; token: string }) {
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
    <Button size="sm" onClick={() => setPresent(true)}><Play />Present</Button><Link to={`/login?next=${encodeURIComponent(`/s/${token}`)}`} className="text-xs text-muted hover:text-fg max-sm:hidden">Log in to comment</Link></header>
    {model.size ? <StaticViewer tree={model} renderer={env.renderer} background={canvas?.background} version={version} className="min-h-0 flex-1" /> : <Empty title="This page is empty" />}
    {present && <Player tree={model} renderer={env.renderer} version={version} onClose={close} title={file.name} />}</div>
}
