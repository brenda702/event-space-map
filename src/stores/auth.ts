import type { Session } from '@supabase/supabase-js'
import { create } from 'zustand'
import { clearLocalData } from '@/lib/idb'
import { isNetworkError, must, rpc, supabase, SUPABASE_URL } from '@/lib/supabase'
import { toast } from './ui'

export interface Profile { id: string; full_name: string; avatar_url: string | null }
interface AuthState { ready: boolean; session: Session | null; profile: Profile | null; recovery: boolean; google: boolean }
export const useAuth = create<AuthState>(() => ({ ready: false, session: null, profile: null, recovery: false, google: false }))

let loadedFor: string | null = null
async function loadProfile(id: string) {
  if (loadedFor === id) return
  loadedFor = id
  const cacheKey = `gridwell-profile-${id}`
  try { const c = localStorage.getItem(cacheKey); if (c) useAuth.setState({ profile: JSON.parse(c) }) } catch { /* no storage */ }
  try {
    const profile = (await must(supabase.from('profiles').select('id, full_name, avatar_url').eq('id', id).single())) as Profile
    useAuth.setState({ profile })
    try { localStorage.setItem(cacheKey, JSON.stringify(profile)) } catch { /* no storage */ }
    const n = await rpc<number>('claim_invitations')
    if (n) { toast(`You now have access to ${n} shared ${n === 1 ? 'item' : 'items'}.`, 'info'); dispatchEvent(new Event('gridwell-files')) }
  } catch (e) { loadedFor = null; if (!isNetworkError(e)) console.error('Profile failed to load', e) }
}
export function startAuth() {
  supabase.auth.onAuthStateChange((event, session) => {
    useAuth.setState((s) => ({ ready: true, session, recovery: event === 'PASSWORD_RECOVERY' || (s.recovery && !!session), ...(session ? {} : { profile: null }) }))
    if (session) setTimeout(() => void loadProfile(session.user.id)); else loadedFor = null
  })
  // Only offer Google when the project has it switched on.
  fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '' } })
    .then((r) => r.json()).then((s) => useAuth.setState({ google: !!s?.external?.google })).catch(() => {})
}
export async function signOut() {
  const id = useAuth.getState().session?.user.id
  await supabase.auth.signOut({ scope: 'local' })
  await clearLocalData()
  try { localStorage.removeItem(`gridwell-profile-${id}`) } catch { /* no storage */ }
}
export function authMessage(e: { message: string; code?: string }) {
  switch (e.code) {
    case 'invalid_credentials': return 'That email and password do not match an account.'
    case 'email_not_confirmed': return 'Confirm your email first. Check your inbox for the link.'
    case 'user_already_exists': return 'An account with this email already exists. Log in instead.'
    case 'weak_password': return 'Choose a stronger password: at least 8 characters, and not a common one.'
    case 'same_password': return 'Choose a password you have not used here before.'
    case 'over_email_send_rate_limit': return 'Too many emails were sent recently. Wait a while, then try again.'
    case 'email_address_not_authorized': return 'This site cannot send email to that address yet. Ask the site owner to finish the email setup.'
  }
  return /fetch/i.test(e.message) ? 'Could not reach the server. Check your connection and try again.' : e.message
}
