import { Trash2, Upload } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Avatar } from '@/components/Global'
import { Button, Field, IconButton, Input, Spinner } from '@/components/ui/button'
import { Dialog, Segmented, Select } from '@/components/ui/overlay'
import { install, usePwa } from '@/lib/pwa'
import { message, must, rpc, supabase, SUPABASE_URL } from '@/lib/supabase'
import { uid } from '@/lib/utils'
import { authMessage, useAuth, type Profile } from '@/stores/auth'
import { confirmDialog, toast, useTheme, type Theme } from '@/stores/ui'
import { act, loadFiles, type Workspace } from './data'

export function AccountDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const { profile, session } = useAuth(), { theme, setTheme } = useTheme(), { installed } = usePwa()
  const [name, setName] = useState(''), [password, setPassword] = useState(''), [busy, setBusy] = useState('')
  useEffect(() => { if (open) { setName(profile?.full_name ?? ''); setPassword('') } }, [open, profile?.full_name])
  const save = async (patch: Partial<Profile>) => {
    const p = (await must(supabase.from('profiles').update(patch).eq('id', session!.user.id).select('id, full_name, avatar_url').single())) as Profile
    useAuth.setState({ profile: p }); try { localStorage.setItem(`gridwell-profile-${p.id}`, JSON.stringify(p)) } catch { /* no storage */ }
  }
  const run = async (key: string, fn: () => Promise<void>, done: string) => { setBusy(key); try { await fn(); toast(done) } catch (e) { toast(message(e), 'error') } finally { setBusy('') } }
  const avatar = () => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/png,image/jpeg,image/webp'
    i.onchange = () => i.files?.[0] && void run('avatar', async () => {
      const bmp = await createImageBitmap(i.files![0]).catch(() => { throw new Error('That image could not be read.') })
      const c = document.createElement('canvas'); c.width = c.height = 256
      const s = Math.min(bmp.width, bmp.height); c.getContext('2d')!.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 256, 256)
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/webp', 0.9)); if (!blob) throw new Error('That image could not be read.')
      const old = profile?.avatar_url?.split('/avatars/')[1], path = `${session!.user.id}/${uid()}.webp`
      await must(supabase.storage.from('avatars').upload(path, blob, { contentType: blob.type }))
      await save({ avatar_url: `${SUPABASE_URL}/storage/v1/object/public/avatars/${path}` })
      if (old?.startsWith(session!.user.id)) await supabase.storage.from('avatars').remove([old])
    }, 'Photo updated')
    i.click()
  }
  return <Dialog open={open} onClose={onClose} title="Settings">
    <div className="space-y-6">
      <section className="flex items-center gap-3"><Avatar name={profile?.full_name} src={profile?.avatar_url} size={48} />
        <Button size="sm" onClick={avatar} loading={busy === 'avatar'}><Upload />Change photo</Button>
        {profile?.avatar_url && <Button size="sm" variant="ghost" onClick={() => void run('avatar', () => save({ avatar_url: null }), 'Photo removed')}>Remove</Button>}</section>
      <form onSubmit={(e) => { e.preventDefault(); void run('name', () => save({ full_name: name.trim() }), 'Name saved') }}>
        <Field label="Name" hint={`Signed in as ${session?.user.email}`}><span className="flex gap-2"><Input value={name} required maxLength={100} onChange={(e) => setName(e.target.value)} /><Button type="submit" loading={busy === 'name'} disabled={!name.trim() || name === profile?.full_name}>Save</Button></span></Field></form>
      <form onSubmit={(e) => { e.preventDefault(); void run('password', async () => { const { error } = await supabase.auth.updateUser({ password }); if (error) throw new Error(authMessage(error)); setPassword('') }, 'Password changed') }}>
        <Field label="New password" hint="At least 8 characters."><span className="flex gap-2"><Input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} /><Button type="submit" loading={busy === 'password'} disabled={password.length < 8}>Change</Button></span></Field></form>
      <section className="space-y-1.5"><p className="text-[13px] font-medium">Appearance</p><Segmented<Theme> label="Appearance" value={theme} onChange={setTheme} options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'system', label: 'Match device' }]} /></section>
      <section className="flex items-center justify-between gap-3 text-sm"><span className="text-muted">{installed ? 'Gridwell is installed on this device.' : 'Open Gridwell from your desktop or home screen.'}</span>{!installed && <Button size="sm" onClick={() => void install()}>Install app</Button>}</section>
    </div>
  </Dialog>
}

interface Member { user_id: string; full_name: string; avatar_url: string | null; role: string; email: string | null }
interface Invite { id: string; email: string; role: string }
export function WorkspaceDialog({ workspace: w, onClose, onGone }: { workspace: Workspace | null; onClose(): void; onGone(): void }) {
  const me = useAuth((s) => s.session?.user.id)
  const [members, setMembers] = useState<Member[] | null>(null), [invites, setInvites] = useState<Invite[]>([]), [email, setEmail] = useState(''), [role, setRole] = useState('editor'), [name, setName] = useState(''), [busy, setBusy] = useState(false)
  const manage = w?.role === 'owner' || w?.role === 'admin'
  const refresh = useCallback(async () => {
    if (!w) return
    try { setMembers(await rpc<Member[]>('workspace_people', { p_workspace: w.id })); setInvites(manage ? ((await must(supabase.from('invitations').select('id, email, role').eq('workspace_id', w.id))) as Invite[]) : []) } catch (e) { toast(message(e), 'error') }
  }, [w, manage])
  useEffect(() => { setMembers(null); setName(w?.name ?? ''); void refresh() }, [w, refresh])
  if (!w) return null
  const roles = [...(w.role === 'owner' ? [{ value: 'admin', label: 'Admin' }] : []), { value: 'editor', label: 'Editor' }, { value: 'viewer', label: 'Viewer' }]
  const change = async (fn: () => PromiseLike<unknown>) => { await act(fn); await refresh() }
  return <Dialog open onClose={onClose} title={`${w.name} settings`} className="max-w-lg">
    <div className="space-y-6">
      {manage && <form onSubmit={(e) => { e.preventDefault(); void act(() => must(supabase.from('workspaces').update({ name: name.trim() }).eq('id', w.id).select('id')), 'Workspace renamed') }}>
        <Field label="Workspace name"><span className="flex gap-2"><Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /><Button type="submit" disabled={!name.trim() || name === w.name}>Save</Button></span></Field></form>}
      {manage && <form className="space-y-1.5" onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { await rpc('invite_to_workspace', { p_workspace: w.id, p_email: email, p_role: role }); toast(`${email.trim()} can now join ${w.name}`); setEmail(''); await refresh() } catch (x) { toast(message(x), 'error') } finally { setBusy(false) } }}>
        <span className="text-[13px] font-medium">Invite someone</span>
        <span className="flex flex-wrap gap-2"><Input type="email" required aria-label="Email address" placeholder="name@example.com" className="min-w-40 flex-1" value={email} onChange={(e) => setEmail(e.target.value)} /><span className="w-28"><Select label="Role" value={role} onChange={setRole} options={roles} /></span><Button type="submit" variant="primary" loading={busy}>Invite</Button></span>
        <p className="text-xs text-muted">Gridwell does not send the invitation email. Tell them to sign in with this address and the workspace will be there.</p></form>}
      <section><h3 className="mb-2 text-[13px]">Members</h3>
        {!members ? <Spinner /> : <ul className="space-y-1">{members.map((m) => <li key={m.user_id} className="flex min-h-10 items-center gap-3">
          <Avatar name={m.full_name} src={m.avatar_url} /><span className="min-w-0 flex-1"><span className="block truncate text-[13px]">{m.full_name}{m.user_id === me && ' (you)'}</span>{m.email && <span className="block truncate text-xs text-muted">{m.email}</span>}</span>
          {manage && m.role !== 'owner' && (w.role === 'owner' || m.role !== 'admin') ? <><span className="w-24"><Select compact label={`Role for ${m.full_name}`} value={m.role} options={roles} onChange={(r) => void change(() => must(supabase.from('workspace_members').update({ role: r }).eq('workspace_id', w.id).eq('user_id', m.user_id).select('id')))} /></span>
            <IconButton label={`Remove ${m.full_name}`} size="iconSm" onClick={async () => { if (await confirmDialog({ title: `Remove ${m.full_name}?`, body: 'They lose access to this workspace and its files.', confirm: 'Remove', danger: true })) await change(() => must(supabase.from('workspace_members').delete().eq('workspace_id', w.id).eq('user_id', m.user_id).select('id'))) }}><Trash2 /></IconButton></> : <span className="text-xs capitalize text-muted">{m.role}</span>}
        </li>)}
          {invites.map((i) => <li key={i.id} className="flex min-h-10 items-center gap-3"><Avatar name={i.email} /><span className="min-w-0 flex-1"><span className="block truncate text-[13px]">{i.email}</span><span className="text-xs text-muted">Waiting for them to sign in, {i.role}</span></span>
            <IconButton label={`Cancel invitation for ${i.email}`} size="iconSm" onClick={() => void change(() => must(supabase.from('invitations').delete().eq('id', i.id).select('id')))}><Trash2 /></IconButton></li>)}</ul>}
      </section>
      {w.role !== 'owner' ? <Button variant="danger" onClick={async () => { if (await confirmDialog({ title: `Leave ${w.name}?`, body: 'You lose access to its files unless you are invited again.', confirm: 'Leave', danger: true })) { await act(() => must(supabase.from('workspace_members').delete().eq('workspace_id', w.id).eq('user_id', me!).select('id'))); onGone() } }}>Leave workspace</Button>
        : !w.is_personal && <Button variant="danger" onClick={async () => { if (await confirmDialog({ title: `Delete ${w.name}?`, body: 'Every project and file in it is deleted for everyone. This cannot be undone.', confirm: 'Delete workspace', danger: true })) { await act(() => must(supabase.from('workspaces').delete().eq('id', w.id).select('id')), 'Workspace deleted'); onGone(); void loadFiles() } }}>Delete workspace</Button>}
    </div>
  </Dialog>
}
