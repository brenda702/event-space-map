import { create } from 'zustand'
import { kv } from '@/lib/idb'
import { isNetworkError, message, must, rpc, supabase } from '@/lib/supabase'
import { useAuth } from '@/stores/auth'
import { confirmDialog, promptDialog, toast } from '@/stores/ui'

export interface FileRow {
  id: string; name: string; project_id: string; project_name: string; is_drafts: boolean; workspace_id: string; workspace_name: string
  owner_id: string; owner_name: string | null; role: 'owner' | 'editor' | 'viewer'; thumbnail_url: string | null; access: string; is_template: boolean
  is_favourite: boolean; via_share: boolean; archived_at: string | null; deleted_at: string | null; created_at: string; updated_at: string; opened_at: string | null
}
export interface Project { id: string; workspace_id: string; owner_id: string; name: string; description: string; is_drafts: boolean; archived_at: string | null; deleted_at: string | null; updated_at: string }
export interface Workspace { id: string; name: string; owner_id: string; is_personal: boolean; role: string }
interface State { status: 'loading' | 'ready' | 'error'; error: string; files: FileRow[]; projects: Project[]; workspaces: Workspace[]; thumbs: Record<string, string> }
export const useFiles = create<State>(() => ({ status: 'loading', error: '', files: [], projects: [], workspaces: [], thumbs: {} }))
const me = () => useAuth.getState().session!.user.id

export async function loadFiles() {
  const uid = me()
  try {
    const [files, projects, spaces, roles] = await Promise.all([
      rpc<FileRow[]>('my_files'),
      must(supabase.from('projects').select('id, workspace_id, owner_id, name, description, is_drafts, archived_at, deleted_at, updated_at').order('name')),
      must(supabase.from('workspaces').select('id, name, owner_id, is_personal').order('created_at')),
      must(supabase.from('workspace_members').select('workspace_id, role').eq('user_id', uid)),
    ])
    const role = new Map((roles as { workspace_id: string; role: string }[]).map((r) => [r.workspace_id, r.role]))
    const data = { files, projects: projects as Project[], workspaces: (spaces as Omit<Workspace, 'role'>[]).map((w) => ({ ...w, role: role.get(w.id) ?? 'viewer' })) }
    useFiles.setState({ status: 'ready', error: '', ...data })
    void kv.set(`dashboard:${uid}`, data)
    void loadThumbs(files)
  } catch (e) {
    const cached = isNetworkError(e) ? await kv.get<Pick<State, 'files' | 'projects' | 'workspaces'>>(`dashboard:${uid}`) : undefined
    if (cached) useFiles.setState({ status: 'ready', ...cached })
    else if (useFiles.getState().status !== 'ready') useFiles.setState({ status: 'error', error: message(e) })
    else toast(message(e), 'error')
  }
}
async function loadThumbs(files: FileRow[]) {
  const paths = files.map((f) => f.thumbnail_url).filter((p): p is string => !!p)
  if (!paths.length) return
  const { data } = await supabase.storage.from('thumbnails').createSignedUrls(paths, 3600)
  if (data) useFiles.setState({ thumbs: Object.fromEntries(data.flatMap((d) => (d.path && d.signedUrl ? [[d.path, d.signedUrl]] : []))) })
}
addEventListener('gridwell-files', () => void loadFiles())

/** Runs a change, reloads the lists, and reports failures in one place. */
export async function act(fn: () => PromiseLike<unknown>, done?: string) {
  try { await fn(); if (done) toast(done); await loadFiles(); return true } catch (e) { toast(message(e), 'error'); return false }
}
const patchFile = (id: string, patch: Partial<FileRow>) => useFiles.setState((s) => ({ files: s.files.map((f) => (f.id === id ? { ...f, ...patch } : f)) }))
const updateFile = (id: string, v: Record<string, unknown>) => must(supabase.from('design_files').update(v).eq('id', id).select('id').single())
const now = () => new Date().toISOString()

export const fileActions = {
  async favourite(f: FileRow) {
    patchFile(f.id, { is_favourite: !f.is_favourite })
    await act(() => f.is_favourite ? must(supabase.from('favourites').delete().eq('file_id', f.id).eq('user_id', me()).select('id')) : must(supabase.from('favourites').insert({ user_id: me(), file_id: f.id }).select('id')))
  },
  async rename(f: FileRow) { const name = await promptDialog({ title: 'Rename file', label: 'Name', value: f.name, confirm: 'Rename' }); if (name && name !== f.name) { patchFile(f.id, { name }); await act(() => updateFile(f.id, { name })) } },
  async duplicate(f: FileRow) {
    await act(async () => {
      const id = await rpc<string>('duplicate_file', { p_file: f.id })
      if (f.thumbnail_url) { // copies keep their preview; losing it is harmless
        const { data } = await supabase.storage.from('thumbnails').download(f.thumbnail_url)
        if (data) { const path = `${id}.webp`; const up = await supabase.storage.from('thumbnails').upload(path, data, { upsert: true, contentType: data.type || 'image/webp' }); if (!up.error) await updateFile(id, { thumbnail_url: path }) }
      }
    }, 'File duplicated')
  },
  move: (f: FileRow, project: string) => act(() => updateFile(f.id, { project_id: project }), 'File moved'),
  archive: (f: FileRow) => act(() => updateFile(f.id, { archived_at: f.archived_at ? null : now() }), f.archived_at ? 'File restored from the archive' : 'File archived'),
  template: (f: FileRow) => act(() => updateFile(f.id, { is_template: !f.is_template }), f.is_template ? 'Removed from templates' : 'Added to templates'),
  async trash(f: FileRow) { if (await act(() => updateFile(f.id, { deleted_at: now() }))) toast('Moved to trash', 'success', { label: 'Undo', run: () => void fileActions.restore(f) }) },
  restore: (f: FileRow) => act(() => updateFile(f.id, { deleted_at: null }), 'File restored'),
  async destroy(f: FileRow) {
    if (await confirmDialog({ title: `Delete “${f.name}” forever?`, body: 'Its pages, comments and version history go too. This cannot be undone.', confirm: 'Delete forever', danger: true }))
      await act(async () => { if (f.thumbnail_url === `${f.id}.webp`) await supabase.storage.from('thumbnails').remove([f.thumbnail_url]); await must(supabase.from('design_files').delete().eq('id', f.id).select('id')) }, 'File deleted')
  },
  async leave(f: FileRow) { if (await confirmDialog({ title: `Leave “${f.name}”?`, body: 'You will lose access until someone shares it with you again.', confirm: 'Leave' })) await act(() => must(supabase.from('file_permissions').delete().eq('file_id', f.id).eq('user_id', me()).select('id'))) },
}
const updateProject = (id: string, v: Record<string, unknown>) => must(supabase.from('projects').update(v).eq('id', id).select('id').single())
export const projectActions = {
  async create(workspace: string) {
    const name = await promptDialog({ title: 'New project', label: 'Project name', value: '', confirm: 'Create' })
    if (!name) return null
    let id: string | null = null
    await act(async () => { id = (await must(supabase.from('projects').insert({ workspace_id: workspace, owner_id: me(), name }).select('id').single())).id })
    return id
  },
  async rename(p: Project) { const name = await promptDialog({ title: 'Rename project', label: 'Name', value: p.name, confirm: 'Rename' }); if (name) await act(() => updateProject(p.id, { name })) },
  archive: (p: Project) => act(() => updateProject(p.id, { archived_at: p.archived_at ? null : now() }), p.archived_at ? 'Project restored from the archive' : 'Project archived'),
  async trash(p: Project) { if (await confirmDialog({ title: `Move “${p.name}” to trash?`, body: 'Its files go with it. You can restore everything from Trash.', confirm: 'Move to trash' })) return act(() => updateProject(p.id, { deleted_at: now() }), 'Project moved to trash') ; return false },
  restore: (p: Project) => act(() => updateProject(p.id, { deleted_at: null }), 'Project restored'),
  async destroy(p: Project) { if (await confirmDialog({ title: `Delete “${p.name}” forever?`, body: 'Every file in the project is deleted too. This cannot be undone.', confirm: 'Delete forever', danger: true })) await act(() => must(supabase.from('projects').delete().eq('id', p.id).select('id')), 'Project deleted') },
}
export const workspaceActions = {
  async create() {
    const name = await promptDialog({ title: 'New workspace', label: 'Workspace name', value: '', confirm: 'Create' })
    if (!name) return null
    let id: string | null = null
    await act(async () => { id = (await must(supabase.from('workspaces').insert({ name, owner_id: me() }).select('id').single())).id })
    return id
  },
}
