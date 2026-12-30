import { create } from 'zustand'

export type Theme = 'dark' | 'light' | 'system'
interface ThemeState { theme: Theme; dark: boolean; setTheme(t: Theme): void }
const media = matchMedia('(prefers-color-scheme: dark)')
const stored = (): Theme => { try { return (localStorage.getItem('gridwell-theme') as Theme) || 'dark' } catch { return 'dark' } }
const isDark = (t: Theme) => t === 'system' ? media.matches : t === 'dark'
function apply(t: Theme) {
  const dark = isDark(t)
  document.documentElement.classList.toggle('dark', dark)
  document.querySelector<HTMLMetaElement>('meta[name=theme-color]')!.content = dark ? '#18181B' : '#FAFAFA'
  return dark
}
export const useTheme = create<ThemeState>((set) => ({
  theme: stored(), dark: isDark(stored()),
  setTheme: (theme) => { try { localStorage.setItem('gridwell-theme', theme) } catch { /* private mode */ } set({ theme, dark: apply(theme) }) },
}))
media.addEventListener('change', () => { const { theme } = useTheme.getState(); if (theme === 'system') useTheme.setState({ dark: apply(theme) }) })

export type ToastKind = 'success' | 'error' | 'warn' | 'info'
export interface Toast { id: number; kind: ToastKind; text: string; action?: { label: string; run(): void } }
let next = 1
export const useToasts = create<{ list: Toast[] }>(() => ({ list: [] }))
export const dismiss = (id: number) => useToasts.setState((s) => ({ list: s.list.filter((t) => t.id !== id) }))
export function toast(text: string, kind: ToastKind = 'success', action?: Toast['action'], ms = 5000) {
  const id = next++
  useToasts.setState((s) => ({ list: [...s.list.slice(-3), { id, kind, text, action }] }))
  if (ms) setTimeout(() => dismiss(id), ms)
}

interface ConfirmRequest { title: string; body?: string; confirm: string; danger?: boolean; resolve(ok: boolean): void }
interface PromptRequest { title: string; label: string; value: string; confirm: string; resolve(v: string | null): void }
export const useDialogs = create<{ confirm: ConfirmRequest | null; prompt: PromptRequest | null }>(() => ({ confirm: null, prompt: null }))
export const confirmDialog = (o: Omit<ConfirmRequest, 'resolve'>) =>
  new Promise<boolean>((resolve) => useDialogs.setState({ confirm: { ...o, resolve } }))
export const promptDialog = (o: Omit<PromptRequest, 'resolve'>) =>
  new Promise<string | null>((resolve) => useDialogs.setState({ prompt: { ...o, resolve } }))
