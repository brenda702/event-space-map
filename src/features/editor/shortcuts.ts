import { useEffect } from 'react'
import { isTyping } from './canvas/engine'
import * as A from './actions'
import { session } from './collab/session'
import { canEdit, ed, select, set, togglePref, type Tool } from './store'

export const TOOL_KEYS: Record<string, Tool> = { v: 'select', h: 'hand', f: 'frame', r: 'rect', o: 'ellipse', l: 'line', p: 'pen', t: 'text', c: 'comment' }
export const SHORTCUTS: [string, [string, string][]][] = [
  ['Tools', [['Select', 'V'], ['Hand', 'H'], ['Frame', 'F'], ['Rectangle', 'R'], ['Ellipse', 'O'], ['Line', 'L'], ['Arrow', 'Shift+L'], ['Pen', 'P'], ['Pencil', 'Shift+P'], ['Text', 'T'], ['Comment', 'C'], ['Insert image', 'Mod+Shift+K']]],
  ['Edit', [['Undo', 'Mod+Z'], ['Redo', 'Mod+Shift+Z'], ['Copy', 'Mod+C'], ['Cut', 'Mod+X'], ['Paste', 'Mod+V'], ['Duplicate', 'Mod+D'], ['Select all', 'Mod+A'], ['Delete', 'Delete'], ['Copy style', 'Mod+Alt+C'], ['Paste style', 'Mod+Alt+V']]],
  ['Arrange', [['Group', 'Mod+G'], ['Ungroup', 'Mod+Shift+G'], ['Frame selection', 'Mod+Alt+G'], ['Auto layout', 'Shift+A'], ['Bring forward', 'Mod+]'], ['Send backward', 'Mod+['], ['Bring to front', ']'], ['Send to back', '['], ['Flip horizontal', 'Shift+H'], ['Flip vertical', 'Shift+V'], ['Create component', 'Mod+Alt+K'], ['Hide or show', 'Mod+Shift+H'], ['Lock or unlock', 'Mod+Shift+L']]],
  ['View', [['Pan', 'Space'], ['Zoom in', 'Mod+='], ['Zoom out', 'Mod+-'], ['Zoom to 100%', 'Shift+0'], ['Zoom to fit', 'Shift+1'], ['Zoom to selection', 'Shift+2'], ['Show or hide panels', 'Mod+\\'], ['Rulers', 'Shift+R'], ['Grid', "Mod+'"], ['Present', 'Mod+Enter'], ['Save version', 'Mod+Alt+S'], ['Shortcuts', '?']]],
]

function handle(e: KeyboardEvent): boolean {
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), edit = canEdit(), en = session.engine
  if (!en) return false
  if (mod) {
    const code = e.code
    if (k === '=' || k === '+') { en.zoomBy(1.25); return true }
    if (k === '-') { en.zoomBy(0.8); return true }
    if (k === '\\') { set((s) => ({ panels: !s.panels })); return true }
    if (k === "'") { togglePref('showGrid'); return true }
    if (k === 'a') { A.selectAll(); return true }
    if (k === 'enter') { set({ present: {} }); return true }
    if (k === 'c' || k === 'v' || k === 'x') {
      if (e.altKey && code === 'KeyC') { A.copyStyle(); return true }
      if (e.altKey && code === 'KeyV' && edit) { A.pasteStyle(); return true }
      return false // real clipboard events handle these
    }
    if (e.altKey && code === 'KeyC') { A.copyStyle(); return true }
    if (!edit) return k === 'd' || k === 'g' || k === 's'
    if (e.altKey && code === 'KeyV') { A.pasteStyle(); return true }
    if (e.altKey && code === 'KeyG') { A.wrapInFrame(); return true }
    if (e.altKey && code === 'KeyK') { A.createComponent(); return true }
    if (e.altKey && code === 'KeyS') { set({ dialog: 'versions' }); return true }
    if (k === 'z') { if (e.shiftKey) A.redo(); else A.undo(); return true }
    if (k === 'y') { A.redo(); return true }
    if (k === 'd') { session.model.undo.stopCapturing(); A.duplicateSelection(); return true }
    if (k === 'g') { if (e.shiftKey) A.ungroup(); else A.group(); return true }
    if (e.shiftKey && k === 'h') { A.toggle('visible'); return true }
    if (e.shiftKey && k === 'l') { A.toggle('locked'); return true }
    if (e.shiftKey && k === 'k') { void A.pickFiles('image/*', true).then((f) => A.insertImages(f)); return true }
    if (code === 'BracketRight') { A.reorder('forward'); return true }
    if (code === 'BracketLeft') { A.reorder('backward'); return true }
    if (k === 's') { void session.flush(); return true }
    return false
  }
  if (e.shiftKey) {
    switch (e.code) {
      case 'Digit0': en.zoomTo(1); return true
      case 'Digit1': en.fit(); return true
      case 'Digit2': en.fitSelection(); return true
      case 'KeyR': togglePref('showRulers'); return true
      case 'Enter': A.selectParent(); return true
    }
    if (edit) switch (e.code) {
      case 'KeyL': set({ tool: 'arrow' }); return true
      case 'KeyP': set({ tool: 'pencil' }); return true
      case 'KeyA': A.wrapInFrame('horizontal'); return true
      case 'KeyH': A.flip('x'); return true
      case 'KeyV': A.flip('y'); return true
    }
  }
  if (e.key === '?') { set({ dialog: 'shortcuts' }); return true }
  if (e.key === 'Escape') {
    const s = ed()
    if (s.tool !== 'select') set({ tool: 'select' }); else if (s.thread) set({ thread: null }); else if (s.editingPath) set({ editingPath: null }); else if (s.selection.length) A.selectParent()
    return true
  }
  if (e.key === 'Enter') {
    const n = A.selected()[0]
    if (n?.type === 'text') en.beginTextEdit(n.id); else if (n?.type === 'path') set({ editingPath: ed().editingPath ? null : n.id }); else A.selectChildren()
    return true
  }
  if (e.key.startsWith('Arrow')) {
    if (!edit || !ed().selection.length) return false
    const d = e.shiftKey ? 10 : 1
    A.nudge(e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0); return true
  }
  if (e.key === 'Tab') { // walk through layers without a mouse
    const sel = ed().selection[0], m = session.model, sib = m.children(sel ? m.get(sel)?.parentId ?? null : null)
    if (!sib.length || !(document.activeElement as HTMLElement)?.dataset.canvas) return false
    select([sib[(sib.indexOf(sel) + (e.shiftKey ? -1 : 1) + sib.length) % sib.length]]); return true
  }
  if (e.shiftKey || e.altKey) return false
  if (edit) {
    if (e.key === 'Delete' || e.key === 'Backspace') { A.deleteSelection(); return true }
    if (k === ']') { A.reorder('front'); return true }
    if (k === '[') { A.reorder('back'); return true }
    if (/^[0-9]$/.test(k) && ed().selection.length) { A.patchSelection({ opacity: k === '0' ? 1 : Number(k) / 10 }); return true }
  }
  const t = TOOL_KEYS[k]
  if (t && (edit || t === 'select' || t === 'hand' || t === 'comment')) { set({ tool: t }); return true }
  return false
}
export function useShortcuts(on: boolean) {
  useEffect(() => {
    if (!on) return
    const blocked = (e: Event) => isTyping(e) || !!ed().present || !!document.querySelector('[role=dialog],[role=menu],[role=listbox]')
    const key = (e: KeyboardEvent) => { if (!e.defaultPrevented && !blocked(e) && handle(e)) e.preventDefault() }
    const copy = (e: ClipboardEvent) => { if (!blocked(e) && !getSelection()?.toString()) A.onCopy(e) }
    const cut = (e: ClipboardEvent) => { if (!blocked(e)) A.onCopy(e, true) }
    const paste = (e: ClipboardEvent) => {
      if (blocked(e) || !canEdit()) return
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
      if (files.length) { e.preventDefault(); void A.insertImages(files); return }
      const text = e.clipboardData?.getData('text/plain') ?? '', clip = A.parseClip(text)
      e.preventDefault()
      if (clip) A.paste(clip)
      else if (text.trim()) {
        const c = session.engine!.center(), n = A.createNode(session.model, 'text', { textResize: 'auto', x: c.x, y: c.y, name: text.trim().split('\n')[0].slice(0, 40) })
        session.model.insert([n]); session.model.update({ [n.id]: { text: text.slice(0, 20000) } }); select([n.id])
      }
    }
    addEventListener('keydown', key); addEventListener('copy', copy); addEventListener('cut', cut); addEventListener('paste', paste)
    return () => { removeEventListener('keydown', key); removeEventListener('copy', copy); removeEventListener('cut', cut); removeEventListener('paste', paste) }
  }, [on])
}
