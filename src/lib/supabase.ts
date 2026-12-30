import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
export const isConfigured = Boolean(url && key)
export const SUPABASE_URL = url ?? 'http://localhost'
export const supabase = createClient(SUPABASE_URL, key ?? 'missing', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'gridwell-auth' },
  realtime: { params: { eventsPerSecond: 40 } },
})

/** Calls a database function, turning failures into exceptions with readable text. */
export async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new AppError(error.message, error.code)
  return data as T
}
export class AppError extends Error {
  constructor(message: string, public code?: string) { super(message) }
}
/** Unwraps a query result. */
export async function must<T>(q: PromiseLike<{ data: T; error: { message: string; code?: string } | null }>): Promise<NonNullable<T>> {
  const { data, error } = await q
  if (error) throw new AppError(error.message, error.code)
  return data as NonNullable<T>
}
export const isNetworkError = (e: unknown) =>
  !navigator.onLine || (e instanceof Error && /failed to fetch|network|load failed|fetch failed/i.test(e.message))
export const message = (e: unknown) =>
  isNetworkError(e) ? 'You appear to be offline. Check your connection and try again.' : e instanceof Error ? e.message : 'Something went wrong'
