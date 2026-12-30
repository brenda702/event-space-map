import { Archive, ChevronRight, Clock, Download, File, Folder, FolderPlus, Grid2x2, LayoutTemplate, List, LogOut, Menu as MenuIcon, MoreHorizontal, PencilLine, Plus, Search, Settings, Star, Trash2, Users, X } from 'lucide-react'
import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Avatar, Logo } from '@/components/Global'
import { Button, Empty, IconButton, Input, Loading } from '@/components/ui/button'
import { ContextMenu, Menu, Select, type MenuEntry } from '@/components/ui/overlay'
import { install, usePwa } from '@/lib/pwa'
import { message, rpc } from '@/lib/supabase'
import { cn, timeAgo } from '@/lib/utils'
import { signOut, useAuth } from '@/stores/auth'
import { toast } from '@/stores/ui'
import { fileActions, loadFiles, projectActions, useFiles, workspaceActions, type FileRow, type Project } from './data'
import { AccountDialog, WorkspaceDialog } from './Settings'

const TemplateGallery = lazy(() => import('./TemplateGallery').then((m) => ({ default: m.TemplateGallery })))
type Sort = 'updated' | 'opened' | 'name' | 'created'
const pref = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d } catch { return d } }
const NAV = [
  ['', 'Recent', Clock], ['projects', 'All projects', Folder], ['drafts', 'Drafts', PencilLine], ['shared', 'Shared with me', Users],
  ['favourites', 'Favourites', Star], ['templates', 'Templates', LayoutTemplate], ['archive', 'Archive', Archive], ['trash', 'Trash', Trash2],
] as const
const EMPTY: Record<string, [string, string]> = {
  '': ['No files yet', 'Files you create or open show up here.'], drafts: ['No drafts', 'Drafts are private to you until you share them.'],
  shared: ['Nothing shared with you', 'Files other people invite you to appear here.'], favourites: ['No favourites', 'Star a file to keep it close.'],
  archive: ['Nothing archived', 'Archive files you want to keep but not see every day.'], trash: ['Trash is empty', 'Deleted files wait here until you remove them for good.'], project: ['No files in this project', 'Create one to get started.'],
}

export function Dashboard() {
  const go = useNavigate(), at = useLocation(), { status, error, files, projects, workspaces } = useFiles()
  const profile = useAuth((s) => s.profile), { event, installed, online } = usePwa()
  const [q, setQ] = useState(''), [view, setView] = useState(() => pref('gridwell-view', 'grid')), [sort, setSort] = useState<Sort>(() => pref('gridwell-sort', 'updated') as Sort), [owner, setOwner] = useState('any')
  const [nav, setNav] = useState(false), [account, setAccount] = useState(false), [settings, setSettings] = useState<string | null>(null), [creating, setCreating] = useState(false)
  const [, , section = '', id = ''] = at.pathname.split('/')
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => { void loadFiles(); const f = () => { if (document.visibilityState === 'visible') void loadFiles() }; document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f) }, [])
  useEffect(() => { setNav(false); setQ('') }, [at.pathname])
  useEffect(() => { document.title = 'Files · Gridwell'; const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); search.current?.focus() } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [])

  const project = section === 'project' ? projects.find((p) => p.id === id) : undefined
  const workspace = workspaces.find((w) => w.id === (section === 'workspace' ? id : project?.workspace_id))
  const create = async () => {
    setCreating(true)
    try { const f = await rpc<string>('create_file', { p_name: 'Untitled', p_project: project && !project.deleted_at ? project.id : null }); go(`/file/${f}`) } catch (e) { toast(message(e), 'error') } finally { setCreating(false) }
  }
  const wantsNew = useRef(new URLSearchParams(at.search).has('new'))
  useEffect(() => { if (wantsNew.current) { wantsNew.current = false; void create() } }) // app-icon shortcut

  const live = (f: FileRow) => !f.deleted_at && !f.archived_at
  const shown = useMemo(() => {
    const term = q.trim().toLowerCase(), me = useAuth.getState().session?.user.id
    const inSection = (f: FileRow) => {
      if (term && section !== 'trash' && section !== 'archive') return live(f) // search looks everywhere you can open
      switch (section) {
        case '': return live(f) && !f.is_template
        case 'drafts': return live(f) && f.is_drafts && f.owner_id === me
        case 'shared': return live(f) && f.via_share
        case 'favourites': return live(f) && f.is_favourite
        case 'templates': return live(f) && f.is_template
        case 'archive': return !!f.archived_at && !f.deleted_at
        case 'trash': return !!f.deleted_at
        case 'project': return live(f) && f.project_id === id
        case 'workspace': return live(f) && f.workspace_id === id && !f.is_drafts
        default: return false
      }
    }
    const by: Record<Sort, (a: FileRow, b: FileRow) => number> = { updated: (a, b) => b.updated_at.localeCompare(a.updated_at), opened: (a, b) => (b.opened_at ?? '').localeCompare(a.opened_at ?? ''), created: (a, b) => b.created_at.localeCompare(a.created_at), name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) }
    return files.filter((f) => inSection(f) && (!term || `${f.name} ${f.project_name} ${f.owner_name}`.toLowerCase().includes(term)) && (owner === 'any' || (owner === 'me') === (f.owner_id === me)))
      .sort(section === '' && !term && sort === 'updated' ? (a, b) => (b.opened_at ?? b.updated_at).localeCompare(a.opened_at ?? a.updated_at) : by[sort])
  }, [files, q, section, id, sort, owner])
  const shownProjects = projects.filter((p) => !p.is_drafts && (section === 'projects' ? !p.deleted_at && !p.archived_at : section === 'workspace' ? p.workspace_id === id && !p.deleted_at && !p.archived_at : section === 'archive' ? !!p.archived_at && !p.deleted_at : section === 'trash' ? !!p.deleted_at : false) && p.name.toLowerCase().includes(q.trim().toLowerCase()))
  const title = q.trim() && section !== 'trash' && section !== 'archive' ? 'Search results' : project?.name ?? (section === 'workspace' ? workspace?.name : NAV.find((n) => n[0] === section)?.[1]) ?? 'Files'
  const canAdd = (w: { role: string }) => w.role !== 'viewer'
  const empty = EMPTY[section] ?? EMPTY.project
  const newProject = async (w: string) => { const p = await projectActions.create(w); if (p) go(`/files/project/${p}`) }

  const sidebar = <nav aria-label="Files" className="flex h-full flex-col">
    <div className="flex h-14 shrink-0 items-center gap-2 px-4 font-medium"><Logo />Gridwell<IconButton label="Close menu" className="ml-auto md:hidden" onClick={() => setNav(false)}><X /></IconButton></div>
    <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-2 pb-4">
      <ul className="space-y-0.5">{NAV.map(([path, label, Icon]) => <li key={path}><NavLink to={`/files${path && '/' + path}`} on={section === path}><Icon />{label}</NavLink></li>)}</ul>
      <div className="mb-1 mt-6 flex items-center justify-between pl-2 text-xs text-muted">Workspaces<IconButton label="New workspace" size="iconSm" onClick={async () => { const w = await workspaceActions.create(); if (w) go(`/files/workspace/${w}`) }}><Plus /></IconButton></div>
      {workspaces.map((w) => <div key={w.id} className="mb-2">
        <div className="group flex items-center"><NavLink to={`/files/workspace/${w.id}`} on={section === 'workspace' && id === w.id}><Users /><span className="truncate">{w.name}</span></NavLink>
          <Menu align="end" trigger={<Button variant="ghost" size="iconSm" aria-label={`${w.name} options`} className="text-muted"><MoreHorizontal /></Button>} items={[{ label: 'New project', icon: <FolderPlus />, disabled: !canAdd(w), onSelect: () => void newProject(w.id) }, { label: 'Members and settings', icon: <Settings />, onSelect: () => setSettings(w.id) }]} /></div>
        <ul className="ml-4 border-l border-line pl-1.5">{projects.filter((p) => p.workspace_id === w.id && !p.is_drafts && !p.deleted_at && !p.archived_at).map((p) => <li key={p.id}><NavLink to={`/files/project/${p.id}`} on={section === 'project' && id === p.id}><span className="truncate">{p.name}</span></NavLink></li>)}</ul>
      </div>)}
    </div>
    <div className="shrink-0 space-y-1 border-t border-line p-2">
      {!installed && event && <Button variant="ghost" className="w-full justify-start px-2 text-[13px]" onClick={() => void install()}><Download />Install app</Button>}
      <Menu trigger={<button type="button" className="flex w-full items-center gap-2.5 rounded-md p-2 text-left text-[13px] hover:bg-hover"><Avatar name={profile?.full_name} src={profile?.avatar_url} /><span className="min-w-0 flex-1 truncate">{profile?.full_name || 'Account'}</span></button>}
        items={[{ label: 'Settings', icon: <Settings />, onSelect: () => setAccount(true) }, { label: 'Install app', icon: <Download />, hidden: installed, onSelect: () => void install() }, 'separator', { label: 'Log out', icon: <LogOut />, onSelect: () => void signOut() }]} />
    </div>
  </nav>

  return <div className="flex h-dvh overflow-hidden">
    <aside className="hidden w-60 shrink-0 border-r border-line bg-sidebar md:block">{sidebar}</aside>
    {nav && <div className="fixed inset-0 z-40 md:hidden"><div className="absolute inset-0 bg-black/45" onClick={() => setNav(false)} /><aside className="relative h-full w-72 max-w-[85vw] border-r border-line bg-sidebar">{sidebar}</aside></div>}
    <main className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-4 md:px-8">
        <IconButton label="Open menu" className="-ml-2 md:hidden" onClick={() => setNav(true)}><MenuIcon /></IconButton>
        <label className="relative min-w-0 max-w-md flex-1"><span className="sr-only">Search files</span><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted" /><Input ref={search} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files" className="pl-8" /></label>
        <div className="flex-1 max-sm:hidden" />
        <Button variant="primary" onClick={() => void create()} loading={creating}>{!creating && <Plus />}<span className="max-sm:sr-only">New file</span></Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-4 py-7 md:px-8">
        {!online && <p role="status" className="mb-5 rounded-md border border-line bg-panel px-3 py-2 text-[13px] text-muted">You are offline. Files you have opened on this device still work, and changes sync when you reconnect.</p>}
        {status === 'loading' ? <Loading label="Loading your files" /> : status === 'error' ? <Empty title="Your files did not load" action={<Button onClick={() => { useFiles.setState({ status: 'loading' }); void loadFiles() }}>Try again</Button>}>{error}</Empty> : <>
          <div className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-3">
            <div className="min-w-0 flex-1 basis-48">{project && workspace && <Link to={`/files/workspace/${workspace.id}`} className="flex w-fit items-center gap-0.5 text-xs text-muted hover:text-fg">{workspace.name}<ChevronRight className="size-3" /></Link>}
              <h1 className="truncate text-xl">{title}</h1></div>
            {section === 'workspace' && workspace && <><Button size="sm" onClick={() => setSettings(workspace.id)}><Users />Members</Button>{canAdd(workspace) && <Button size="sm" onClick={() => void newProject(workspace.id)}><FolderPlus />New project</Button>}</>}
            {project && !project.deleted_at && workspace && canAdd(workspace) && <Menu align="end" trigger={<Button size="sm" aria-label="Project options"><MoreHorizontal /></Button>} items={projectMenu(project, () => go(`/files/workspace/${project.workspace_id}`))} />}
            {section !== 'projects' && <div className="flex items-center gap-2">
              <span className="w-28"><Select compact label="Owner" value={owner} onChange={setOwner} options={[{ value: 'any', label: 'Any owner' }, { value: 'me', label: 'Owned by me' }, { value: 'others', label: 'Others' }]} /></span>
              <span className="w-32"><Select<Sort> compact label="Sort by" value={sort} onChange={(s) => { setSort(s); try { localStorage.setItem('gridwell-sort', s) } catch { /* private mode */ } }} options={[{ value: 'updated', label: 'Last changed' }, { value: 'opened', label: 'Last opened' }, { value: 'created', label: 'Date created' }, { value: 'name', label: 'Name' }]} /></span>
              <IconButton label={view === 'grid' ? 'Show as list' : 'Show as grid'} size="icon" onClick={() => { const v = view === 'grid' ? 'list' : 'grid'; setView(v); try { localStorage.setItem('gridwell-view', v) } catch { /* private mode */ } }}>{view === 'grid' ? <List /> : <Grid2x2 />}</IconButton></div>}
          </div>
          {shownProjects.length > 0 && <ul className="mb-8 grid grid-cols-[repeat(auto-fill,minmax(min(220px,100%),1fr))] gap-3">{shownProjects.map((p) => { const n = files.filter((f) => f.project_id === p.id && (section === 'trash' || !f.deleted_at)).length
            return <li key={p.id} className="flex items-center rounded-lg border border-line bg-panel pr-1.5 hover:border-placeholder">
              <button type="button" disabled={!!p.deleted_at} onClick={() => go(`/files/project/${p.id}`)} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-3 text-left"><Folder className="size-4 shrink-0 text-muted" /><span className="min-w-0"><span className="block truncate text-[13px] font-medium">{p.name}</span><span className="text-xs text-muted">{n} {n === 1 ? 'file' : 'files'}</span></span></button>
              <Menu align="end" trigger={<Button variant="ghost" size="iconSm" aria-label={`${p.name} options`}><MoreHorizontal /></Button>} items={projectMenu(p)} /></li> })}</ul>}
          {section === 'templates' && !q && <section className="mb-10"><h2 className="mb-3 text-[13px] text-muted">Start from</h2><Suspense fallback={<Loading label="Loading templates" />}><TemplateGallery /></Suspense></section>}
          {section === 'projects' && !shownProjects.length ? <Empty icon={<Folder />} title={q ? 'No matching projects' : 'No projects yet'}>{q ? 'Try a different name.' : 'Projects group files in a workspace. Use the menu beside a workspace to add one.'}</Empty>
            : section === 'templates' && !shown.length ? <p className="text-sm text-muted">To reuse one of your own files, open its menu and choose Add to templates.</p>
            : section === 'project' && !project && files.length + projects.length > 0 ? <Empty title="Project not found">It may have been deleted, or you may no longer have access.</Empty>
            : section !== 'projects' && !shown.length && !(section === 'archive' || section === 'trash' ? shownProjects.length : 0) ? (q ? <Empty icon={<Search />} title="No matching files">Nothing matches “{q}”.</Empty> : <Empty icon={<File />} title={empty[0]} action={section !== 'trash' && section !== 'archive' && section !== 'shared' && section !== 'favourites' ? <Button variant="primary" onClick={() => void create()} loading={creating}>New file</Button> : undefined}>{empty[1]}</Empty>)
            : section !== 'projects' && (view === 'grid' ? <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(230px,100%),1fr))] gap-5">{shown.map((f) => <Card key={f.id} f={f} projects={projects} />)}</ul>
              : <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-[13px]"><thead className="text-xs text-muted"><tr className="border-b border-line"><th className="py-2 pr-3 font-normal">Name</th><th className="px-3 font-normal">Project</th><th className="px-3 font-normal">Owner</th><th className="px-3 font-normal">Changed</th><th className="w-16"><span className="sr-only">Options</span></th></tr></thead><tbody>{shown.map((f) => <Row key={f.id} f={f} projects={projects} />)}</tbody></table></div>)}
        </>}
      </div>
    </main>
    <AccountDialog open={account} onClose={() => setAccount(false)} />
    <WorkspaceDialog workspace={workspaces.find((w) => w.id === settings) ?? null} onClose={() => setSettings(null)} onGone={() => { setSettings(null); go('/files') }} />
  </div>
}
const NavLink = ({ to, on, children }: { to: string; on: boolean; children: ReactNode }) => <Link to={to} aria-current={on ? 'page' : undefined} className={cn('flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 text-[13px] text-muted transition-colors hover:bg-hover hover:text-fg [&_svg]:size-4 [&_svg]:shrink-0', on && 'bg-selected text-fg hover:bg-selected')}>{children}</Link>

const projectMenu = (p: Project, onGone?: () => void): MenuEntry[] => p.deleted_at
  ? [{ label: 'Restore', onSelect: () => void projectActions.restore(p) }, { label: 'Delete forever', danger: true, onSelect: () => void projectActions.destroy(p) }]
  : [{ label: 'Rename', onSelect: () => void projectActions.rename(p) }, { label: p.archived_at ? 'Restore from archive' : 'Archive', onSelect: () => void projectActions.archive(p) }, 'separator', { label: 'Move to trash', danger: true, onSelect: async () => { if (await projectActions.trash(p)) onGone?.() } }]

function fileMenu(f: FileRow, projects: Project[], go: (p: string) => void): MenuEntry[] {
  if (f.deleted_at) return [{ label: 'Restore', disabled: f.role !== 'owner', onSelect: () => void fileActions.restore(f) }, { label: 'Delete forever', danger: true, disabled: f.role !== 'owner', onSelect: () => void fileActions.destroy(f) }]
  const own = f.role === 'owner', { workspaces } = useFiles.getState(), me = useAuth.getState().session?.user.id
  const targets = projects.filter((p) => p.id !== f.project_id && !p.deleted_at && !p.archived_at && (!p.is_drafts || p.owner_id === me) && ['owner', 'admin', 'editor'].includes(workspaces.find((w) => w.id === p.workspace_id)?.role ?? ''))
  return [
    { label: 'Open', onSelect: () => go(`/file/${f.id}`) }, { label: f.is_favourite ? 'Remove from favourites' : 'Add to favourites', onSelect: () => void fileActions.favourite(f) }, 'separator',
    { label: 'Rename', disabled: f.role === 'viewer', onSelect: () => void fileActions.rename(f) }, { label: f.is_template ? 'Use template' : 'Duplicate', onSelect: () => void fileActions.duplicate(f) },
    { label: 'Move to', disabled: !own || !targets.length, items: targets.map((p) => ({ label: p.is_drafts ? 'Drafts' : `${p.name} (${workspaces.find((w) => w.id === p.workspace_id)?.name})`, onSelect: () => void fileActions.move(f, p.id) })) },
    { label: f.is_template ? 'Remove from templates' : 'Add to templates', disabled: !own, onSelect: () => void fileActions.template(f) },
    { label: f.archived_at ? 'Restore from archive' : 'Archive', disabled: !own, onSelect: () => void fileActions.archive(f) }, 'separator',
    f.via_share && !own ? { label: 'Leave file', danger: true, onSelect: () => void fileActions.leave(f) } : { label: 'Move to trash', danger: true, disabled: !own, onSelect: () => void fileActions.trash(f) },
  ]
}
const Card = memo(function Card({ f, projects }: { f: FileRow; projects: Project[] }) {
  const go = useNavigate(), thumb = useFiles((s) => (f.thumbnail_url ? s.thumbs[f.thumbnail_url] : undefined)), items = () => fileMenu(f, projects, go), [broken, setBroken] = useState<string>()
  return <ContextMenu items={items}><li className="group relative overflow-hidden rounded-lg border border-line bg-panel transition-colors hover:border-placeholder">
    <button type="button" disabled={!!f.deleted_at} aria-label={`Open ${f.name}`} onClick={() => go(`/file/${f.id}`)} className="relative grid aspect-[3/2] w-full place-items-center overflow-hidden rounded-t-lg border-b border-line bg-canvas outline-offset-[-2px]">
      {thumb && thumb !== broken ? <img src={thumb} onError={() => setBroken(thumb)} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-contain p-2" /> : <File className="size-6 stroke-[1.25] text-muted" />}</button>
    <div className="flex items-center gap-1 py-2 pl-3 pr-1.5"><div className="min-w-0 flex-1"><p className="truncate text-[13px] font-medium" title={f.name}>{f.name}</p><p className="truncate text-xs text-muted">{f.deleted_at ? `Deleted ${timeAgo(f.deleted_at)}` : `Changed ${timeAgo(f.updated_at)}`}{f.via_share && f.owner_name ? `, by ${f.owner_name}` : ''}</p></div>
      {!f.deleted_at && <IconButton label={f.is_favourite ? 'Remove from favourites' : 'Add to favourites'} size="iconSm" onClick={() => void fileActions.favourite(f)} className={cn(!f.is_favourite && 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100')}><Star className={cn(f.is_favourite && 'fill-current')} /></IconButton>}
      <Menu align="end" trigger={<Button variant="ghost" size="iconSm" aria-label={`${f.name} options`}><MoreHorizontal /></Button>} items={items()} /></div>
  </li></ContextMenu>
})
const Row = memo(function Row({ f, projects }: { f: FileRow; projects: Project[] }) {
  const go = useNavigate(), items = () => fileMenu(f, projects, go)
  return <ContextMenu items={items}><tr className="border-b border-line hover:bg-hover">
    <td className="py-1 pr-3"><button type="button" disabled={!!f.deleted_at} onClick={() => go(`/file/${f.id}`)} className="flex h-8 w-full items-center gap-2.5 rounded-sm px-1 text-left"><File className="size-4 shrink-0 text-muted" /><span className="max-w-72 truncate">{f.name}</span>{f.is_favourite && <Star aria-label="Favourite" className="size-3 fill-current text-muted" />}</button></td>
    <td className="max-w-40 truncate px-3 text-muted">{f.via_share ? 'Shared file' : f.project_name}</td><td className="max-w-40 truncate px-3 text-muted">{f.owner_name}</td><td className="whitespace-nowrap px-3 text-muted">{timeAgo(f.updated_at)}</td>
    <td className="text-right"><Menu align="end" trigger={<Button variant="ghost" size="iconSm" aria-label={`${f.name} options`}><MoreHorizontal /></Button>} items={items()} /></td></tr></ContextMenu>
})
