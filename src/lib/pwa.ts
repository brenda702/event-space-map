import { create } from 'zustand'
import { toast } from '@/stores/ui'

interface InstallEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }
const standalone = () => matchMedia('(display-mode: standalone), (display-mode: window-controls-overlay)').matches || (navigator as { standalone?: boolean }).standalone === true
export const usePwa = create<{ event: InstallEvent | null; installed: boolean; online: boolean }>(() => ({ event: null, installed: standalone(), online: navigator.onLine }))
export const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); usePwa.setState({ event: e as InstallEvent }) })
addEventListener('appinstalled', () => { usePwa.setState({ event: null, installed: true }); toast('Gridwell is installed') })
addEventListener('online', () => usePwa.setState({ online: true }))
addEventListener('offline', () => usePwa.setState({ online: false }))

export async function install() {
  const { event } = usePwa.getState()
  if (event) { await event.prompt(); await event.userChoice; usePwa.setState({ event: null }) }
  else if (isIos) toast('In Safari, tap Share, then Add to Home Screen.', 'info', undefined, 10_000)
  else toast('Open your browser menu and choose Install app or Add to Home screen.', 'info', undefined, 10_000)
}
export async function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const { registerSW } = await import('virtual:pwa-register')
  const update = registerSW({
    immediate: true,
    onNeedRefresh: () => toast('A new version is ready.', 'info', { label: 'Reload', run: () => void update(true) }, 0),
    onRegisteredSW: (_u, r) => { if (r) setInterval(() => void r.update().catch(() => {}), 60 * 60 * 1000) },
  })
}
