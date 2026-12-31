import { Component, lazy, Suspense, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { Dialogs, Toaster } from './components/Global'
import { Button, Empty, Loading } from './components/ui/button'
import { TipProvider } from './components/ui/overlay'
import { ForgotPassword, Login, ResetPassword, Signup } from './features/auth/AuthPages'
import { isConfigured } from './lib/supabase'
import { useAuth } from './stores/auth'

// A deploy can remove the chunk an open tab is about to ask for; reload once to get the new one.
function load<T extends Record<string, React.ComponentType>>(fn: () => Promise<T>, name: keyof T) {
  return lazy(async () => {
    try { const m = await fn(); sessionStorage.removeItem('gridwell-reload'); return { default: m[name] as React.ComponentType } }
    catch (e) { if (!sessionStorage.getItem('gridwell-reload') && navigator.onLine) { sessionStorage.setItem('gridwell-reload', '1'); location.reload(); return new Promise<never>(() => {}) } throw e }
  })
}
const Dashboard = load(() => import('./features/dashboard/Dashboard'), 'Dashboard')
const Editor = load(() => import('./features/editor/EditorPage'), 'EditorPage')
const Shared = load(() => import('./features/share/SharedPage'), 'SharedPage')
const PublicFile = load(() => import('./features/share/SharedPage'), 'PublicFile') as React.ComponentType<{ missing?: ReactNode }>
const PublicHome = load(() => import('./features/share/SharedPage'), 'PublicHome')

function Private() {
  const { ready, session, recovery } = useAuth(), at = useLocation()
  if (!ready) return <Loading label="Loading" />
  if (!session) {
    const login = <Navigate to={`/login?next=${encodeURIComponent(at.pathname + at.search)}`} replace />
    if (at.pathname.startsWith('/file/')) return <PublicFile missing={login} />
    return /^\/files\/?$/.test(at.pathname) ? <Navigate to="/" replace /> : login
  }
  if (recovery) return <Navigate to="/reset-password" replace />
  return <Outlet />
}
function Home() {
  const { ready, session } = useAuth()
  if (!ready) return <Loading label="Loading" />
  return session ? <Navigate to="/files" replace /> : <PublicHome />
}
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(e: unknown) { console.error(e) }
  render() {
    return this.state.failed ? <Empty title="This page stopped working" action={<Button variant="primary" onClick={() => location.reload()}>Reload</Button>}>Your work is saved as you go. Reload to pick up where you left off.</Empty> : this.props.children
  }
}
export function App() {
  if (!isConfigured) return <Empty title="Supabase is not connected">Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY, then rebuild. The README has the steps.</Empty>
  return <Boundary><TipProvider delayDuration={350} skipDelayDuration={200}>
    <BrowserRouter>
      <Suspense fallback={<Loading label="Loading" />}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/s/:token" element={<Shared />} />
          <Route element={<Private />}>
            <Route path="/files/*" element={<Dashboard />} />
            <Route path="/file/:id" element={<Editor />} />
          </Route>
          <Route path="/" element={<Home />} />
          <Route path="*" element={<Empty title="Page not found" action={<Button onClick={() => location.assign('/files')}>Go to your files</Button>}>The address may be wrong, or the page may have moved.</Empty>} />
        </Routes>
      </Suspense>
      <Dialogs />
    </BrowserRouter>
    <Toaster />
  </TipProvider></Boundary>
}
