import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import * as Y from 'yjs'
import { message, rpc } from '@/lib/supabase'
import { loadFont } from '@/lib/fonts'
import { toBase64 } from '@/lib/utils'
import { Spinner } from '@/components/ui/button'
import { toast } from '@/stores/ui'
import { FileLibrary } from '../editor/library'
import { DocModel } from '../editor/model/doc'
import { rasterize, regionFor } from '../editor/render/exporter'
import { loadFiles } from './data'
import { TEMPLATES } from './templates'

type Template = (typeof TEMPLATES)[number]
const build = (t: Template) => { const lib = new FileLibrary('', false), m = new DocModel(lib); m.insert(t.make()); return { lib, m } }

function Preview({ t }: { t: Template }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let live = true
    const { lib, m } = build(t)
    const draw = () => { const r = regionFor(m, null), c = rasterize(m, lib, { image: () => undefined }, r, Math.min(600 / r.box.w, 400 / r.box.h)); c.className = 'absolute inset-3 h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] object-contain'; if (live) ref.current?.replaceChildren(c) }
    draw()
    const fams = new Set(m.toJSON().nodes.filter((n) => n.fontFamily && n.fontFamily !== 'Inter').map((n) => n.fontFamily!))
    void Promise.all([...fams].map((f) => loadFont(f))).then((r) => { if (r.some(Boolean) && live) { lib.fontsChanged(); draw() } })
    return () => { live = false; m.destroy() }
  }, [t])
  return <div ref={ref} className="absolute inset-0" />
}
export function TemplateGallery() {
  const go = useNavigate(), [busy, setBusy] = useState<string | null>(null)
  const use = async (t: Template) => {
    setBusy(t.id)
    try {
      const id = await rpc<string>('create_file', { p_name: t.name })
      const file = await rpc<{ pages: { id: string }[] }>('open_file', { p_file: id })
      const { m } = build(t)
      await rpc('save_document', { p_page: file.pages[0].id, p_canvas: m.toJSON(), p_state: toBase64(Y.encodeStateAsUpdate(m.ydoc)), p_assets: [], p_base: 0 })
      void loadFiles(); go(`/file/${id}`)
    } catch (e) { toast(message(e), 'error'); setBusy(null) }
  }
  return <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(240px,100%),1fr))] gap-5">
    {TEMPLATES.map((t) => <li key={t.id}><button type="button" disabled={!!busy} onClick={() => void use(t)} className="group w-full overflow-hidden rounded-lg border border-line bg-panel text-left transition-colors hover:border-placeholder">
      <span className="relative block aspect-[3/2] border-b border-line bg-canvas"><Preview t={t} />{busy === t.id && <span className="absolute inset-0 grid place-items-center bg-canvas/70"><Spinner /></span>}</span>
      <span className="block px-3 py-2.5"><span className="block truncate text-[13px] font-medium">{t.name}</span><span className="block truncate text-xs text-muted">{t.note}</span></span>
    </button></li>)}
  </ul>
}
