import type { MenuEntry } from '@/components/ui/overlay'
import * as A from '../actions'
import { session } from '../collab/session'
import { isVirtual } from '../model/types'
import { canEdit, set } from '../store'

export function layerMenu(): MenuEntry[] {
  const sel = A.selected(), edit = canEdit(), n = sel[0], one = sel.length === 1, inner = sel.some((s) => isVirtual(s.id))
  if (!n) return [
    { label: 'Paste here', shortcut: 'Mod+V', disabled: !edit, onSelect: () => A.paste() }, { label: 'Select all', shortcut: 'Mod+A', onSelect: A.selectAll }, 'separator',
    { label: 'Zoom to fit', shortcut: 'Shift+1', onSelect: () => session.engine?.fit() }, { label: 'Export page', onSelect: () => set({ dialog: 'export' }) }]
  const off = !edit || inner
  return [
    { label: 'Copy', shortcut: 'Mod+C', disabled: inner, onSelect: () => { const c = A.copy(); if (c) void navigator.clipboard?.writeText(JSON.stringify(c)).catch(() => {}) } }, { label: 'Paste', shortcut: 'Mod+V', disabled: !edit, onSelect: () => A.paste() },
    { label: 'Duplicate', shortcut: 'Mod+D', disabled: off, onSelect: () => A.duplicateSelection() },
    { label: 'Copy style', shortcut: 'Mod+Alt+C', onSelect: A.copyStyle }, { label: 'Paste style', shortcut: 'Mod+Alt+V', disabled: !edit || !A.canPasteStyle(), onSelect: A.pasteStyle }, 'separator',
    { label: 'Order', disabled: off, items: [{ label: 'Bring to front', shortcut: ']', onSelect: () => A.reorder('front') }, { label: 'Bring forward', shortcut: 'Mod+]', onSelect: () => A.reorder('forward') }, { label: 'Send backward', shortcut: 'Mod+[', onSelect: () => A.reorder('backward') }, { label: 'Send to back', shortcut: '[', onSelect: () => A.reorder('back') }] },
    { label: 'Group', shortcut: 'Mod+G', disabled: off, onSelect: A.group }, { label: 'Ungroup', shortcut: 'Mod+Shift+G', disabled: off || !sel.some((s) => s.type === 'group' || s.type === 'frame'), onSelect: A.ungroup },
    { label: 'Frame selection', shortcut: 'Mod+Alt+G', disabled: off, onSelect: () => A.wrapInFrame() }, { label: 'Add auto layout', shortcut: 'Shift+A', disabled: off, onSelect: () => A.wrapInFrame('horizontal') },
    { label: one && n.isMask ? 'Remove mask' : 'Use as mask', disabled: off || (one && !n.parentId), onSelect: A.toggleMask }, 'separator',
    { label: 'Create component', shortcut: 'Mod+Alt+K', disabled: off, hidden: one && (!!n.component || n.type === 'instance'), onSelect: A.createComponent },
    { label: 'Place an instance', hidden: !one || !n.component, disabled: !edit, onSelect: () => A.placeInstanceOf(n.id) }, { label: 'Add variant', hidden: !one || !n.component, disabled: !edit, onSelect: () => A.addVariant(n.id) },
    { label: 'Go to main component', hidden: !one || n.type !== 'instance', onSelect: () => A.goToMain(n.id) }, { label: 'Detach instance', hidden: !one || n.type !== 'instance' || inner, disabled: !edit, onSelect: A.detachInstance }, 'separator',
    { label: 'Edit path', shortcut: 'Enter', hidden: !one || n.type !== 'path' || inner, disabled: !edit, onSelect: () => set({ editingPath: n.id }) }, { label: 'Crop image', hidden: !one || !n.fills?.some((f) => f.type === 'image'), disabled: !edit, onSelect: () => set({ crop: n.id }) },
    { label: 'Flip horizontal', shortcut: 'Shift+H', disabled: off, onSelect: () => A.flip('x') }, { label: 'Flip vertical', shortcut: 'Shift+V', disabled: off, onSelect: () => A.flip('y') },
    { label: n.visible === false ? 'Show' : 'Hide', shortcut: 'Mod+Shift+H', disabled: !edit, onSelect: () => A.toggle('visible') }, { label: n.locked ? 'Unlock' : 'Lock', shortcut: 'Mod+Shift+L', disabled: off, onSelect: () => A.toggle('locked') }, 'separator',
    { label: 'Export', onSelect: () => set({ dialog: 'export' }) }, { label: 'Delete', shortcut: 'Delete', danger: true, disabled: off, onSelect: A.deleteSelection },
  ]
}
