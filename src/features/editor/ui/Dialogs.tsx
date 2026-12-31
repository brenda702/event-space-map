import { Copy, Link as LinkIcon, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as Y from 'yjs'
import { Avatar } from '@/components/Global'
import { Button, Empty, IconButton, Input, Loading, Spinner } from '@/components/ui/button'
import { Dialog, Select, Switch } from '@/components/ui/overlay'
import { message, must, rpc, supabase } from '@/lib/supabase'
import { clamp, cn, download, fromBase64, kbd, safeName, timeAgo, toBase64 } from '@/lib/utils'
import { useAuth } from '@/stores/auth'
import { confirmDialog, toast } from '@/stores/ui'
import * as A from '../actions'
import { session } from '../collab/session'
import { DocModel, REMOTE } from '../model/doc'
import type { CanvasData, DesignStyle, Effect, Fill, StyleKind } from '../model/types'
import { exportRegion, regionFor, type ExportFormat } from '../render/exporter'
import { Renderer } from '../render/renderer'
import { SHORTCUTS } from '../shortcuts'
import { canEdit, ed, set, useEditor } from '../store'
import { ColorField, FillEditor, Num, Swatch, TextInput } from './controls'
import { FONTS, weightsFor } from '@/lib/fonts'
import { StaticViewer } from './StaticViewer'
import { zip } from './zip'

const close = () => set({ dialog: null })
export function EditorDialogs() {
  const dialog = useEditor((s) => s.dialog), crop = useEditor((s) => s.crop)
  return <>{dialog === 'share' && <ShareDialog />}{dialog === 'export' && <ExportDialog />}{dialog === 'versions' && <VersionsDialog />}{dialog === 'styles' && <StylesDialog />}{dialog === 'shortcuts' && <ShortcutsDialog />}{crop && <CropDialog id={crop} />}</>
}

// ---------------------------------------------------------------- sharing
interface ShareLink { id: string; role: string; created_at: string; expires_at: string | null }
const ROLES = [{ value: 'editor', label: 'Can edit' }, { value: 'viewer', label: 'Can view' }]
function ShareDialog() {
  const file = useEditor((s) => s.file)!, people = useEditor((s) => s.people), me = useAuth((s) => s.session?.user.id), owner = file.role === 'owner'
  const [links, setLinks] = useState<ShareLink[]>([]), [invites, setInvites] = useState<{ id: string; email: string; role: string }[]>([]), [email, setEmail] = useState(''), [role, setRole] = useState('viewer'), [linkRole, setLinkRole] = useState('viewer'), [expiry, setExpiry] = useState('never'), [fresh, setFresh] = useState(''), [busy, setBusy] = useState('')
  const refresh = useCallback(async () => {
    await session.loadPeople()
    if (!owner) return
    setLinks((await must(supabase.from('share_links').select('id, role, created_at, expires_at').eq('file_id', file.id).is('revoked_at', null).order('created_at', { ascending: false }))) as ShareLink[])
    setInvites((await must(supabase.from('invitations').select('id, email, role').eq('file_id', file.id))) as typeof invites)
  }, [file.id, owner])
  useEffect(() => { refresh().catch((e) => toast(message(e), 'error')) }, [refresh])
  const run = async (key: string, fn: () => PromiseLike<unknown>, done?: string) => { setBusy(key); try { await fn(); await refresh(); session.notify('people'); if (done) toast(done) } catch (e) { toast(message(e), 'error') } finally { setBusy('') } }
  const copy = async (url: string) => { try { await navigator.clipboard.writeText(url); toast('Link copied') } catch { toast('Select the link and copy it.', 'info') } }
  return <Dialog open onClose={close} title={`Share “${file.name}”`} className="max-w-lg"><div className="space-y-6">
    {owner ? <form className="space-y-1.5" onSubmit={(e) => { e.preventDefault(); void run('invite', () => rpc('invite_to_file', { p_file: file.id, p_email: email, p_role: role }), `${email.trim()} now has access`).then(() => setEmail('')) }}>
      <span className="flex flex-wrap gap-2"><Input type="email" required aria-label="Email address" placeholder="name@example.com" className="min-w-40 flex-1" value={email} onChange={(e) => setEmail(e.target.value)} /><span className="w-28"><Select label="Access" value={role} onChange={setRole} options={ROLES} /></span><Button type="submit" variant="primary" loading={busy === 'invite'}>Invite</Button></span>
      <p className="text-xs text-muted">No email is sent, so also send them this file's address: <button type="button" className="rounded-sm text-fg underline underline-offset-2" onClick={() => void copy(`${location.origin}/file/${file.id}`)}>copy it</button>.</p></form> : <p className="text-sm text-muted">Only the owner can change who has access.</p>}
    <section><h3 className="mb-2 text-[13px]">People with access</h3><ul className="space-y-1">{people.filter((p) => p.role).map((p) => <li key={p.user_id} className="flex min-h-10 items-center gap-3"><Avatar name={p.full_name} src={p.avatar_url} /><span className="min-w-0 flex-1"><span className="block truncate text-[13px]">{p.full_name}{p.user_id === me && ' (you)'}</span><span className="block truncate text-xs text-muted">{p.email ?? (p.source === 'workspace' ? `From ${file.workspace_name}` : '')}</span></span>
      {owner && p.source === 'file' ? <><span className="w-28"><Select compact label={`Access for ${p.full_name}`} value={p.role!} options={ROLES} onChange={(r) => void run('role', () => must(supabase.from('file_permissions').update({ role: r }).eq('file_id', file.id).eq('user_id', p.user_id).select('id')))} /></span><IconButton size="iconSm" label={`Remove ${p.full_name}`} onClick={() => void run('remove', () => must(supabase.from('file_permissions').delete().eq('file_id', file.id).eq('user_id', p.user_id).select('id')), `${p.full_name} no longer has access`)}><Trash2 /></IconButton></> : <span className="text-xs text-muted">{p.source === 'owner' ? 'Owner' : p.role === 'owner' ? 'Can manage' : p.role === 'editor' ? 'Can edit' : 'Can view'}</span>}</li>)}
      {invites.map((i) => <li key={i.id} className="flex min-h-10 items-center gap-3"><Avatar name={i.email} /><span className="min-w-0 flex-1"><span className="block truncate text-[13px]">{i.email}</span><span className="text-xs text-muted">Gets access when they sign up with this address</span></span><IconButton size="iconSm" label={`Cancel invitation for ${i.email}`} onClick={() => void run('cancel', () => must(supabase.from('invitations').delete().eq('id', i.id).select('id')))}><Trash2 /></IconButton></li>)}</ul></section>
    {owner && <section className="space-y-2"><h3 className="text-[13px]">Share links</h3>
      <div className="flex flex-wrap items-center gap-2"><span className="w-40"><Select label="Link access" value={linkRole} onChange={(v) => { setLinkRole(v); setFresh('') }} options={[{ value: 'viewer', label: 'Anyone can view' }, { value: 'editor', label: 'Signed-in, edit' }]} /></span><span className="w-32"><Select label="Link expiry" value={expiry} onChange={setExpiry} options={[{ value: 'never', label: 'No expiry' }, { value: '1', label: '1 day' }, { value: '7', label: '7 days' }, { value: '30', label: '30 days' }]} /></span>
        <Button loading={busy === 'link'} onClick={() => void run('link', async () => { const t = await rpc<string>('create_share_link', { p_file: file.id, p_role: linkRole, p_expires_at: expiry === 'never' ? null : new Date(Date.now() + Number(expiry) * 864e5).toISOString() }); const url = `${location.origin}/s/${t}`; setFresh(url); void copy(url) })}><LinkIcon />Create link</Button></div>
      {fresh && <div className="flex gap-2"><Input readOnly aria-label="New link" value={fresh} onFocus={(e) => e.target.select()} /><Button onClick={() => void copy(fresh)} aria-label="Copy link"><Copy /></Button></div>}
      {fresh && <p className="text-xs text-muted">Copy it now. For safety, the full link is not shown again.</p>}
      <ul>{links.map((l) => <li key={l.id} className="flex min-h-9 items-center gap-3 text-[13px]"><LinkIcon className="size-4 text-muted" /><span className="min-w-0 flex-1 truncate">{l.role === 'editor' ? 'Edit link' : 'View link'}, made {timeAgo(l.created_at)}{l.expires_at && <span className="text-muted">, {new Date(l.expires_at) < new Date() ? 'expired' : `expires ${timeAgo(l.expires_at)}`}</span>}</span><Button size="sm" variant="ghost" className="text-error" onClick={() => void run('revoke', () => must(supabase.from('share_links').update({ revoked_at: new Date().toISOString() }).eq('id', l.id).select('id')), 'Link turned off')}>Turn off</Button></li>)}</ul></section>}
    {owner && <section className="space-y-1.5"><Switch label="Anyone can view this file, no account needed" checked={file.is_public} onChange={(on) => void run('public', async () => { await must(supabase.from('design_files').update({ is_public: on }).eq('id', file.id).select('id')); await session.reloadFile() }, on ? 'This file is now public' : 'This file is no longer public')} />
      {file.is_public && <p className="text-xs text-muted">Visitors can look but not change anything. <button type="button" className="rounded-sm text-fg underline underline-offset-2" onClick={() => void copy(`${location.origin}/file/${file.id}`)}>Copy the public address</button></p>}</section>}
    {owner && !file.is_drafts && <Switch label={`Everyone in ${file.workspace_name} can open this file`} checked={file.access === 'workspace'} onChange={(on) => void run('access', async () => { await must(supabase.from('design_files').update({ access: on ? 'workspace' : 'restricted' }).eq('id', file.id).select('id')); await session.reloadFile() })} />}
  </div></Dialog>
}

// ---------------------------------------------------------------- export
const FORMATS = [{ value: 'png', label: 'PNG' }, { value: 'jpg', label: 'JPG' }, { value: 'svg', label: 'SVG' }, { value: 'pdf', label: 'PDF' }] as const, SCALES = ['0.5', '1', '2', '3', '4']
function ExportDialog() {
  const sel = useEditor((s) => s.selection), names = sel.map((id) => session.model.get(id)).filter((n) => !!n)
  const [rows, setRows] = useState<{ format: ExportFormat; scale: string }[]>([{ format: 'png', scale: '1' }]), [clear, setClear] = useState(true), [what, setWhat] = useState(names.length ? 'selection' : 'page'), [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      const m = session.model, ids: (string | null)[] = what === 'selection' ? names.map((n) => n.id) : [null], out: { name: string; blob: Blob }[] = [], used = new Set<string>()
      await session.assets.ready(session.usedAssets()); await document.fonts.ready
      for (const id of ids) for (const r of rows) {
        const base = safeName(id ? m.get(id)!.name : `${ed().file!.name} ${ed().file!.pages.find((p) => p.id === ed().pageId)?.name ?? ''}`), suffix = r.scale === '1' ? '' : `-${r.scale}x`
        let name = `${base}${suffix}.${r.format}`; for (let i = 2; used.has(name); i++) name = `${base} ${i}${suffix}.${r.format}`
        used.add(name)
        const blob = await exportRegion(m, session.lib, { image: session.assets.image }, regionFor(m, id, m.background ?? '#ffffff'), r.format, Number(r.scale), clear, session.assets.dataUrl)
        out.push({ name, blob })
      }
      if (out.length === 1) download(out[0].blob, out[0].name); else download(await zip(out), `${safeName(ed().file!.name)}.zip`)
      toast(`Exported ${out.length} ${out.length === 1 ? 'file' : 'files'}`); close()
    } catch (e) { toast(message(e), 'error') } finally { setBusy(false) }
  }
  if (!session.model.size) return <Dialog open onClose={close} title="Export"><p className="text-sm text-muted">This page has nothing to export yet.</p></Dialog>
  return <Dialog open onClose={close} title="Export"><div className="space-y-4">
    <Select label="What to export" value={what} onChange={setWhat} options={[...(names.length ? [{ value: 'selection', label: names.length === 1 ? names[0].name : `${names.length} selected layers, one file each` }] : []), { value: 'page', label: 'The whole page' }]} />
    <ul className="space-y-2">{rows.map((r, i) => <li key={i} className="flex gap-2"><Select label="Format" value={r.format} onChange={(format) => setRows(rows.map((x, k) => (k === i ? { ...x, format } : x)))} options={[...FORMATS]} /><Select label="Scale" value={r.scale} onChange={(scale) => setRows(rows.map((x, k) => (k === i ? { ...x, scale } : x)))} options={SCALES.map((s) => ({ value: s, label: `${s}x` }))} /><IconButton label="Remove this size" className="size-9" disabled={rows.length < 2} onClick={() => setRows(rows.filter((_, k) => k !== i))}><Trash2 /></IconButton></li>)}</ul>
    <Button size="sm" variant="ghost" disabled={rows.length >= 8} onClick={() => setRows([...rows, { format: rows.at(-1)!.format, scale: SCALES[Math.min(4, SCALES.indexOf(rows.at(-1)!.scale) + 1)] }])}><Plus />Add another size or format</Button>
    {rows.some((r) => r.format === 'png' || r.format === 'svg') && what === 'page' && <Switch label="Transparent background (PNG and SVG)" checked={clear} onChange={setClear} />}
    {rows.some((r) => r.format === 'pdf') && <p className="text-xs text-muted">PDF pages are saved as high-resolution images.</p>}
    <div className="flex justify-end gap-2"><Button onClick={close}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => void run()}>Export</Button></div></div></Dialog>
}

// ---------------------------------------------------------------- versions
interface Version { id: string; version_name: string | null; is_automatic: boolean; created_at: string; created_by: string | null }
interface Snapshot { pages: { id: string; name: string; sort_order: number; canvas: CanvasData }[] }
function VersionsDialog() {
  const people = useEditor((s) => s.people), lib = useEditor((s) => s.lib), edit = canEdit()
  const [list, setList] = useState<Version[] | null>(null), [pick, setPick] = useState<string | null>(null), [snap, setSnap] = useState<Snapshot | null>(null), [page, setPage] = useState(0), [name, setName] = useState(''), [busy, setBusy] = useState(''), [loaded, setLoaded] = useState(0)
  const refresh = useCallback(async () => { const v = (await must(supabase.from('file_versions').select('id, version_name, is_automatic, created_at, created_by').eq('file_id', session.fileId).order('created_at', { ascending: false }).limit(200))) as Version[]; setList(v); setPick((p) => p ?? v[0]?.id ?? null) }, [])
  useEffect(() => { refresh().catch((e) => { toast(message(e), 'error'); setList([]) }) }, [refresh])
  useEffect(() => { if (!pick) return; let on = true; setSnap(null); setPage(0); must(supabase.from('file_versions').select('snapshot_data').eq('id', pick).single()).then((r) => on && setSnap(r.snapshot_data as Snapshot)).catch((e) => toast(message(e), 'error')); return () => { on = false } }, [pick])
  const view = useMemo(() => { const c = snap?.pages[page]?.canvas; if (!c) return null; const m = new DocModel(session.lib); m.insert(c.nodes); return { m, bg: c.background, r: new Renderer(session.lib, { image: session.assets.image }) } }, [snap, page])
  useEffect(() => { if (!view) return; void session.assets.ready(session.usedAssets(view.m)).then(() => setLoaded((n) => n + 1)); return () => view.m.destroy() }, [view])
  const save = async (n: string | null) => { await session.flush(); await rpc('create_version', { p_file: session.fileId, p_name: n }) }
  const restore = async () => {
    const v = list!.find((x) => x.id === pick)!
    if (!(await confirmDialog({ title: 'Restore this version?', body: 'The file goes back to how it was for everyone. The current state is saved first, so you can return to it.', confirm: 'Restore' }))) return
    setBusy('restore')
    try {
      await save('Before restoring'); const pages = ed().file!.pages; let added = false
      for (const p of snap!.pages) {
        if (p.id === ed().pageId) { session.model.replaceAll(p.canvas); continue }
        let id = p.id
        if (!pages.some((x) => x.id === id)) { id = (await must(supabase.from('design_pages').insert({ file_id: session.fileId, name: p.name, sort_order: p.sort_order }).select('id').single())).id; added = true }
        // Restoring is written as new edits on top of the page's history, so open tabs merge it.
        for (let i = 0; i < 5; i++) {
          const d = await rpc<{ revision: number; state: string | null }>('load_document', { p_page: id }), m = new DocModel(session.lib)
          if (d.state) Y.applyUpdate(m.ydoc, fromBase64(d.state), REMOTE)
          m.replaceAll(p.canvas)
          const r = await rpc<{ ok: boolean }>('save_document', { p_page: id, p_canvas: m.toJSON(), p_state: toBase64(Y.encodeStateAsUpdate(m.ydoc)), p_assets: session.usedAssets(m), p_base: d.revision }); m.destroy()
          if (r.ok) { session.send('saved', { page: id, pull: true }); break }
        }
      }
      await session.flush(); if (added) { await session.reloadFile(); session.notify('pages') }
      toast(`Restored ${v.version_name ?? `the version from ${new Date(v.created_at).toLocaleString()}`}`); close()
    } catch (e) { toast(message(e), 'error') } finally { setBusy('') }
  }
  return <Dialog open onClose={close} title="Version history" wide className="max-w-4xl"><div className="grid gap-4 md:grid-cols-[250px_1fr]">
    <div className="min-w-0 space-y-3">{edit && <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); setBusy('save'); try { await save(name.trim() || null); setName(''); setPick(null); await refresh(); toast('Version saved') } catch (x) { toast(message(x), 'error') } finally { setBusy('') } }}><Input aria-label="Version name" placeholder="Version name" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /><Button type="submit" loading={busy === 'save'}>Save</Button></form>}
      {!list ? <Spinner /> : !list.length ? <p className="text-sm text-muted">No versions yet. Gridwell saves one automatically as you work.</p> : <ul className="max-h-[50dvh] space-y-0.5 overflow-y-auto scroll-thin">{list.map((v) => <li key={v.id} className={cn('group flex items-center rounded-md hover:bg-hover', pick === v.id && 'bg-selected hover:bg-selected')}><button type="button" aria-pressed={pick === v.id} onClick={() => setPick(v.id)} className="min-w-0 flex-1 rounded-md px-2.5 py-1.5 text-left"><span className="block truncate text-[13px]">{v.version_name ?? new Date(v.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span><span className="block truncate text-xs text-muted">{v.is_automatic ? 'Automatic' : timeAgo(v.created_at)}{v.created_by && `, ${people.find((p) => p.user_id === v.created_by)?.full_name ?? 'former member'}`}</span></button>
        {ed().file?.role === 'owner' && <IconButton size="iconSm" label="Delete version" className="mr-1 opacity-0 focus-visible:opacity-100 group-hover:opacity-100" onClick={async () => { if (await confirmDialog({ title: 'Delete this version?', body: 'The current design is not affected.', confirm: 'Delete', danger: true })) { try { await must(supabase.from('file_versions').delete().eq('id', v.id).select('id')); setPick(null); await refresh() } catch (e) { toast(message(e), 'error') } } }}><Trash2 /></IconButton>}</li>)}</ul>}</div>
    <div className="min-w-0 space-y-3">{pick && <>{snap && snap.pages.length > 1 && <Select label="Page" value={String(page)} onChange={(v) => setPage(Number(v))} options={snap.pages.map((p, i) => ({ value: String(i), label: p.name }))} />}
      <div className="h-[46dvh] overflow-hidden rounded-md border border-line">{!view ? <Loading label="Loading version" /> : view.m.size ? <StaticViewer tree={view.m} renderer={view.r} background={view.bg} version={`${lib}-${loaded}`} className="size-full" /> : <Empty title="This page was empty" />}</div>
      {edit && <div className="flex justify-end"><Button variant="primary" disabled={!snap} loading={busy === 'restore'} onClick={() => void restore()}>Restore this version</Button></div>}</>}</div>
  </div></Dialog>
}

// ---------------------------------------------------------------- styles and tokens
const KINDS: [StyleKind, string, string][] = [['color', 'Colours', 'New colour'], ['text', 'Text styles', 'New text style'], ['effect', 'Effects', 'New effect'], ['number', 'Number tokens', 'New number']]
const DEFAULTS: Record<StyleKind, DesignStyle['value']> = { color: { fills: [{ type: 'solid', color: '#52525b', opacity: 1 }] }, text: { text: { fontFamily: 'Inter', fontSize: 16, fontWeight: 400, lineHeight: 1.4, letterSpacing: 0, italic: false } }, effect: { effects: [{ type: 'drop-shadow', x: 0, y: 4, blur: 12, spread: 0, color: '#000000', opacity: 0.2 }] }, number: { number: 8 } }
function StylesDialog() {
  useEditor((s) => s.lib)
  const [open, setOpen] = useState<string | null>(null), all = [...session.lib.styles.values()], edit = canEdit(), timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // Show changes at once, but write to the database only when the person pauses.
  const change = (s: DesignStyle) => { session.lib.styles.set(s.key, s); session.lib.bump(); clearTimeout(timer.current); timer.current = setTimeout(() => void A.updateStyle(s), 500) }
  return <Dialog open onClose={close} title="Shared styles" description="Change a style here and every layer using it updates."><div className="space-y-5">
    {KINDS.map(([kind, title, add]) => <section key={kind}><div className="flex h-8 items-center justify-between"><h3 className="text-[13px]">{title}</h3>{edit && <Button size="sm" variant="ghost" onClick={() => void A.createStyle(kind, `${add.slice(4)[0].toUpperCase()}${add.slice(5)} ${all.filter((s) => s.kind === kind).length + 1}`, structuredClone(DEFAULTS[kind]), false)}><Plus />{add}</Button>}</div>
      <ul className="divide-y divide-line rounded-md border border-line empty:hidden">{all.filter((s) => s.kind === kind).map((s) => <li key={s.key} className="p-2"><div className="flex items-center gap-2">{s.value.fills?.[0] && <Swatch f={s.value.fills[0]} />}<TextInput label="Style name" value={s.name} disabled={!edit} onCommit={(name) => void A.updateStyle({ ...s, name })} />{edit && <><Button size="sm" variant="ghost" aria-expanded={open === s.key} onClick={() => setOpen(open === s.key ? null : s.key)}>{open === s.key ? 'Done' : 'Edit'}</Button><IconButton size="iconSm" label={`Delete ${s.name}`} onClick={async () => { if (await confirmDialog({ title: `Delete “${s.name}”?`, body: 'Layers using it go back to their own settings.', confirm: 'Delete', danger: true })) await session.lib.deleteStyle(s.key).catch((e) => toast(message(e), 'error')) }}><Trash2 /></IconButton></>}</div>
        {open === s.key && <div className="pt-3"><StyleValue s={s} onChange={(value) => change({ ...s, value })} /></div>}</li>)}</ul></section>)}
    <Button className="w-full" disabled={!all.length} onClick={A.exportTokens}>Download as design tokens (JSON)</Button></div></Dialog>
}
function StyleValue({ s, onChange }: { s: DesignStyle; onChange(v: DesignStyle['value']): void }) {
  if (s.kind === 'color') return <FillEditor noImage fill={s.value.fills![0] as Fill} onChange={(f) => onChange({ fills: [f] })} />
  if (s.kind === 'number') return <Num label="Value" icon="#" value={s.value.number} onChange={(number) => onChange({ number })} />
  if (s.kind === 'effect') { const e = s.value.effects?.find((x): x is Extract<Effect, { type: 'drop-shadow' | 'inner-shadow' }> => x.type !== 'layer-blur'), blur = s.value.effects?.find((x) => x.type === 'layer-blur'); return e ? <div className="space-y-2"><div className="grid grid-cols-4 gap-2">{(['x', 'y', 'blur', 'spread'] as const).map((k) => <Num key={k} label={k} icon={k[0].toUpperCase()} value={e[k]} min={k === 'blur' ? 0 : undefined} onChange={(v) => onChange({ effects: s.value.effects!.map((x) => (x === e ? { ...e, [k]: v } : x)) })} />)}</div><ColorField label="Shadow colour" color={e.color} opacity={e.opacity} onChange={(color, opacity) => onChange({ effects: s.value.effects!.map((x) => (x === e ? { ...e, color, opacity } : x)) })} /></div> : blur?.type === 'layer-blur' ? <Num label="Blur amount" icon="B" min={0} value={blur.blur} onChange={(v) => onChange({ effects: [{ ...blur, blur: v }] })} /> : <p className="text-xs text-muted">This style has no effects.</p> }
  const t = s.value.text!, put = (p: typeof t) => onChange({ text: { ...t, ...p } })
  return <div className="grid grid-cols-2 gap-2"><Select compact label="Font" value={t.fontFamily} onChange={(fontFamily) => put({ fontFamily, ...(weightsFor(fontFamily).some(([w]) => w === t.fontWeight) ? {} : { fontWeight: 400 }) })} options={FONTS.map((f) => ({ value: f, label: f }))} /><Select compact label="Weight" value={String(t.fontWeight)} onChange={(w) => put({ fontWeight: Number(w) })} options={weightsFor(t.fontFamily ?? 'Inter').map(([w, l]) => ({ value: String(w), label: l }))} /><Num label="Font size" icon="T" min={1} value={t.fontSize} onChange={(fontSize) => put({ fontSize })} /><Num label="Line height" icon="↕" min={0.5} step={0.05} value={t.lineHeight} onChange={(lineHeight) => put({ lineHeight })} /><Num label="Letter spacing" icon="↔" step={0.1} value={t.letterSpacing} onChange={(letterSpacing) => put({ letterSpacing })} /><Switch label="Italic" checked={!!t.italic} onChange={(italic) => put({ italic })} /></div>
}

function ShortcutsDialog() {
  return <Dialog open onClose={close} title="Keyboard shortcuts" wide><div className="grid gap-x-10 gap-y-6 sm:grid-cols-2">{SHORTCUTS.map(([group, list]) => <section key={group}><h3 className="mb-1.5 text-xs text-muted">{group}</h3><dl>{list.map(([l, k]) => <div key={l} className="flex h-7 items-center justify-between text-[13px]"><dt>{l}</dt><dd><kbd className="font-sans text-xs text-muted">{kbd(k)}</kbd></dd></div>)}</dl></section>)}</div></Dialog>
}

// ---------------------------------------------------------------- crop
function CropDialog({ id }: { id: string }) {
  const n = session.model.get(id), i = n?.fills?.findIndex((f) => f.type === 'image') ?? -1, fill = n?.fills?.[i] as Extract<Fill, { type: 'image' }> | undefined, img = fill && session.assets.image(fill.assetId)
  const initial = useMemo(() => { if (!n || !img || !fill) return { x: 0, y: 0, w: 1, h: 1 }; if (fill.fit === 'crop' && fill.crop) return fill.crop; const a = n.w / n.h, b = img.naturalWidth / img.naturalHeight; return a > b ? { x: 0, w: 1, h: b / a, y: (1 - b / a) / 2 } : { y: 0, h: 1, w: a / b, x: (1 - a / b) / 2 } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [c, setC] = useState(initial), drag = useRef<{ x: number; y: number; c: typeof c; hx: number; hy: number } | null>(null), box = useRef<HTMLDivElement>(null)
  const done = () => set({ crop: null })
  if (!n || !fill || !img) return <Dialog open onClose={done} title="Crop image"><p className="text-sm text-muted">The image is still loading. Close this and try again in a moment.</p></Dialog>
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return
    const r = box.current!.getBoundingClientRect(), dx = (e.clientX - d.x) / r.width, dy = (e.clientY - d.y) / r.height, o = d.c, min = 0.02
    if (!d.hx && !d.hy) { setC({ ...o, x: clamp(o.x + dx, 0, 1 - o.w), y: clamp(o.y + dy, 0, 1 - o.h) }); return }
    let { x, y, w, h } = o
    if (d.hx < 0) { x = clamp(o.x + dx, 0, o.x + o.w - min); w = o.x + o.w - x } if (d.hx > 0) w = clamp(o.w + dx, min, 1 - o.x)
    if (d.hy < 0) { y = clamp(o.y + dy, 0, o.y + o.h - min); h = o.y + o.h - y } if (d.hy > 0) h = clamp(o.h + dy, min, 1 - o.y)
    setC({ x, y, w, h })
  }
  const down = (hx: number, hy: number) => (e: React.PointerEvent) => { e.stopPropagation(); box.current!.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, c, hx, hy } }
  const apply = () => {
    // Keep the picture at the size it is shown now, so cropping trims rather than stretches.
    const k = n.w / (initial.w * img.naturalWidth), w = c.w * img.naturalWidth * k, h = c.h * img.naturalHeight * k
    const fills = n.fills!.map((f, j) => (j === i ? { ...fill, fit: 'crop' as const, crop: c } : f)), m = session.model
    m.undo.stopCapturing(); m.transact(() => { m.update({ [id]: { fills } }); if (!id.includes('/')) A.applySize(m, id, w, h) }); done()
  }
  return <Dialog open onClose={done} title="Crop image" wide><div className="grid place-items-center rounded-md bg-canvas p-4"><div ref={box} className="relative touch-none select-none overflow-hidden" onPointerMove={move} onPointerUp={() => { drag.current = null }}>
    <img src={img.src} alt="" draggable={false} className="max-h-[52dvh] max-w-full" />
    <div aria-label="Crop area" role="group" onPointerDown={down(0, 0)} className="absolute cursor-move border border-white shadow-[0_0_0_9999px_rgb(0_0_0/0.55)]" style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.w * 100}%`, height: `${c.h * 100}%` }}>
      {[[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]].map(([x, y]) => <span key={`${x}${y}`} onPointerDown={down(x, y)} className="absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-sm border border-black bg-white" style={{ left: `${(x + 1) * 50}%`, top: `${(y + 1) * 50}%`, cursor: x && y ? (x === y ? 'nwse-resize' : 'nesw-resize') : x ? 'ew-resize' : 'ns-resize' }} />)}</div></div></div>
    <div className="mt-4 flex justify-between"><Button onClick={() => setC({ x: 0, y: 0, w: 1, h: 1 })}>Show whole image</Button><span className="flex gap-2"><Button onClick={done}>Cancel</Button><Button variant="primary" onClick={apply}>Apply crop</Button></span></div></Dialog>
}
