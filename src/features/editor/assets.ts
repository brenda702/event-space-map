// Images: upload, private download, local caching and decoding.
import { AppError, must, supabase, SUPABASE_URL } from '@/lib/supabase'
import { uid } from '@/lib/utils'

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg' }
export const ACCEPT = Object.keys(EXT).join(',')
const MAX_BYTES = 20 * 1024 * 1024, MAX_EDGE = 4096

interface Entry { img?: HTMLImageElement; blob?: Blob; loading?: Promise<void>; tries: number; retryAt: number }
export class AssetStore {
  private entries = new Map<string, Entry>()
  private shared: Record<string, string> | null = null
  private waiting = new Map<string, (path: string | null) => void>()
  onLoad = () => {}

  /** Public-link mode: images come from pre-signed URLs instead of the caller's session. */
  useShared(urls: Record<string, string>) { this.shared = urls; this.entries.clear() }

  image = (id: string): HTMLImageElement | undefined => {
    const e = this.entry(id)
    if (!e.img && !e.loading && e.tries < 6 && Date.now() > e.retryAt) void this.load(id)
    return e.img
  }
  private entry(id: string) { let e = this.entries.get(id); if (!e) this.entries.set(id, (e = { tries: 0, retryAt: 0 })); return e }
  async load(id: string): Promise<Blob | null> {
    const e = this.entry(id)
    e.loading ??= (async () => {
      try {
        const blob = await this.fetchBlob(id)
        if (!blob) throw new Error('unavailable')
        await this.decode(e, blob)
        this.onLoad()
      } catch {
        // A collaborator's new image becomes readable once their save lands.
        e.tries++; e.retryAt = Date.now() + 1500 * e.tries
        if (e.tries < 6) setTimeout(() => this.onLoad(), 1500 * e.tries + 50)
      } finally { e.loading = undefined }
    })()
    await e.loading
    return e.blob ?? null
  }
  private async decode(e: Entry, blob: Blob) {
    const img = new Image()
    img.src = URL.createObjectURL(blob)
    await img.decode()
    e.blob = blob; e.img = img
  }
  private async fetchBlob(id: string): Promise<Blob | null> {
    if (this.shared) { const u = this.shared[id]; if (!u) return null; const r = await fetch(SUPABASE_URL + u); return r.ok ? r.blob() : null }
    const key = `/asset-cache/${id}`
    const cache = await caches.open('gridwell-assets').catch(() => null)
    const hit = await cache?.match(key)
    if (hit) return hit.blob()
    const path = await this.path(id)
    if (!path) return null
    const { data } = await supabase.storage.from('assets').download(path)
    if (data) await cache?.put(key, new Response(data)).catch(() => {})
    return data
  }
  /** Looks up storage paths in batches, so opening a file full of images costs one query. */
  private path(id: string) {
    return new Promise<string | null>((resolve) => {
      if (!this.waiting.size) setTimeout(async () => {
        const batch = this.waiting; this.waiting = new Map()
        const { data } = await supabase.from('assets').select('id, storage_path').in('id', [...batch.keys()])
        for (const [k, done] of batch) done(data?.find((r) => r.id === k)?.storage_path ?? null)
      }, 20)
      this.waiting.set(id, resolve)
    })
  }
  async ready(ids: Iterable<string>) { await Promise.all([...ids].map((id) => this.entries.get(id)?.img ? null : this.load(id))) }
  dataUrl = async (id: string): Promise<string | null> => {
    const blob = this.entries.get(id)?.blob ?? (await this.load(id))
    return blob && new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.readAsDataURL(blob) })
  }

  async upload(file: File, fileId: string): Promise<{ id: string; w: number; h: number; name: string }> {
    if (!EXT[file.type]) throw new AppError('Use a PNG, JPG, WebP, GIF or SVG image.')
    const blob = await compress(file)
    if (blob.size > MAX_BYTES) throw new AppError('Images can be up to 20 MB.')
    const probe: Entry = { tries: 0, retryAt: 0 }
    try { await this.decode(probe, blob) } catch { throw new AppError('That image could not be read. It may be damaged.') }
    const path = `${fileId}/${uid()}.${EXT[blob.type]}`
    await must(supabase.storage.from('assets').upload(path, blob, { contentType: blob.type }))
    const { data, error } = await supabase.functions.invoke('finalize-upload', { body: { path, fileName: file.name } })
    if (error) {
      const body = await (error as { context?: Response }).context?.json?.().catch(() => null)
      throw new AppError(body?.error ?? 'The image could not be uploaded. Try again.')
    }
    this.entries.set(data.id, probe)
    caches.open('gridwell-assets').then((c) => c.put(`/asset-cache/${data.id}`, new Response(blob))).catch(() => {})
    return { id: data.id, w: probe.img!.naturalWidth || 300, h: probe.img!.naturalHeight || 300, name: file.name.replace(/\.[^.]+$/, '') || 'Image' }
  }
}

/** Shrinks oversized photos; leaves small files, animations and vectors untouched. */
async function compress(file: File): Promise<Blob> {
  if (file.type === 'image/svg+xml' || file.type === 'image/gif' || file.size < 1_000_000) return file
  try {
    const bmp = await createImageBitmap(file)
    const k = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height))
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
    const x = c.getContext('2d')!; x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, c.width, c.height)
    const out = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/webp', 0.88))
    return out?.type === 'image/webp' && out.size < file.size ? out : file
  } catch { return file }
}
