import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export const cn = (...v: ClassValue[]) => twMerge(clsx(v))
export const uid = () => crypto.randomUUID()
/** Short id for layers: 72 random bits is ample within one file. */
export function nid() {
  const b = crypto.getRandomValues(new Uint8Array(9))
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_')
}
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
export const round = (v: number, d = 2) => { const p = 10 ** d; return Math.round(v * p) / p || 0 }

export function toBase64(bytes: Uint8Array) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
export function fromBase64(s: string) {
  const bin = atob(s.replace(/\s/g, ''))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function throttle<A extends unknown[]>(fn: (...a: A) => void, ms: number) {
  let last = 0; let timer: ReturnType<typeof setTimeout> | undefined; let args: A
  const run = () => { last = Date.now(); timer = undefined; fn(...args) }
  const out = (...a: A) => {
    args = a
    const wait = ms - (Date.now() - last)
    if (wait <= 0) { clearTimeout(timer); run() } else timer ??= setTimeout(run, wait)
  }
  out.cancel = () => { clearTimeout(timer); timer = undefined }
  return out
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
export function timeAgo(iso: string) {
  const s = (new Date(iso).getTime() - Date.now()) / 1000
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [[60, 'second'], [3600, 'minute'], [86400, 'hour'], [604800, 'day'], [2629800, 'week'], [31557600, 'month'], [Infinity, 'year']]
  const div = [1, 60, 3600, 86400, 604800, 2629800, 31557600]
  const i = steps.findIndex(([max]) => Math.abs(s) < max)
  return i === 0 ? 'just now' : rtf.format(Math.round(s / div[i]), steps[i][1])
}
export const initials = (name?: string | null) =>
  (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?'

/** Keeps characters that are safe in file names on every platform. */
export const safeName = (s: string) => s.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Untitled'

export function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}
export const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent)
export const kbd = (s: string) => isMac ? s.replace(/Mod\+/g, '⌘').replace(/Shift\+/g, '⇧').replace(/Alt\+/g, '⌥') : s.replace(/Mod\+/g, 'Ctrl+')
