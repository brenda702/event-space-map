import { ArrowLeft, ChevronDown, Circle, CloudOff, Frame, Hand, Image as ImageIcon, Menu as MenuIcon, MessageCircle, Minus, MousePointer2, MoveUpRight, PanelLeft, PanelRight, Pencil, PenTool, Play, Redo2, Share2, Square, Star, Triangle, TriangleAlert, Type, Undo2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Avatar, Logo } from '@/components/Global'
import { Button, IconButton, Spinner } from '@/components/ui/button'
import { Menu, Tip, type MenuEntry } from '@/components/ui/overlay'
import { usePwa, install } from '@/lib/pwa'
import { useTheme } from '@/stores/ui'
import * as A from '../actions'
import { session } from '../collab/session'
import { canEdit, set, togglePref, useEditor, type SaveStatus, type Tool } from '../store'
import { TextInput } from './controls'
import { renameFile } from './files'

const SHAPES: [Tool, string, ReactNode, string?][] = [['rect', 'Rectangle', <Square />, 'R'], ['ellipse', 'Ellipse', <Circle />, 'O'], ['polygon', 'Polygon', <Triangle />], ['star', 'Star', <Star />], ['line', 'Line', <Minus />, 'L'], ['arrow', 'Arrow', <MoveUpRight />, 'Shift+L']]
const STATUS: Record<SaveStatus, [string, string]> = {
  saved: ['Saved', 'Every change is saved.'], saving: ['Saving', 'Saving your latest changes.'], unsaved: ['Saving', 'Your latest changes are about to be saved.'],
  offline: ['Offline', 'Changes are kept on this device and sync when you reconnect.'], error: ['Not saved', 'The last save failed. Trying again.'], viewing: ['View only', 'You can look around and comment, but not edit.'],
}
export function Toolbar() {
  const { tool, file, status, peers, zoom, leftOpen, rightOpen, showGrid, showRulers, snapGrid, snapObjects, pageReady } = useEditor()
  const go = useNavigate(), { dark, setTheme } = useTheme(), installed = usePwa((s) => s.installed)
  const edit = canEdit(), pick = (t: Tool) => set({ tool: t }), last = SHAPES.find((s) => s[0] === tool) ?? SHAPES[0]
  const T = ({ t, label, k, children }: { t: Tool; label: string; k?: string; children: ReactNode }) => <IconButton label={label} shortcut={k} active={tool === t} disabled={!pageReady} onClick={() => pick(t)}>{children}</IconButton>
  const main: MenuEntry[] = [
    { label: 'Back to files', icon: <ArrowLeft />, onSelect: () => go('/files') }, 'separator',
    { label: 'File', items: [{ label: 'Save version', shortcut: 'Mod+Alt+S', onSelect: () => set({ dialog: 'versions' }) }, { label: 'Export', onSelect: () => set({ dialog: 'export' }) }, 'separator', { label: 'Import document (.json)', disabled: !edit, onSelect: () => void A.pickFiles('.json,application/json').then(([f]) => f && A.importNative(f)) }, { label: 'Export document (.json)', onSelect: () => void A.exportNative() }] },
    { label: 'Edit', items: [{ label: 'Undo', shortcut: 'Mod+Z', disabled: !edit, onSelect: A.undo }, { label: 'Redo', shortcut: 'Mod+Shift+Z', disabled: !edit, onSelect: A.redo }, 'separator', { label: 'Duplicate', shortcut: 'Mod+D', disabled: !edit, onSelect: () => A.duplicateSelection() }, { label: 'Select all', shortcut: 'Mod+A', onSelect: A.selectAll }, { label: 'Delete', shortcut: 'Delete', disabled: !edit, onSelect: A.deleteSelection }] },
    { label: 'View', items: [{ label: 'Rulers', shortcut: 'Shift+R', checked: showRulers, onSelect: () => togglePref('showRulers') }, { label: 'Grid', shortcut: "Mod+'", checked: showGrid, onSelect: () => togglePref('showGrid') }, { label: 'Snap to grid', checked: snapGrid, onSelect: () => togglePref('snapGrid') }, { label: 'Smart guides', checked: snapObjects, onSelect: () => togglePref('snapObjects') }, 'separator', { label: 'Hide panels', shortcut: 'Mod+\\', onSelect: () => set((s) => ({ panels: !s.panels })) }, { label: 'Dark mode', checked: dark, onSelect: () => setTheme(dark ? 'light' : 'dark') }] },
    { label: 'Shared styles', onSelect: () => set({ dialog: 'styles' }) }, { label: 'Version history', onSelect: () => set({ dialog: 'versions' }) }, { label: 'Keyboard shortcuts', shortcut: '?', onSelect: () => set({ dialog: 'shortcuts' }) },
    { label: 'Install app', hidden: installed, onSelect: () => void install() },
  ]
  const [word, tip] = STATUS[status], here = peers.filter((p, i) => peers.findIndex((q) => q.userId === p.userId) === i)
  return <header className="app-toolbar flex h-12 shrink-0 items-center gap-1 border-b border-line bg-sidebar px-2">
    <Menu trigger={<Button variant="ghost" size="sm" aria-label="Main menu" className="h-8 gap-1 px-1.5"><Logo className="size-4" /><MenuIcon className="size-3.5" /></Button>} items={main} />
    <IconButton label={leftOpen ? 'Hide layers' : 'Show layers'} active={leftOpen} onClick={() => togglePref('leftOpen')}><PanelLeft /></IconButton>
    <div className="mx-1 h-5 w-px bg-line" />
    <div role="toolbar" aria-label="Tools" className="flex items-center gap-0.5">
      <T t="select" label="Select" k="V"><MousePointer2 /></T><T t="hand" label="Hand" k="H"><Hand /></T>
      {edit && <><T t="frame" label="Frame" k="F"><Frame /></T>
        <span className="flex"><T t={last[0]} label={last[1]} k={last[3]}>{last[2]}</T>
          <Menu trigger={<Button variant="ghost" size="iconSm" aria-label="More shapes" className="h-8 w-4"><ChevronDown className="!size-3" /></Button>} items={SHAPES.map(([t, label, icon, shortcut]) => ({ label, icon, shortcut, onSelect: () => pick(t) }))} /></span>
        <T t="pen" label="Pen" k="P"><PenTool /></T><T t="pencil" label="Pencil" k="Shift+P"><Pencil /></T><T t="text" label="Text" k="T"><Type /></T>
        <IconButton label="Insert image" shortcut="Mod+Shift+K" onClick={() => void A.pickFiles('image/png,image/jpeg,image/webp,image/gif,image/svg+xml', true).then((f) => A.insertImages(f))}><ImageIcon /></IconButton></>}
      <T t="comment" label="Comment" k="C"><MessageCircle /></T>
    </div>
    {edit && <div className="ml-1 flex items-center border-l border-line pl-1"><IconButton label="Undo" shortcut="Mod+Z" onClick={A.undo}><Undo2 /></IconButton><IconButton label="Redo" shortcut="Mod+Shift+Z" onClick={A.redo}><Redo2 /></IconButton></div>}
    <div className="flex min-w-0 flex-1 items-center justify-center gap-2 px-2 max-lg:justify-end">
      <span className="min-w-0 max-w-56 max-lg:hidden">{file && <TextInput label="File name" value={file.name} disabled={!edit} onCommit={(n) => void renameFile(n)} className="h-7 text-ellipsis bg-transparent text-center text-[13px] font-medium disabled:opacity-100" />}</span>
      <Tip label={tip}><span role="status" className="flex shrink-0 items-center gap-1.5 text-xs text-muted">{status === 'saving' || status === 'unsaved' ? <Spinner className="size-3" /> : status === 'offline' ? <CloudOff className="size-3.5" /> : status === 'error' ? <TriangleAlert className="size-3.5 text-warn" /> : null}{word}</span></Tip>
    </div>
    <div className="flex items-center gap-1">
      <div className="mr-1 flex -space-x-1.5" aria-label={`${here.length} here now`}>{here.slice(0, 4).map((p) => <Tip key={p.id} label={p.me ? `${p.name} (you)` : p.name}><button type="button" aria-label={p.me ? 'You' : `Go to ${p.name}`} className="rounded-full" onClick={() => session.follow(p.id)}><Avatar name={p.name} src={p.avatar} size={26} color={p.color} /></button></Tip>)}{here.length > 4 && <span className="grid size-[26px] place-items-center rounded-full border border-line bg-panel text-[10px]">+{here.length - 4}</span>}</div>
      <Menu align="end" trigger={<Button variant="ghost" size="sm" className="w-16 tabular-nums" aria-label="Zoom">{Math.round(zoom * 100)}%<ChevronDown className="!size-3" /></Button>} items={[{ label: 'Zoom in', shortcut: 'Mod+=', onSelect: () => session.engine?.zoomBy(1.25) }, { label: 'Zoom out', shortcut: 'Mod+-', onSelect: () => session.engine?.zoomBy(0.8) }, 'separator', { label: 'Zoom to fit', shortcut: 'Shift+1', onSelect: () => session.engine?.fit() }, { label: 'Zoom to selection', shortcut: 'Shift+2', onSelect: () => session.engine?.fitSelection() }, { label: '50%', onSelect: () => session.engine?.zoomTo(0.5) }, { label: '100%', shortcut: 'Shift+0', onSelect: () => session.engine?.zoomTo(1) }, { label: '200%', onSelect: () => session.engine?.zoomTo(2) }]} />
      <IconButton label="Present" shortcut="Mod+Enter" onClick={() => set({ present: {} })}><Play /></IconButton>
      <Button variant="primary" size="sm" onClick={() => set({ dialog: 'share' })}><Share2 /><span className="max-xl:sr-only">Share</span></Button>
      <IconButton label={rightOpen ? 'Hide properties' : 'Show properties'} active={rightOpen} onClick={() => togglePref('rightOpen')}><PanelRight /></IconButton>
    </div>
  </header>
}
