import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { Logo } from '@/components/Global'
import { Button, Field, Input } from '@/components/ui/button'
import { supabase } from '@/lib/supabase'
import { authMessage, useAuth } from '@/stores/auth'
import { toast } from '@/stores/ui'

const next = (search: string) => { const n = new URLSearchParams(search).get('next'); return n && /^\/(?!\/)/.test(n) ? n : '/files' }

export function AuthShell({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  return <main className="grid min-h-dvh place-items-center bg-bg px-4 py-10">
    <div className="w-full max-w-[360px]">
      <Link to="/" className="mb-10 inline-flex items-center gap-2 rounded-sm font-medium"><Logo />Gridwell</Link>
      <h1 className="mb-6 text-xl">{title}</h1>
      {children}
      {footer && <p className="mt-6 text-sm text-muted">{footer}</p>}
    </div>
  </main>
}
const A = ({ to, children }: { to: string; children: ReactNode }) => { const { search } = useLocation(); return <Link to={to + search} className="rounded-sm text-fg underline decoration-line underline-offset-4 hover:decoration-fg">{children}</Link> }

function Google() {
  const on = useAuth((s) => s.google), { search } = useLocation()
  const [busy, setBusy] = useState(false)
  if (!on) return null
  return <>
    <Button size="lg" className="w-full" loading={busy} onClick={async () => {
      setBusy(true)
      const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + next(search) } })
      if (error) { toast(authMessage(error), 'error'); setBusy(false) }
    }}>Continue with Google</Button>
    <div className="my-5 flex items-center gap-3 text-xs text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">or</div>
  </>
}
function useSubmit(fn: () => Promise<{ message: string; code?: string } | null | undefined | void>) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  return { error, busy, setError, onSubmit: async (e: FormEvent) => { e.preventDefault(); setError(''); setBusy(true); try { const r = await fn(); if (r) setError(authMessage(r)) } catch (x) { setError(authMessage(x as Error)) } finally { setBusy(false) } } }
}
const Problem = ({ children }: { children: string }) => children ? <p role="alert" className="text-sm text-error">{children}</p> : null

export function Login() {
  const { session } = useAuth(), { search } = useLocation()
  const [email, setEmail] = useState(''), [password, setPassword] = useState('')
  const f = useSubmit(async () => (await supabase.auth.signInWithPassword({ email: email.trim(), password })).error)
  if (session) return <Navigate to={next(search)} replace />
  return <AuthShell title="Log in" footer={<>New here? <A to="/signup">Create an account</A></>}>
    <Google />
    <form onSubmit={f.onSubmit} className="space-y-4">
      <Field label="Email"><Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Password"><Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      <Problem>{f.error}</Problem>
      <Button type="submit" variant="primary" size="lg" className="w-full" loading={f.busy}>Log in</Button>
      <p className="text-sm"><A to="/forgot-password">Forgot your password?</A></p>
    </form>
  </AuthShell>
}
export function Signup() {
  const { session } = useAuth(), { search } = useLocation()
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [password, setPassword] = useState(''), [sent, setSent] = useState(false)
  const f = useSubmit(async () => {
    const { data, error } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: { full_name: name.trim() }, emailRedirectTo: location.origin + next(search) } })
    if (!error && !data.session) setSent(true)
    return error
  })
  if (session) return <Navigate to={next(search)} replace />
  if (sent) return <AuthShell title="Check your email" footer={<A to="/login">Back to log in</A>}>
    <p className="text-sm text-muted">We sent a confirmation link to <span className="text-fg">{email}</span>. Open it to finish setting up your account, then log in. If you already have an account with this email, no new link is sent.</p>
    <Button className="mt-5" loading={f.busy} onClick={async () => { const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim() }); toast(error ? authMessage(error) : 'Sent another link', error ? 'error' : 'success') }}>Send it again</Button>
  </AuthShell>
  return <AuthShell title="Create your account" footer={<>Already have one? <A to="/login">Log in</A></>}>
    <Google />
    <form onSubmit={f.onSubmit} className="space-y-4">
      <Field label="Name"><Input autoComplete="name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Email"><Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Password" hint="At least 8 characters."><Input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      <Problem>{f.error}</Problem>
      <Button type="submit" variant="primary" size="lg" className="w-full" loading={f.busy}>Create account</Button>
    </form>
  </AuthShell>
}
export function ForgotPassword() {
  const [email, setEmail] = useState(''), [sent, setSent] = useState(false)
  const f = useSubmit(async () => { const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${location.origin}/reset-password` }); if (!error) setSent(true); return error })
  return <AuthShell title="Reset your password" footer={<A to="/login">Back to log in</A>}>
    {sent ? <p className="text-sm text-muted">If <span className="text-fg">{email}</span> has an account, a reset link is on its way.</p> :
      <form onSubmit={f.onSubmit} className="space-y-4">
        <Field label="Email" hint="We will send you a link to choose a new password."><Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Problem>{f.error}</Problem>
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={f.busy}>Send reset link</Button>
      </form>}
  </AuthShell>
}
export function ResetPassword() {
  const { session, ready } = useAuth(), go = useNavigate()
  const [password, setPassword] = useState('')
  const f = useSubmit(async () => { const { error } = await supabase.auth.updateUser({ password }); if (!error) { useAuth.setState({ recovery: false }); toast('Password updated'); go('/files', { replace: true }) } return error })
  if (ready && !session) return <AuthShell title="This link has expired" footer={<A to="/forgot-password">Send a new link</A>}><p className="text-sm text-muted">Password reset links work once and only for a short time.</p></AuthShell>
  return <AuthShell title="Choose a new password">
    <form onSubmit={f.onSubmit} className="space-y-4">
      <Field label="New password" hint="At least 8 characters."><Input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      <Problem>{f.error}</Problem>
      <Button type="submit" variant="primary" size="lg" className="w-full" loading={f.busy}>Save password</Button>
    </form>
  </AuthShell>
}
