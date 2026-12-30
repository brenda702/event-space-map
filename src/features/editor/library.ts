// Components, shared styles and tokens available to a file.
import { must, supabase } from '@/lib/supabase'
import type { ComponentDef, DesignNode, DesignStyle, Library } from './model/types'
import { forgetMeasurements, measureText } from './render/text'

export type StoredDef = ComponentDef & { data: { nodes: DesignNode[]; deleted?: boolean; mainId?: string; pageId?: string } }
interface Row { file_id: string; key: string; set_key: string | null; variant_props: Record<string, string>; name: string; component_data: StoredDef['data'] }
const COLS = 'file_id, key, set_key, variant_props, name, component_data'
export const toDef = (r: Row): StoredDef => ({ key: r.key, fileId: r.file_id, name: r.name, setKey: r.set_key, props: r.variant_props ?? {}, data: r.component_data ?? { nodes: [] } })

export class FileLibrary implements Library {
  version = 1
  components = new Map<string, StoredDef>()
  styles = new Map<string, DesignStyle>()
  private external = new Map<string, StoredDef>()
  private requested = new Set<string>()
  private timer?: ReturnType<typeof setTimeout>
  private dirty = new Set<string>()
  onChange = () => {}
  onSaved = () => {}
  onError = (_e: unknown) => {}
  constructor(public fileId: string, public online = true) {}

  measure = (n: DesignNode) => measureText(n, this)
  bump() { this.version++; this.onChange() }
  fontsChanged() { forgetMeasurements(); this.bump() }

  component(key: string, fileId?: string | null) {
    if (!fileId || fileId === this.fileId) return this.components.get(key)
    const id = `${fileId}:${key}`
    const hit = this.external.get(id)
    if (!hit && this.online && !this.requested.has(id)) {
      this.requested.add(id)
      void supabase.from('components').select(COLS).eq('file_id', fileId).eq('key', key).maybeSingle().then(({ data }) => {
        if (data) { this.external.set(id, toDef(data as unknown as Row)); this.bump() }
      })
    }
    return hit
  }
  addExternal(def: StoredDef) { this.external.set(`${def.fileId}:${def.key}`, def); this.version++ }
  style(key?: string | null) { return key ? this.styles.get(key) : undefined }

  async loadComponents() {
    const rows = await must(supabase.from('components').select(COLS).eq('file_id', this.fileId))
    for (const r of rows as unknown as Row[]) if (!this.dirty.has(r.key)) this.components.set(r.key, toDef(r))
    this.bump()
  }
  async loadStyles() {
    const rows = await must(supabase.from('design_styles').select('key, kind, name, value').eq('file_id', this.fileId).order('created_at'))
    this.styles = new Map((rows as DesignStyle[]).map((s) => [s.key, s]))
    this.bump()
  }
  /** Updates a component locally at once and queues the save. */
  put(def: StoredDef, save: boolean) {
    this.components.set(def.key, def)
    if (save) { this.dirty.add(def.key); clearTimeout(this.timer); this.timer = setTimeout(() => void this.flush(), 900) }
    this.bump()
  }
  async flush() {
    clearTimeout(this.timer)
    const keys = [...this.dirty]
    if (!keys.length) return
    this.dirty.clear()
    const rows = keys.map((k) => this.components.get(k)!).map((d) => ({ file_id: this.fileId, key: d.key, set_key: d.setKey ?? null, variant_props: d.props, name: d.name, component_data: d.data }))
    try { await must(supabase.from('components').upsert(rows, { onConflict: 'file_id,key' }).select('key')); this.onSaved() }
    catch (e) { keys.forEach((k) => this.dirty.add(k)); this.timer = setTimeout(() => void this.flush(), 8000); this.onError(e) }
  }
  async saveStyle(s: DesignStyle) {
    this.styles.set(s.key, s); this.bump()
    await must(supabase.from('design_styles').upsert({ file_id: this.fileId, ...s }, { onConflict: 'file_id,key' }).select('key'))
    this.onSaved()
  }
  async deleteStyle(key: string) {
    await must(supabase.from('design_styles').delete().eq('file_id', this.fileId).eq('key', key).select('key'))
    this.styles.delete(key); this.bump(); this.onSaved()
  }
}
