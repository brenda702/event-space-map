// File and page details that live in tables rather than in the document.
import { message, must, supabase } from '@/lib/supabase'
import { confirmDialog, promptDialog, toast } from '@/stores/ui'
import { session } from '../collab/session'
import { ed, set, type PageInfo } from '../store'

const patchFile = (p: Record<string, unknown>) => set((s) => ({ file: s.file && { ...s.file, ...p } }))
export async function renameFile(name: string) {
  const old = ed().file!.name
  patchFile({ name })
  try { await must(supabase.from('design_files').update({ name }).eq('id', session.fileId).select('id').single()); session.notify('file') } catch (e) { patchFile({ name: old }); toast(message(e), 'error') }
}
const setPages = (pages: PageInfo[]) => patchFile({ pages: [...pages].sort((a, b) => a.sort_order - b.sort_order) })
export async function addPage() {
  const pages = ed().file!.pages
  try {
    const p = await must(supabase.from('design_pages').insert({ file_id: session.fileId, name: `Page ${pages.length + 1}`, sort_order: (pages.at(-1)?.sort_order ?? 0) + 1 }).select('id, name, sort_order').single())
    setPages([...pages, p as PageInfo]); session.notify('pages'); await session.openPage(p.id)
  } catch (e) { toast(message(e), 'error') }
}
export async function renamePage(p: PageInfo, name: string) {
  setPages(ed().file!.pages.map((x) => (x.id === p.id ? { ...x, name } : x)))
  try { await must(supabase.from('design_pages').update({ name }).eq('id', p.id).select('id').single()); session.notify('pages') } catch (e) { toast(message(e), 'error'); await session.reloadFile().catch(() => {}) }
}
export const promptRenamePage = async (p: PageInfo) => { const n = await promptDialog({ title: 'Rename page', label: 'Name', value: p.name, confirm: 'Rename' }); if (n) await renamePage(p, n) }
export async function movePage(p: PageInfo, by: -1 | 1) {
  const pages = [...ed().file!.pages], i = pages.findIndex((x) => x.id === p.id), j = i + by
  if (!pages[j]) return
  const a = pages[j].sort_order, b = pages[j + by]?.sort_order ?? a + by * 2, sort_order = (a + b) / 2
  setPages(pages.map((x) => (x.id === p.id ? { ...x, sort_order } : x)))
  try { await must(supabase.from('design_pages').update({ sort_order }).eq('id', p.id).select('id').single()); session.notify('pages') } catch (e) { toast(message(e), 'error') }
}
export async function deletePage(p: PageInfo) {
  const pages = ed().file!.pages
  if (pages.length < 2 || !(await confirmDialog({ title: `Delete “${p.name}”?`, body: 'Its layers and comments are removed for everyone. A saved version can bring the layers back.', confirm: 'Delete page', danger: true }))) return
  const rest = pages.filter((x) => x.id !== p.id)
  try {
    if (ed().pageId === p.id) await session.openPage(rest[0].id)
    await must(supabase.from('design_pages').delete().eq('id', p.id).select('id').single()); setPages(rest); session.notify('pages')
  } catch (e) { toast(message(e), 'error') }
}
