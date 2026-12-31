import { create } from 'zustand'
import type { Guide } from './canvas/snap'

export type Tool = 'select' | 'hand' | 'frame' | 'rect' | 'ellipse' | 'polygon' | 'star' | 'line' | 'arrow' | 'pen' | 'pencil' | 'text' | 'comment'
export type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'offline' | 'error' | 'viewing'
export interface Peer { id: string; userId: string; name: string; avatar: string | null; color: string; pageId: string | null; me: boolean }
export interface PageInfo { id: string; name: string; sort_order: number }
export interface FileInfo {
  id: string; name: string; role: 'owner' | 'editor' | 'viewer'; access: 'workspace' | 'restricted'; is_public: boolean; owner_id: string
  project_id: string; project_name: string; is_drafts: boolean; workspace_id: string; workspace_name: string; deleted_at: string | null; pages: PageInfo[]
}
export interface Comment { id: string; file_id: string; page_id: string; user_id: string; parent_id: string | null; content: string; position_x: number; position_y: number; resolved: boolean; created_at: string }
export interface Person { user_id: string; full_name: string; avatar_url: string | null; role: string | null; source: string; email: string | null }

interface EditorState {
  file: FileInfo | null
  pageId: string | null
  pageReady: boolean
  tool: Tool
  selection: string[]
  zoom: number
  /** Bumped when layers are added, removed, renamed or moved in the tree. */
  tree: number
  /** Bumped (at most once per frame) when a selected layer changes. */
  props: number
  /** Bumped when components or styles change. */
  lib: number
  leftTab: 'layers' | 'assets'
  rightTab: 'design' | 'prototype'
  panels: boolean
  leftOpen: boolean; rightOpen: boolean
  showGrid: boolean; showRulers: boolean; snapGrid: boolean; snapObjects: boolean
  editingText: string | null
  editingPath: string | null
  status: SaveStatus
  peers: Peer[]
  comments: Comment[]
  people: Person[]
  showResolved: boolean
  thread: string | { x: number; y: number } | null
  dialog: 'share' | 'export' | 'versions' | 'shortcuts' | 'styles' | null
  crop: string | null
  present: { start?: string } | null
}
const pref = (k: string, d: boolean) => { try { const v = localStorage.getItem('gridwell-' + k); return v === null ? d : v === '1' } catch { return d } }
const initial = (): EditorState => ({
  file: null, pageId: null, pageReady: false, tool: 'select', selection: [], zoom: 1, tree: 0, props: 0, lib: 0, leftTab: 'layers', rightTab: 'design', panels: true,
  leftOpen: pref('left', true), rightOpen: pref('right', true), showGrid: pref('grid', false), showRulers: pref('rulers', false), snapGrid: pref('snapgrid', false), snapObjects: pref('snap', true),
  editingText: null, editingPath: null, status: 'saved', peers: [], comments: [], people: [], showResolved: false, thread: null, dialog: null, crop: null, present: null,
})
export const useEditor = create<EditorState>(initial)
export const ed = useEditor.getState
export const set = useEditor.setState
export const resetEditor = () => set(initial(), true)
export function togglePref(k: 'leftOpen' | 'rightOpen' | 'showGrid' | 'showRulers' | 'snapGrid' | 'snapObjects') {
  const names = { leftOpen: 'left', rightOpen: 'right', showGrid: 'grid', showRulers: 'rulers', snapGrid: 'snapgrid', snapObjects: 'snap' }
  const v = !ed()[k]
  set({ [k]: v })
  try { localStorage.setItem('gridwell-' + names[k], v ? '1' : '0') } catch { /* private mode */ }
}
export const select = (ids: string[]) => {
  const cur = ed().selection
  if (ids.length !== cur.length || ids.some((id, i) => id !== cur[i])) set((s) => ({ selection: ids, props: s.props + 1 }))
}
export const canEdit = () => { const f = ed().file; return !!f && f.role !== 'viewer' && !f.deleted_at }

/** Fast-changing drawing hints that must not re-render React. */
export const live: { guides: Guide[]; hover: string | null; cursors: Map<string, { x: number; y: number; page: string; sel: string[]; at: number }> } = { guides: [], hover: null, cursors: new Map() }
