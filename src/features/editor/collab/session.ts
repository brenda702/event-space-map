// One open file: its pages, live document, autosave, presence and offline copy.
import type { RealtimeChannel } from '@supabase/supabase-js'
import { IndexeddbPersistence } from 'y-indexeddb'
import * as Y from 'yjs'
import { kv } from '@/lib/idb'
import { loadFont } from '@/lib/fonts'
import { AppError, isNetworkError, must, rpc, supabase } from '@/lib/supabase'
import { fromBase64, throttle, toBase64, uid } from '@/lib/utils'
import { toast } from '@/stores/ui'
import { AssetStore } from '../assets'
import type { CanvasEngine } from '../canvas/engine'
import { FileLibrary, type StoredDef } from '../library'
import { DocModel, REMOTE, seedUpdate } from '../model/doc'
import { pathTo } from '../model/geometry'
import { snapshotComponent } from '../model/instances'
import type { CanvasData, DesignNode, Fill } from '../model/types'
import { rasterize, regionFor, toBlob } from '../render/exporter'
import { styled } from '../render/text'
import { ed, live, resetEditor, set, type Comment, type FileInfo, type Peer, type Person } from '../store'

// Distinct, muted, and none of them green.
const PEER_COLORS = ['#6f8fc4', '#c4876f', '#a07fc4', '#c46f8f', '#c4a25a', '#5f9fc0', '#b56fc4', '#c47070', '#8078c8', '#b98a64', '#7593b0', '#c477a8']
const CHUNK = 120_000
const EDITOR_FIELDS = new Set(['name', 'parentId', 'order', 'visible', 'locked', 'type', 'component', 'isMask'])
const clientId = uid()
type Notice = 'comments' | 'pages' | 'components' | 'styles' | 'file' | 'people'

export let session: FileSession
export class FileSession {
  readonly lib: FileLibrary
  readonly assets = new AssetStore()
  model: DocModel
  engine: CanvasEngine | null = null
  private channel?: RealtimeChannel
  private page?: PageSync
  private disposed = false
  private propsFrame = 0
  private signature = new Map<string, string>()

  constructor(readonly fileId: string, readonly user: { id: string; name: string; avatar: string | null }) {
    session = this
    resetEditor(); live.cursors.clear(); live.hover = null
    this.lib = new FileLibrary(fileId)
    this.model = new DocModel(this.lib)
    this.model.readOnly = true
    this.lib.onChange = () => { this.model.refresh(); this.engine?.syncAll(); set((s) => ({ lib: s.lib + 1, props: s.props + 1 })) }
    this.lib.onSaved = () => this.notify('components')
    this.assets.onLoad = () => this.engine?.render()
  }

  async start() {
    let file: FileInfo
    try {
      file = await rpc<FileInfo>('open_file', { p_file: this.fileId })
      void kv.set(`file:${this.user.id}:${this.fileId}`, file)
    } catch (e) {
      const cached = isNetworkError(e) ? await kv.get<FileInfo>(`file:${this.user.id}:${this.fileId}`) : undefined
      if (!cached) throw e
      file = cached
      toast('You are offline. Showing the copy saved on this device.', 'info')
    }
    if (this.disposed) return
    set({ file })
    await Promise.all([this.lib.loadComponents(), this.lib.loadStyles()]).then(() => this.cacheLibrary(), () => this.restoreLibrary())
    void this.loadComments(); void this.loadPeople()
    this.join()
    const last = await kv.get<string>(`page:${this.user.id}:${this.fileId}`)
    await this.openPage(file.pages.find((p) => p.id === last)?.id ?? file.pages[0]?.id)
    addEventListener('online', this.onOnline); addEventListener('offline', this.onOffline)
    document.addEventListener('visibilitychange', this.onHide)
  }
  private cacheLibrary() { void kv.set(`lib:${this.user.id}:${this.fileId}`, { c: [...this.lib.components.values()], s: [...this.lib.styles.values()] }) }
  private async restoreLibrary() {
    const c = await kv.get<{ c: StoredDef[]; s: { key: string }[] }>(`lib:${this.user.id}:${this.fileId}`)
    if (!c) return
    this.lib.components = new Map(c.c.map((d) => [d.key, d])); this.lib.styles = new Map(c.s.map((s) => [s.key, s as never])); this.lib.bump()
  }
  private onOnline = () => { void this.page?.resume(); void this.lib.flush() }
  private onOffline = () => { if (canEditFile()) set({ status: 'offline' }) }
  private onHide = () => { if (document.visibilityState === 'hidden') void this.page?.save() }

  async stop() {
    this.disposed = true
    removeEventListener('online', this.onOnline); removeEventListener('offline', this.onOffline)
    document.removeEventListener('visibilitychange', this.onHide)
    await Promise.allSettled([this.page?.close(), this.lib.flush()])
    if (this.channel) void supabase.removeChannel(this.channel)
  }

  // ---------------------------------------------------------------- pages
  async openPage(id: string | undefined) {
    if (!id || this.page?.pageId === id) return
    const old = this.page
    set({ pageId: id, pageReady: false, selection: [], editingPath: null, thread: null })
    this.engine?.endTextEdit()
    void old?.close()
    const model = new DocModel(this.lib)
    model.readOnly = !canEditFile()
    this.model = model
    const page = (this.page = new PageSync(this, model, id))
    model.on((changed, local) => this.changed(changed, local))
    this.engine?.attach(model)
    void kv.set(`page:${this.user.id}:${this.fileId}`, id)
    this.track()
    try { await page.open() } catch (e) {
      if (this.page !== page) return
      toast(e instanceof AppError ? e.message : 'This page could not be loaded. Check your connection.', 'error')
    }
    if (this.page !== page || this.disposed) return
    this.signature.clear()
    this.loadFonts(model.ids())
    this.engine?.syncAll(); this.engine?.restoreView(id)
    set((s) => ({ pageReady: true, tree: s.tree + 1, props: s.props + 1 }))
  }
  private changed(changed: Set<string>, local: boolean) {
    this.engine?.sync(changed)
    // Only structural edits re-render the layer tree; drags and recolours do not.
    let structural = false
    for (const id of changed) {
      const n = this.model.raw(id)
      const sig = n ? [...EDITOR_FIELDS].map((k) => JSON.stringify(n[k as 'name'])).join() : ''
      if (this.signature.get(id) !== sig) { structural = true; if (n) this.signature.set(id, sig); else this.signature.delete(id) }
    }
    if (structural) {
      const sel = ed().selection.filter((id) => this.model.get(id))
      set((s) => ({ tree: s.tree + 1, ...(sel.length !== s.selection.length ? { selection: sel } : {}) }))
    }
    this.propsFrame ||= requestAnimationFrame(() => { this.propsFrame = 0; set((s) => ({ props: s.props + 1 })) })
    this.loadFonts(changed)
    this.updateMains(changed, local)
  }
  /** Rebuilds component definitions whose main copy was just edited on this page. */
  private updateMains(changed: Set<string>, local: boolean) {
    const mains = new Set<string>()
    for (const id of changed) for (const a of pathTo(this.model, id)) if (this.model.raw(a)?.component) mains.add(a)
    for (const d of this.lib.components.values()) {
      if (d.data.pageId === this.page?.pageId && d.data.mainId && changed.has(d.data.mainId) && !this.model.raw(d.data.mainId) && !d.data.deleted)
        this.lib.put({ ...d, data: { ...d.data, deleted: true } }, local)
    }
    for (const id of mains) {
      const n = this.model.raw(id)!, meta = n.component!
      const nodes = snapshotComponent(this.model, this.model.raw, id)
      const cur = this.lib.components.get(meta.key)
      const next: StoredDef = { key: meta.key, fileId: this.fileId, name: n.name, setKey: meta.setKey ?? null, props: meta.props ?? {}, data: { nodes, mainId: id, pageId: this.page!.pageId } }
      if (cur && JSON.stringify([cur.name, cur.setKey ?? null, cur.props, cur.data]) === JSON.stringify([next.name, next.setKey, next.props, next.data])) continue
      this.lib.put(next, local)
    }
  }
  private loadFonts(ids: Iterable<string>) {
    const seen = new Set<string>()
    const want = (n: DesignNode) => {
      if (n.type !== 'text') return
      const s = styled(n, this.lib), k = `${s.fontFamily}|${s.fontWeight}|${s.italic}`
      if (seen.has(k)) return
      seen.add(k)
      const state = fontState.get(k)
      if (state) return
      fontState.set(k, 'loading')
      void loadFont(s.fontFamily ?? 'Inter', s.fontWeight, s.italic).then((ok) => { if (ok) { fontState.set(k, 'ready'); this.lib.fontsChanged() } else fontState.delete(k) })
    }
    const visit = (id: string) => { const n = this.model.get(id); if (!n) return; want(n); if (n.type === 'instance') this.model.children(id).forEach(visit) }
    for (const id of ids) visit(id)
  }
  usedAssets(model = this.model): string[] {
    const out = new Set<string>()
    const scan = (fills?: Fill[]) => fills?.forEach((f) => f.type === 'image' && out.add(f.assetId))
    const visit = (id: string) => { const n = model.get(id); if (!n) return; scan(styled(n, this.lib).fills); model.children(id).forEach(visit) }
    model.children(null).forEach(visit)
    return [...out]
  }
  async flush() { await Promise.all([this.page?.save(), this.lib.flush()]) }

  // ---------------------------------------------------------------- presence and notices
  private join() {
    const me = { userId: this.user.id, name: this.user.name, avatar: this.user.avatar, at: Date.now() }
    this.channel = supabase.channel(`file:${this.fileId}`, { config: { private: true, presence: { key: clientId }, broadcast: { self: false } } })
    this.channel
      .on('presence', { event: 'sync' }, () => {
        const state = this.channel!.presenceState<{ userId: string; name: string; avatar: string | null; at: number; page: string | null }>()
        const list = Object.entries(state).filter(([, v]) => v.length).map(([id, v]) => ({ id, ...v[v.length - 1] })).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
        const peers: Peer[] = list.map((p, i) => ({ id: p.id, userId: p.userId, name: p.name, avatar: p.avatar, color: PEER_COLORS[i % PEER_COLORS.length], pageId: p.page, me: p.id === clientId }))
        const ids = new Set(peers.map((p) => p.id))
        for (const k of live.cursors.keys()) if (!ids.has(k)) live.cursors.delete(k)
        set({ peers }); this.engine?.renderOverlay()
      })
      .on('presence', { event: 'join' }, () => this.sendCursor())
      .on('broadcast', { event: 'cursor' }, ({ payload: p }) => {
        if (typeof p?.id !== 'string' || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return
        live.cursors.set(p.id, { x: p.x, y: p.y, page: p.page, sel: Array.isArray(p.sel) ? p.sel.slice(0, 200) : [], at: Date.now() })
        this.engine?.renderOverlay()
      })
      .on('broadcast', { event: 'sync' }, ({ payload }) => this.page?.onSync(payload))
      .on('broadcast', { event: 'saved' }, ({ payload }) => this.page?.onPeerSaved(payload))
      .on('broadcast', { event: 'changed' }, ({ payload }) => void this.onNotice(payload?.kind))
      .subscribe((status) => { if (status === 'SUBSCRIBED') { void this.channel!.track({ ...me, page: ed().pageId }); this.page?.requestSync() } })
  }
  private track() { if (this.channel?.state === 'joined') void this.channel.track({ userId: this.user.id, name: this.user.name, avatar: this.user.avatar, at: this.joinedAt(), page: ed().pageId }) }
  private started = Date.now()
  private joinedAt() { return this.started }
  send(event: string, payload: Record<string, unknown>) { if (this.channel?.state === 'joined') void this.channel.send({ type: 'broadcast', event, payload }) }
  private cursor = { x: 0, y: 0 }
  private sendCursor = throttle(() => this.send('cursor', { id: clientId, ...this.cursor, page: ed().pageId, sel: ed().selection.slice(0, 200) }), 60)
  moveCursor(x: number, y: number) { this.cursor = { x: Math.round(x), y: Math.round(y) }; if (ed().peers.length > 1) this.sendCursor() }
  /** Brings another person's cursor into view. */
  follow(id: string) {
    const p = ed().peers.find((x) => x.id === id), c = live.cursors.get(id)
    if (!p || p.me) return
    const show = () => { const e = this.engine; if (e && c) { const v = e.center(); e.pan((v.x - c.x) * e.zoom, (v.y - c.y) * e.zoom) } }
    if (p.pageId && p.pageId !== ed().pageId) void this.openPage(p.pageId).then(show); else show()
  }
  selectionChanged() { if (ed().peers.length > 1) this.sendCursor() }

  notify(kind: Notice) { this.send('changed', { kind }) }
  private async onNotice(kind: Notice) {
    try {
      if (kind === 'comments') await this.loadComments()
      else if (kind === 'people') { await this.loadPeople(); await this.reloadFile() }
      else if (kind === 'pages' || kind === 'file') await this.reloadFile()
      else if (kind === 'components') { await this.lib.loadComponents(); await this.lib.loadStyles() }
      else if (kind === 'styles') await this.lib.loadStyles()
    } catch { /* the next notice or reload catches up */ }
  }
  async reloadFile() {
    const file = await rpc<FileInfo>('open_file', { p_file: this.fileId })
    const was = ed().file?.role
    set({ file }); void kv.set(`file:${this.user.id}:${this.fileId}`, file)
    this.model.readOnly = !canEditFile()
    if (was !== file.role) set({ status: canEditFile() ? 'saved' : 'viewing', selection: [], tool: 'select', editingPath: null })
    if (was !== file.role) toast(file.role === 'viewer' ? 'You can now only view this file.' : 'You can now edit this file.', 'info')
    if (!file.pages.some((p) => p.id === ed().pageId)) await this.openPage(file.pages[0]?.id)
  }
  async loadComments() {
    const list = await must(supabase.from('comments').select('*').eq('file_id', this.fileId).order('created_at')).catch(() => null)
    if (list && !this.disposed) set({ comments: list as Comment[] })
  }
  async loadPeople() {
    const people = await rpc<Person[]>('file_people', { p_file: this.fileId }).catch(() => null)
    if (people && !this.disposed) set({ people })
  }

  // ---------------------------------------------------------------- thumbnails
  private lastThumb = 0
  async thumbnail() {
    if (ed().pageId !== ed().file?.pages[0]?.id || Date.now() - this.lastThumb < 20_000 || !this.model.size) return
    this.lastThumb = Date.now()
    try {
      await this.assets.ready(this.usedAssets().slice(0, 40))
      const r = regionFor(this.model, null, this.model.background ?? undefined)
      const canvas = rasterize(this.model, this.lib, { image: this.assets.image }, r, Math.min(1, 640 / Math.max(r.box.w, r.box.h * 1.4)))
      const blob = await toBlob(canvas, 'image/webp', 0.82)
      const path = `${this.fileId}.webp`
      await must(supabase.storage.from('thumbnails').upload(path, blob, { upsert: true, contentType: blob.type }))
      if ((ed().file as { thumbnail_url?: string } | null)?.thumbnail_url !== path) {
        await must(supabase.from('design_files').update({ thumbnail_url: path }).eq('id', this.fileId).select('id'))
        set((s) => ({ file: s.file && ({ ...s.file, thumbnail_url: path } as FileInfo) }))
      }
    } catch (e) { console.warn('Thumbnail skipped', e) }
  }
}
const fontState = new Map<string, 'loading' | 'ready'>()
const canEditFile = () => { const f = ed().file; return !!f && f.role !== 'viewer' && !f.deleted_at }

/** Keeps one page's document in step with IndexedDB, the database and other people. */
class PageSync {
  private idb?: IndexeddbPersistence
  private channel?: RealtimeChannel
  private revision = -1
  private dirty = false
  private saving?: Promise<void>
  private timer?: ReturnType<typeof setTimeout>
  private peerTimer?: ReturnType<typeof setTimeout>
  private firstChange = 0
  private outbox: Uint8Array[] = []
  private parts = new Map<string, string[]>()
  private closed = false
  private retry = 2000
  constructor(private s: FileSession, private model: DocModel, readonly pageId: string) {}
  private get key() { return `dirty:${this.s.user.id}:${this.pageId}` }

  async open() {
    const doc = this.model.ydoc
    const editor = canEditFile()
    if (editor) {
      this.idb = new IndexeddbPersistence(`gridwell-doc-${this.s.user.id}-${this.pageId}`, doc)
      await Promise.race([this.idb.whenSynced, new Promise((r) => setTimeout(r, 4000))])
    }
    doc.on('update', this.onUpdate)
    set({ status: editor ? 'saved' : 'viewing' })
    this.subscribe()
    try { await this.pull() } catch (e) {
      if (!isNetworkError(e)) throw e
      if (!this.model.size && !(await kv.get(this.key))) throw new AppError('This page has not been saved on this device yet, so it needs a connection.')
      set({ status: 'offline' }); this.schedule(5000)
    }
    // Work left unsaved by a crash or a closed tab is still in IndexedDB.
    if (editor && (await kv.get(this.key))) { this.dirty = true; this.schedule(300) }
  }
  private async pull() {
    const d = await rpc<{ revision: number; canvas: CanvasData | null; state: string | null } | null>('load_document', { p_page: this.pageId })
    if (!d) throw new AppError('This page no longer exists.')
    if (d.state) Y.applyUpdate(this.model.ydoc, fromBase64(d.state), REMOTE)
    else if (d.canvas?.nodes?.length) { // imported straight into the database: build the live document from it once
      Y.applyUpdate(this.model.ydoc, seedUpdate(d.canvas), REMOTE)
      if (canEditFile()) void kv.set(this.key, 1)
    }
    this.revision = d.revision
  }

  private onUpdate = (u: Uint8Array, origin: unknown) => {
    if (origin === REMOTE) {
      // Someone else normally saves their own edit. If they vanish first, save it for them.
      if (canEditFile() && this.revision >= 0) { clearTimeout(this.peerTimer); this.peerTimer = setTimeout(() => { this.dirty = true; void this.save() }, 12_000 + Math.random() * 4000) }
      return
    }
    if (origin === this.idb) return
    if (!this.dirty) { this.dirty = true; void kv.set(this.key, 1) }
    this.outbox.push(u); this.broadcast()
    set({ status: navigator.onLine ? 'unsaved' : 'offline' })
    this.schedule()
  }
  private schedule(delay = 1500) {
    this.firstChange ||= Date.now()
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.save(), Math.min(delay, Math.max(0, this.firstChange + 8000 - Date.now()) || delay))
  }

  save(): Promise<void> {
    clearTimeout(this.timer); this.timer = undefined
    if (!this.dirty || !canEditFile()) return Promise.resolve()
    return (this.saving ??= this.push().finally(() => { this.saving = undefined; if (this.dirty && !this.timer && !this.closed) this.schedule() }))
  }
  private async push() {
    set({ status: 'saving' })
    this.firstChange = 0; this.dirty = false
    try {
      if (this.revision < 0) await this.pull()
      for (let i = 0; ; i++) {
        const r = await rpc<{ ok: boolean; revision: number; state?: string }>('save_document', {
          p_page: this.pageId, p_canvas: this.model.toJSON(), p_state: toBase64(Y.encodeStateAsUpdate(this.model.ydoc)), p_assets: this.s.usedAssets(this.model), p_base: this.revision,
        })
        this.revision = r.revision
        if (r.ok) break
        if (r.state) Y.applyUpdate(this.model.ydoc, fromBase64(r.state), REMOTE) // merge and try again
        if (i > 8) throw new AppError('Too many people are saving at once.')
      }
      this.retry = 2000
      clearTimeout(this.peerTimer)
      this.s.send('saved', { page: this.pageId })
      if (!this.dirty) { await kv.del(this.key); if (!this.closed) set({ status: 'saved' }) }
      if (!this.closed) { void this.s.thumbnail(); void rpc('create_version', { p_file: this.s.fileId, p_automatic: true }).catch(() => {}) }
    } catch (e) {
      this.dirty = true
      if (this.closed) return
      const offline = isNetworkError(e)
      set({ status: offline ? 'offline' : 'error' })
      if (!offline) console.error('Save failed', e)
      this.timer = setTimeout(() => void this.save(), (this.retry = Math.min(this.retry * 1.7, 30_000)))
    }
  }
  onPeerSaved(p: { page?: string; pull?: boolean }) {
    if (p?.page !== this.pageId) return
    clearTimeout(this.peerTimer)
    if (p.pull) void this.pull().catch(() => {}) // changed outside the live channel, e.g. a restored version
  }
  async resume() {
    if (this.revision < 0) await this.pull().catch(() => {})
    this.requestSync()
    if (this.dirty) await this.save(); else if (canEditFile()) set({ status: 'saved' })
  }

  // ---------------------------------------------------------------- live updates
  private subscribe() {
    this.channel = supabase.channel(`doc:${this.pageId}`, { config: { private: true, broadcast: { self: false } } })
    this.channel.on('broadcast', { event: 'u' }, ({ payload }) => this.receive(payload)).subscribe((st) => { if (st === 'SUBSCRIBED') this.requestSync() })
  }
  private broadcast = throttle(() => {
    if (!this.outbox.length || this.closed) return
    if (this.channel?.state !== 'joined') { this.outbox = []; return } // the sync on reconnect covers these
    const u = this.outbox.length === 1 ? this.outbox[0] : Y.mergeUpdates(this.outbox)
    this.outbox = []
    this.transmit(u)
  }, 70)
  private transmit(u: Uint8Array) {
    const d = toBase64(u), n = Math.ceil(d.length / CHUNK), id = uid()
    for (let i = 0; i < n; i++) void this.channel!.send({ type: 'broadcast', event: 'u', payload: n === 1 ? { d } : { id, i, n, d: d.slice(i * CHUNK, (i + 1) * CHUNK) } })
  }
  private receive(p: { d?: string; id?: string; i?: number; n?: number }) {
    if (typeof p?.d !== 'string') return
    let data = p.d
    if (p.n && p.id && p.i !== undefined) {
      if (p.n > 400) return
      const list = this.parts.get(p.id) ?? []
      list[p.i] = p.d; this.parts.set(p.id, list)
      if (Object.keys(list).length < p.n) return
      this.parts.delete(p.id); data = list.join('')
    }
    try { Y.applyUpdate(this.model.ydoc, fromBase64(data), REMOTE) } catch (e) { console.warn('Ignored a malformed update', e) }
  }
  /** Asks peers for anything we missed, telling them what we already have. */
  requestSync(reply = false) { this.s.send('sync', { page: this.pageId, sv: toBase64(Y.encodeStateVector(this.model.ydoc)), reply }) }
  onSync(p: { page?: string; sv?: string; reply?: boolean }) {
    if (p?.page !== this.pageId || typeof p.sv !== 'string') return
    if (canEditFile() && this.channel?.state === 'joined') {
      const diff = Y.encodeStateAsUpdate(this.model.ydoc, fromBase64(p.sv))
      if (diff.length > 2) this.transmit(diff)
    }
    if (!p.reply) this.requestSync(true)
  }
  async close() {
    this.broadcast.cancel()
    if (this.outbox.length && this.channel?.state === 'joined') this.transmit(Y.mergeUpdates(this.outbox))
    this.closed = true
    clearTimeout(this.peerTimer)
    await this.saving
    if (this.dirty) await this.save()
    clearTimeout(this.timer)
    if (this.channel) void supabase.removeChannel(this.channel)
    await this.idb?.destroy()
    this.model.destroy()
  }
}
