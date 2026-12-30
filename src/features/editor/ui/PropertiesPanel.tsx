import { AlignCenter, AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalSpaceAround, AlignJustify, AlignLeft, AlignRight, AlignStartHorizontal, AlignStartVertical, AlignVerticalSpaceAround, ArrowDown, ArrowRight, ArrowUpToLine, ArrowDownToLine, FlipHorizontal2, FlipVertical2, FoldVertical, Italic, Link2, Link2Off, Palette, Plus, RotateCw, Strikethrough, Underline, Unlink } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button, IconButton } from '@/components/ui/button'
import { Menu, Popover, Segmented, Select, Switch, Tabs, type Option } from '@/components/ui/overlay'
import { FONTS, weightsFor } from '@/lib/fonts'
import { cn, uid } from '@/lib/utils'
import { promptDialog } from '@/stores/ui'
import * as A from '../actions'
import { session } from '../collab/session'
import { normAngle, unionBounds, worldBounds } from '../model/geometry'
import { isVirtual, type AutoLayout, type ConstraintH, type ConstraintV, type DesignNode, type Effect, type Fill, type Interaction, type Patch, type Stroke, type StyleKind, type TransitionKind } from '../model/types'
import { styled } from '../render/text'
import { canEdit, ed, set, useEditor } from '../store'
import { AddButton, ColorField, EyeButton, FillEditor, Num, RemoveButton, Row, Section, Swatch, TextInput } from './controls'

const DEVICES: [string, number, number][] = [['Desktop', 1440, 1024], ['Laptop', 1280, 832], ['Tablet', 834, 1194], ['Tablet landscape', 1194, 834], ['Phone', 390, 844], ['Small phone', 360, 640], ['Social square', 1080, 1080], ['Social story', 1080, 1920], ['Slide 16:9', 1920, 1080], ['A4', 794, 1123]]
const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity']
const label = (s: string) => s[0].toUpperCase() + s.slice(1).replace(/-/g, ' ')
/** The shared value across a selection, or undefined when it varies. */
function same<T>(list: DesignNode[], get: (n: DesignNode) => T): T | undefined { const v = get(list[0]), k = JSON.stringify(v); return list.every((n) => JSON.stringify(get(n)) === k) ? v : undefined }

export function PropertiesPanel() {
  const tab = useEditor((s) => s.rightTab)
  return <aside aria-label="Properties" className="flex h-full flex-col bg-sidebar">
    <Tabs label="Right panel" value={tab} onChange={(v) => set({ rightTab: v as 'design' })} tabs={[{ value: 'design', label: 'Design' }, { value: 'prototype', label: 'Prototype' }]}>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin pb-8">{tab === 'design' ? <Design /> : <Prototype />}</div>
    </Tabs>
  </aside>
}

function Design() {
  useEditor((s) => s.props); useEditor((s) => s.selection)
  const tool = useEditor((s) => s.tool), edit = canEdit(), list = A.selected()
  if (tool === 'frame' && edit) return <Section title="Frame sizes"><div className="-mx-1">{DEVICES.map(([name, w, h]) => <button key={name} type="button" className="flex h-8 w-full items-center justify-between rounded-sm px-2 text-xs hover:bg-hover" onClick={() => addDevice(name, w, h)}><span>{name}</span><span className="tabular-nums text-muted">{w} × {h}</span></button>)}</div></Section>
  if (!list.length) return <PageProps edit={edit} />
  const n = list[0], one = list.length === 1, inner = list.some((x) => isVirtual(x.id))
  const texts = list.filter((x) => x.type === 'text'), paint = list.filter((x) => x.type !== 'group'), parent = one && !inner ? session.model.get(n.parentId ?? '') : undefined
  return <fieldset disabled={!edit} className="contents">
    <Section title={one ? n.name : `${list.length} layers`} action={edit && !inner ? <Menu align="end" trigger={<Button variant="ghost" size="sm" className="h-6 px-1.5 text-muted">Arrange</Button>} items={[{ label: 'Bring to front', shortcut: ']', onSelect: () => A.reorder('front') }, { label: 'Send to back', shortcut: '[', onSelect: () => A.reorder('back') }, 'separator', { label: 'Group', shortcut: 'Mod+G', onSelect: A.group }, { label: 'Create component', shortcut: 'Mod+Alt+K', onSelect: A.createComponent }]} /> : undefined}>
      {!inner && <AlignRow list={list} parent={!!n.parentId} />}
      <Geometry list={list} inner={inner} />
    </Section>
    {one && n.component && <VariantProps n={n} />}
    {one && n.type === 'instance' && <InstanceProps n={n} />}
    {one && inner && <InstanceProps n={session.model.get(n.id.split('/')[0])!} />}
    {one && !inner && n.type === 'frame' && <LayoutProps n={n} />}
    {parent?.layout ? <ChildSizing n={n} parent={parent} /> : one && parent && parent.type === 'frame' && <Constraints n={n} />}
    <Appearance list={list} inner={inner} />
    {texts.length === list.length && <Typography list={texts} />}
    {paint.length > 0 && !paint.every((x) => x.type === 'line' || x.type === 'arrow') && <Fills list={paint} />}
    {paint.length > 0 && <StrokeProps list={paint} />}
    <Effects list={list} />
    <Section title="Export" action={<Button variant="ghost" size="sm" className="h-6 px-1.5 text-muted" onClick={() => set({ dialog: 'export' })}>Choose format</Button>} />
  </fieldset>
}
function addDevice(name: string, w: number, h: number) {
  const m = session.model, roots = m.children(null), b = roots.length ? unionBounds(m, roots) : null, c = session.engine!.center()
  const n = A.createNode(m, 'frame', { name, w, h, x: b ? Math.round(b.x + b.w + 80) : Math.round(c.x - w / 2), y: b ? Math.round(b.y) : Math.round(c.y - h / 2) })
  m.undo.stopCapturing(); m.insert([n]); set({ selection: [n.id], tool: 'select' }); session.engine!.fitSelection()
}
function PageProps({ edit }: { edit: boolean }) {
  useEditor((s) => s.lib)
  const bg = session.model.background, styles = [...session.lib.styles.values()]
  return <><Section title="Page" action={bg && edit ? <RemoveButton label="Use the default background" onClick={() => session.model.setBackground(undefined)} /> : edit ? <AddButton label="Set a background colour" onClick={() => session.model.setBackground('#e4e4e7')} /> : undefined}>
    {bg ? <ColorField label="Page background" color={bg} opacity={1} disabled={!edit} onChange={(c) => session.model.setBackground(c)} /> : <p className="text-xs text-muted">The background follows the app theme.</p>}</Section>
    <Section title="Shared styles" action={<Button variant="ghost" size="sm" className="h-6 px-1.5 text-muted" onClick={() => set({ dialog: 'styles' })}>Manage</Button>}>{styles.length ? <ul className="space-y-1">{styles.slice(0, 12).map((s) => <li key={s.key} className="flex h-6 items-center gap-2 text-xs">{s.kind === 'color' && s.value.fills?.[0] ? <Swatch f={s.value.fills[0]} /> : <span className="w-4 text-center text-[10px] text-muted">{s.kind === 'text' ? 'Aa' : s.kind === 'effect' ? 'Fx' : '#'}</span>}<span className="truncate">{s.name}</span></li>)}</ul> : <p className="text-xs text-muted">Save a fill, text style or effect to reuse it across this file.</p>}</Section>
    <Section title="Export" action={<Button variant="ghost" size="sm" className="h-6 px-1.5 text-muted" onClick={() => set({ dialog: 'export' })}>Export page</Button>} /></>
}
function AlignRow({ list, parent }: { list: DesignNode[]; parent: boolean }) {
  const off = list.length < 2 && !parent
  const B = ({ label, fn, children, disabled = off }: { label: string; fn(): void; children: ReactNode; disabled?: boolean }) => <IconButton size="iconSm" label={label} disabled={disabled} onClick={fn}>{children}</IconButton>
  return <div className="-mx-1 flex justify-between"><B label="Align left" fn={() => A.align('left')}><AlignStartVertical /></B><B label="Align horizontal centres" fn={() => A.align('hcenter')}><AlignCenterVertical /></B><B label="Align right" fn={() => A.align('right')}><AlignEndVertical /></B><B label="Align top" fn={() => A.align('top')}><AlignStartHorizontal /></B><B label="Align vertical centres" fn={() => A.align('vcenter')}><AlignCenterHorizontal /></B><B label="Align bottom" fn={() => A.align('bottom')}><AlignEndHorizontal /></B><B label="Space evenly across" disabled={list.length < 3} fn={() => A.distribute('x')}><AlignHorizontalSpaceAround /></B><B label="Space evenly down" disabled={list.length < 3} fn={() => A.distribute('y')}><AlignVerticalSpaceAround /></B></div>
}
function Geometry({ list, inner }: { list: DesignNode[]; inner: boolean }) {
  const m = session.model, line = list.every((n) => n.type === 'line' || n.type === 'arrow'), locked = same(list, (n) => !!n.lockAspect)
  const size = (axis: 'w' | 'h', v: number) => m.transact(() => list.forEach((n) => {
    const k = v / (n[axis] || 1), keep = n.lockAspect && n[axis] > 0
    A.applySize(m, n.id, axis === 'w' ? v : keep ? n.w * k : undefined, axis === 'h' ? v : keep ? n.h * k : undefined)
  }))
  const auto = list.some((n) => m.get(n.parentId ?? '')?.layout)
  return <>
    <Row><Num label="X position" icon="X" value={same(list, (n) => n.x)} disabled={inner || auto} onChange={(x) => A.patchSelection({ x })} /><Num label="Y position" icon="Y" value={same(list, (n) => n.y)} disabled={inner || auto} onChange={(y) => A.patchSelection({ y })} /></Row>
    <div className="flex items-center gap-1"><Row className="min-w-0 flex-1"><Num label="Width" icon="W" min={line ? 0 : 1} value={same(list, (n) => n.w)} disabled={inner} onChange={(v) => size('w', v)} /><Num label="Height" icon="H" min={1} value={same(list, (n) => n.h)} disabled={inner || line} onChange={(v) => size('h', v)} /></Row>
      <IconButton size="iconSm" label={locked ? 'Unlock proportions' : 'Lock proportions'} active={!!locked} disabled={inner || line} onClick={() => A.patchSelection({ lockAspect: !locked })}>{locked ? <Link2 /> : <Link2Off />}</IconButton></div>
    <Row><Num label="Rotation" icon={<RotateCw />} suffix="°" value={same(list, (n) => n.rotation)} disabled={inner} onChange={(r) => A.patchSelection({ rotation: normAngle(r) })} />
      <div className="flex"><IconButton size="iconSm" label="Flip horizontal" shortcut="Shift+H" disabled={inner} onClick={() => A.flip('x')}><FlipHorizontal2 /></IconButton><IconButton size="iconSm" label="Flip vertical" shortcut="Shift+V" disabled={inner} onClick={() => A.flip('y')}><FlipVertical2 /></IconButton></div></Row>
  </>
}
function Appearance({ list, inner }: { list: DesignNode[]; inner: boolean }) {
  const n = list[0], round = list.every((x) => ['rect', 'frame', 'instance', 'polygon', 'star'].includes(x.type)), corners = list.every((x) => ['rect', 'frame', 'instance'].includes(x.type)), radii = same(list, (x) => x.radii ?? null)
  const token = session.lib.style(same(list, (x) => x.radiusToken ?? null))
  return <Section title="Appearance" action={round ? <StyleMenu kind="number" list={list} value={() => ({ number: n.radius ?? 0 })} /> : undefined}>
    <Row><Num label="Opacity" icon="%" value={mul100(same(list, (x) => x.opacity ?? 1))} min={0} max={100} digits={0} onChange={(v) => A.patchSelection({ opacity: v / 100 })} />
      <Select compact label="Blend mode" value={same(list, (x) => (x.blend === 'source-over' || !x.blend ? 'normal' : x.blend))} placeholder="Mixed" onChange={(b) => A.patchSelection({ blend: (b === 'normal' ? 'source-over' : b) as GlobalCompositeOperation })} options={BLENDS.map((b) => ({ value: b, label: label(b) }))} /></Row>
    {round && (token ? <p className="flex items-center justify-between text-xs"><span>Corner radius: {token.name}</span><span className="text-muted">{token.value.number}px</span></p> :
      <><div className="flex gap-2"><Num label="Corner radius" icon="⌒" className="flex-1" min={0} value={radii ? undefined : same(list, (x) => x.radius ?? 0)} onChange={(radius) => A.patchSelection({ radius, radii: null })} />{corners && <Button size="sm" variant="ghost" className="text-muted" aria-pressed={!!radii} onClick={() => A.patchSelection((x) => ({ radii: radii ? null : [x.radius ?? 0, x.radius ?? 0, x.radius ?? 0, x.radius ?? 0] }))}>{radii ? 'One value' : 'Each corner'}</Button>}</div>
        {radii && <div className="grid grid-cols-4 gap-1">{(['Top left', 'Top right', 'Bottom right', 'Bottom left'] as const).map((c, i) => <Num key={c} label={`${c} radius`} icon={['⌜', '⌝', '⌟', '⌞'][i]} min={0} value={radii[i]} onChange={(v) => A.patchSelection((x) => { const r = [...(x.radii ?? [0, 0, 0, 0])] as [number, number, number, number]; r[i] = v; return { radii: r } })} />)}</div>}</>)}
    {list.every((x) => x.type === 'polygon' || x.type === 'star') && <Row><Num label={n.type === 'star' ? 'Points' : 'Sides'} icon="#" min={3} max={60} digits={0} value={same(list, (x) => x.sides ?? 3)} onChange={(sides) => A.patchSelection((x) => ({ sides, ...(x.name === 'Triangle' && sides !== 3 ? { name: 'Polygon' } : {}) }))} />{list.every((x) => x.type === 'star') && <Num label="Inner radius" icon="%" min={5} max={95} digits={0} value={mul100(same(list, (x) => x.starRatio ?? 0.4))} onChange={(v) => A.patchSelection({ starRatio: v / 100 })} />}</Row>}
    {list.every((x) => x.type === 'frame') && <Switch label="Clip content" checked={same(list, (x) => x.clip !== false) ?? false} onChange={(clip) => A.patchSelection({ clip })} />}
    {list.length === 1 && !inner && n.parentId && <Switch label="Use as mask" checked={!!n.isMask} onChange={(isMask) => A.patchSelection({ isMask })} />}
  </Section>
}
const mul100 = (v: number | undefined) => (v === undefined ? undefined : v * 100)

// ---------------------------------------------------------------- shared styles
const LINK = { color: 'fillStyle', text: 'textStyle', effect: 'effectStyle', number: 'radiusToken' } as const
function StyleMenu({ kind, list, value }: { kind: StyleKind; list: DesignNode[]; value(): Parameters<typeof A.createStyle>[2] }) {
  const current = same(list, (n) => n[LINK[kind]] ?? null), all = [...session.lib.styles.values()].filter((s) => s.kind === kind)
  if (!canEdit()) return null
  return <Menu align="end" trigger={<IconButton size="iconSm" label={kind === 'number' ? 'Radius tokens' : 'Shared styles'} active={!!current}><Palette /></IconButton>} items={[...all.map((s) => ({ label: s.name, checked: s.key === current, onSelect: () => A.patchSelection({ ...A.styleLink(kind, s.key), ...(kind === 'text' ? s.value.text : {}) }) })), all.length > 0 && 'separator' as const,
    { label: kind === 'number' ? 'Save radius as a token' : 'Save as shared style', onSelect: async () => { const v = value(), name = await promptDialog({ title: kind === 'number' ? 'New number token' : 'New shared style', label: 'Name', value: '', confirm: 'Save' }); if (name) await A.createStyle(kind, name, v) } }, { label: 'Unlink', icon: <Unlink />, hidden: !current, onSelect: () => A.detachStyle(kind) }]} />
}
function Linked({ kind, k }: { kind: StyleKind; k: string }) { const s = session.lib.style(k); return s ? <div className="flex h-7 items-center gap-2 rounded-sm bg-bg px-2 text-xs">{s.value.fills?.[0] && <Swatch f={s.value.fills[0]} />}<span className="min-w-0 flex-1 truncate">{s.name}</span><IconButton size="iconSm" label="Unlink style" onClick={() => A.detachStyle(kind)}><Unlink /></IconButton></div> : null }

function Fills({ list }: { list: DesignNode[] }) {
  const link = same(list, (n) => n.fillStyle ?? null), fills = same(list, (n) => n.fills ?? []), text = list.every((n) => n.type === 'text')
  const put = (f: Fill[]) => A.patchSelection({ fills: f })
  return <Section title={text ? 'Text colour' : 'Fill'} action={<><StyleMenu kind="color" list={list} value={() => ({ fills: styled(list[0], session.lib).fills ?? [] })} />{!link && canEdit() && !(text && fills?.length) && <AddButton label="Add fill" onClick={() => A.patchSelection((n) => ({ fills: [...(n.fills ?? []), { type: 'solid', color: '#a1a1aa', opacity: 1 }] }))} />}</>}>
    {link && session.lib.style(link) ? <Linked kind="color" k={link} /> : fills === undefined ? <p className="text-xs text-muted">Mixed fills. Add one to replace or stack.</p> : [...fills].map((f, i) => [f, i] as const).reverse().map(([f, i]) => <div key={i} className="flex items-center gap-1">
      <Popover side="left" align="start" trigger={<button type="button" aria-label="Edit fill" className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-sm bg-bg px-1.5 text-left text-xs hover:bg-hover"><Swatch f={f} /><span className={cn('flex-1 truncate tabular-nums', f.type === 'solid' && 'uppercase')}>{f.type === 'solid' ? f.color.slice(1) : label(f.type)}</span><span className="tabular-nums text-muted">{Math.round(f.opacity * 100)}%</span></button>}>
        <FillEditor fill={f} noImage={text} onChange={(v) => put((A.selected()[0]?.fills ?? fills).map((x, k) => (k === i ? v : x)))} /></Popover>
      {canEdit() && <><EyeButton label="fill" on={f.visible !== false} onClick={() => put(fills.map((x, k) => (k === i ? { ...x, visible: x.visible === false } : x)))} /><RemoveButton label="Remove fill" onClick={() => put(fills.filter((_, k) => k !== i))} /></>}
    </div>)}
    {list.length === 1 && !link && fills?.some((f) => f.type === 'image') && <Button size="sm" className="w-full" onClick={() => set({ crop: list[0].id })}>Crop image</Button>}
  </Section>
}
function StrokeProps({ list }: { list: DesignNode[] }) {
  const s = same(list, (n) => n.stroke ?? null), put = (p: Partial<Stroke>) => A.patchSelection((n) => ({ stroke: { color: '#18181b', opacity: 1, width: 1, align: 'inside', ...n.stroke, ...p } })), text = list.every((n) => n.type === 'text'), line = list.every((n) => n.type === 'line' || n.type === 'arrow')
  return <Section title="Stroke" action={canEdit() ? s === null ? <AddButton label="Add stroke" onClick={() => put(text ? { align: 'center' } : {})} /> : !line && <RemoveButton label="Remove stroke" onClick={() => A.patchSelection({ stroke: null })} /> : undefined}>
    {s === undefined ? <p className="text-xs text-muted">Mixed strokes.</p> : s && <><ColorField label="Stroke colour" color={s.color} opacity={s.opacity} onChange={(color, opacity) => put({ color, opacity })} />
      <Row><Num label="Stroke width" icon="≡" min={0} value={s.width} step={0.5} onChange={(width) => put({ width })} /><Num label="Dash length" icon="┄" min={0} value={s.dash ?? 0} onChange={(dash) => put({ dash })} /></Row>
      {!text && !line && <Segmented label="Stroke position" value={s.align} onChange={(align) => put({ align })} options={[{ value: 'inside', label: 'Inside' }, { value: 'center', label: 'Centre' }, { value: 'outside', label: 'Outside' }]} />}</>}
  </Section>
}
const EFFECT = { 'drop-shadow': 'Drop shadow', 'inner-shadow': 'Inner shadow', 'layer-blur': 'Layer blur' }
function Effects({ list }: { list: DesignNode[] }) {
  const link = same(list, (n) => n.effectStyle ?? null), fx = same(list, (n) => n.effects ?? []), put = (e: Effect[]) => A.patchSelection({ effects: e })
  const make = (t: Effect['type']): Effect => t === 'layer-blur' ? { type: t, blur: 8 } : { type: t, x: 0, y: t === 'drop-shadow' ? 4 : 2, blur: t === 'drop-shadow' ? 12 : 6, spread: 0, color: '#000000', opacity: 0.2 }
  return <Section title="Effects" action={<><StyleMenu kind="effect" list={list} value={() => ({ effects: styled(list[0], session.lib).effects ?? [] })} />{!link && canEdit() && <Menu align="end" trigger={<Button variant="ghost" size="iconSm" aria-label="Add effect" className="text-muted"><Plus /></Button>} items={(Object.keys(EFFECT) as Effect['type'][]).map((t) => ({ label: EFFECT[t], onSelect: () => A.patchSelection((n) => ({ effects: [...(n.effects ?? []), make(t)] })) }))} />}</>}>
    {link && session.lib.style(link) ? <Linked kind="effect" k={link} /> : fx === undefined ? <p className="text-xs text-muted">Mixed effects.</p> : fx.map((e, i) => { const set1 = (p: Partial<Effect>) => put(fx.map((x, k) => (k === i ? ({ ...x, ...p } as Effect) : x)))
      return <div key={i} className="space-y-2"><div className="flex items-center gap-1"><Select compact label="Effect type" value={e.type} onChange={(t) => put(fx.map((x, k) => (k === i ? { ...make(t), visible: x.visible } : x)))} options={Object.entries(EFFECT).map(([value, l]) => ({ value: value as Effect['type'], label: l }))} /><EyeButton label="effect" on={e.visible !== false} onClick={() => set1({ visible: e.visible === false })} /><RemoveButton label="Remove effect" onClick={() => put(fx.filter((_, k) => k !== i))} /></div>
        {e.type === 'layer-blur' ? <Num label="Blur amount" icon="B" min={0} max={400} value={e.blur} onChange={(blur) => set1({ blur })} /> : <><Row><Num label="Offset X" icon="X" value={e.x} onChange={(x) => set1({ x })} /><Num label="Offset Y" icon="Y" value={e.y} onChange={(y) => set1({ y })} /><Num label="Blur" icon="B" min={0} value={e.blur} onChange={(blur) => set1({ blur })} /><Num label="Spread" icon="S" value={e.spread} onChange={(spread) => set1({ spread })} /></Row><ColorField label="Shadow colour" color={e.color} opacity={e.opacity} onChange={(color, opacity) => set1({ color, opacity })} /></>}</div> })}
  </Section>
}

function Typography({ list }: { list: DesignNode[] }) {
  const link = same(list, (n) => n.textStyle ?? null), s = list.map((n) => styled(n, session.lib)), v = <K extends keyof DesignNode>(k: K) => same(s, (n) => n[k])
  const fam = v('fontFamily') ?? 'Inter', put = (p: Patch) => A.patchSelection(p)
  return <Section title="Text" action={<StyleMenu kind="text" list={list} value={() => { const n = s[0]; return { text: { fontFamily: n.fontFamily, fontSize: n.fontSize, fontWeight: n.fontWeight, italic: !!n.italic, letterSpacing: n.letterSpacing, lineHeight: n.lineHeight } } }} />}>
    {link && session.lib.style(link) ? <Linked kind="text" k={link} /> : <>
      <Select compact label="Font" value={v('fontFamily')} placeholder="Mixed" onChange={(fontFamily) => { const w = weightsFor(fontFamily); A.patchSelection((n) => ({ fontFamily, ...(w.some(([x]) => x === n.fontWeight) ? {} : { fontWeight: 400 }) })) }} options={FONTS.map((f) => ({ value: f, label: f }))} />
      <Row><Select compact label="Weight" value={v('fontWeight') === undefined ? undefined : String(v('fontWeight'))} placeholder="Mixed" onChange={(w) => put({ fontWeight: Number(w) })} options={weightsFor(fam).map(([w, l]): Option => ({ value: String(w), label: l }))} /><Num label="Font size" icon="T" min={1} max={2000} value={v('fontSize')} onChange={(fontSize) => put({ fontSize })} /></Row>
      <Row><Num label="Line height" icon="↕" min={0.5} max={5} step={0.05} value={v('lineHeight')} onChange={(lineHeight) => put({ lineHeight })} /><Num label="Letter spacing" icon="↔" step={0.1} value={v('letterSpacing')} onChange={(letterSpacing) => put({ letterSpacing })} /></Row></>}
    <Segmented label="Text alignment" value={v('textAlign')} onChange={(textAlign) => put({ textAlign })} options={[{ value: 'left', label: 'Left', icon: <AlignLeft /> }, { value: 'center', label: 'Centre', icon: <AlignCenter /> }, { value: 'right', label: 'Right', icon: <AlignRight /> }, { value: 'justify', label: 'Justify', icon: <AlignJustify /> }]} />
    <div className="flex gap-2"><Segmented label="Text box" value={same(list, (n) => n.textResize ?? 'auto')} onChange={(textResize) => put({ textResize })} options={[{ value: 'auto', label: 'Auto width' }, { value: 'height', label: 'Wrap' }, { value: 'fixed', label: 'Fixed' }]} /></div>
    <div className="flex justify-between"><span className="flex">{([['italic', 'Italic', <Italic />], ['underline', 'Underline', <Underline />], ['strike', 'Strikethrough', <Strikethrough />]] as const).map(([k, l, icon]) => <IconButton key={k} size="iconSm" label={l} active={!!v(k)} onClick={() => put({ [k]: !v(k), ...(k === 'italic' && link ? { textStyle: null } : {}) })}>{icon}</IconButton>)}</span>
      {list.every((n) => n.textResize === 'fixed') && <span className="flex">{([['top', 'Align top', <ArrowUpToLine />], ['middle', 'Align middle', <FoldVertical />], ['bottom', 'Align bottom', <ArrowDownToLine />]] as const).map(([k, l, icon]) => <IconButton key={k} size="iconSm" label={l} active={(v('textAlignV') ?? 'top') === k} onClick={() => put({ textAlignV: k })}>{icon}</IconButton>)}</span>}</div>
  </Section>
}

// ---------------------------------------------------------------- layout
function LayoutProps({ n }: { n: DesignNode }) {
  const l = n.layout, m = session.model, put = (p: Partial<AutoLayout>) => m.update({ [n.id]: { layout: { ...l!, ...p } } })
  const gaps = [...session.lib.styles.values()].filter((s) => s.kind === 'number'), token = session.lib.style(n.gapToken)
  const add = () => { const kids = m.children(n.id).map((c) => worldBounds(m, c)), wide = kids.length > 1 && unionBounds(m, m.children(n.id)).w > unionBounds(m, m.children(n.id)).h; m.update({ [n.id]: { layout: { ...A.defaultLayout(wide || kids.length < 2 ? 'horizontal' : 'vertical'), hugW: false, hugH: false } } }) }
  return <Section title="Auto layout" action={canEdit() ? l ? <RemoveButton label="Remove auto layout" onClick={() => m.update({ [n.id]: { layout: null } })} /> : <AddButton label="Add auto layout" onClick={add} /> : undefined}>
    {l && <><Segmented label="Direction" value={l.mode} onChange={(mode) => put({ mode })} options={[{ value: 'horizontal', label: 'Horizontal', icon: <ArrowRight /> }, { value: 'vertical', label: 'Vertical', icon: <ArrowDown /> }]} />
      <Row><Num label="Gap between items" icon="⋯" value={l.gap} disabled={!!token} onChange={(gap) => put({ gap })} /><Select compact label="Gap token" value={n.gapToken ?? 'none'} onChange={(k) => { const s = gaps.find((g) => g.key === k); m.update({ [n.id]: { gapToken: s ? s.key : null, ...(s ? { layout: { ...l, gap: s.value.number ?? 0 } } : {}) } }) }} options={[{ value: 'none', label: 'No token' }, ...gaps.map((g) => ({ value: g.key, label: g.name }))]} /></Row>
      <div className="grid grid-cols-4 gap-1">{([['padL', 'Left padding', '←'], ['padT', 'Top padding', '↑'], ['padR', 'Right padding', '→'], ['padB', 'Bottom padding', '↓']] as const).map(([k, lab, icon]) => <Num key={k} label={lab} icon={icon} min={0} value={l[k]} onChange={(v) => put({ [k]: v })} />)}</div>
      <Row><Select compact label="Distribute items" value={l.justify} onChange={(justify) => put({ justify })} options={[{ value: 'start', label: 'Pack at start' }, { value: 'center', label: 'Pack in centre' }, { value: 'end', label: 'Pack at end' }, { value: 'between', label: 'Space between' }]} /><Select compact label="Align items" value={l.align} onChange={(align) => put({ align })} options={[{ value: 'start', label: 'Align start' }, { value: 'center', label: 'Align centre' }, { value: 'end', label: 'Align end' }]} /></Row>
      <Row><Select compact label="Frame width" value={l.hugW ? 'hug' : 'fixed'} onChange={(v) => put({ hugW: v === 'hug' })} options={[{ value: 'fixed', label: 'Fixed width' }, { value: 'hug', label: 'Hug width' }]} /><Select compact label="Frame height" value={l.hugH ? 'hug' : 'fixed'} onChange={(v) => put({ hugH: v === 'hug' })} options={[{ value: 'fixed', label: 'Fixed height' }, { value: 'hug', label: 'Hug height' }]} /></Row></>}
  </Section>
}
function ChildSizing({ n, parent }: { n: DesignNode; parent: DesignNode }) {
  const put = (axis: 'fillW' | 'fillH', on: boolean) => session.model.update({ [n.id]: { [axis]: on, ...(on && n.type === 'text' && axis === 'fillW' && (n.textResize ?? 'auto') === 'auto' ? { textResize: 'height' } : {}), ...(on && n.layout ? { layout: { ...n.layout, ...(axis === 'fillW' ? { hugW: false } : { hugH: false }) } } : {}) } })
  return <Section title="Sizing in layout"><Row><Select compact label="Width sizing" value={n.fillW ? 'fill' : 'fixed'} onChange={(v) => put('fillW', v === 'fill')} options={[{ value: 'fixed', label: 'Own width' }, { value: 'fill', label: 'Fill width' }]} /><Select compact label="Height sizing" value={n.fillH ? 'fill' : 'fixed'} onChange={(v) => put('fillH', v === 'fill')} options={[{ value: 'fixed', label: 'Own height' }, { value: 'fill', label: 'Fill height' }]} /></Row>
    {((n.fillW && parent.layout!.hugW) || (n.fillH && parent.layout!.hugH)) && <p className="text-xs text-muted">Filling needs the parent frame to have a fixed size in that direction.</p>}</Section>
}
function Constraints({ n }: { n: DesignNode }) {
  return <Section title="Constraints"><Row>
    <Select<ConstraintH> compact label="Horizontal constraint" value={n.constraintH ?? 'left'} onChange={(constraintH) => A.patchSelection({ constraintH })} options={[{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }, { value: 'both', label: 'Left and right' }, { value: 'center', label: 'Centre' }, { value: 'scale', label: 'Scale' }]} />
    <Select<ConstraintV> compact label="Vertical constraint" value={n.constraintV ?? 'top'} onChange={(constraintV) => A.patchSelection({ constraintV })} options={[{ value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' }, { value: 'both', label: 'Top and bottom' }, { value: 'center', label: 'Centre' }, { value: 'scale', label: 'Scale' }]} /></Row></Section>
}

// ---------------------------------------------------------------- components
function VariantProps({ n }: { n: DesignNode }) {
  const c = n.component!, set1 = c.setKey
  return <Section title="Component" action={canEdit() ? <Button variant="ghost" size="sm" className="h-6 px-1.5 text-muted" onClick={() => A.addVariant(n.id)}>Add variant</Button> : undefined}>
    {set1 && c.props && <>{Object.entries(c.props).map(([k, v]) => <Row key={k}><TextInput label="Property name" value={k} onCommit={(to) => A.renameVariantProp(set1, k, to)} /><TextInput label={`${k} value`} value={v} onCommit={(x) => A.setVariantProp(n.id, k, x)} /></Row>)}{canEdit() && <Button variant="ghost" size="sm" className="text-muted" onClick={() => A.addVariantProp(set1)}>Add property</Button>}</>}
    {canEdit() && <Button size="sm" className="w-full" onClick={() => A.placeInstanceOf(n.id)}>Place an instance</Button>}</Section>
}
function InstanceProps({ n }: { n: DesignNode }) {
  const def = session.lib.component(n.componentKey ?? '', n.componentFile), options = def?.setKey ? (n.componentFile && n.componentFile !== session.fileId ? [def] : A.variantsOf(def.setKey)) : []
  const changed = Object.values(session.model.raw(n.id)?.overrides ?? {}).some((o) => Object.keys(o).length), inner = isVirtual(n.id)
  return <Section title="Instance" action={<Button variant="ghost" size="sm" className="h-6 px-1.5 text-muted" onClick={() => A.goToMain(n.id)}>Go to main</Button>}>
    {!def && <p className="text-xs text-muted">The main component is not available. It may have been deleted, or you may not have access to its file.</p>}
    {def?.setKey && Object.entries(def.props).map(([k, v]) => <div key={k} className="grid grid-cols-[1fr_1.4fr] items-center gap-2 text-xs"><span className="truncate text-muted">{k}</span><Select compact label={k} disabled={!canEdit() || inner} value={v} onChange={(x) => A.switchVariant(n.id, options as never, k, x)} options={[...new Set(options.map((o) => o.props[k]).filter(Boolean))].map((x) => ({ value: x, label: x }))} /></div>)}
    {canEdit() && !inner && <Row><Button size="sm" disabled={!changed} onClick={A.resetOverrides}>Reset changes</Button><Button size="sm" onClick={() => { set({ selection: [n.id] }); A.detachInstance() }}>Detach</Button></Row>}</Section>
}

// ---------------------------------------------------------------- prototype
const TRANSITIONS: Option<TransitionKind>[] = [{ value: 'instant', label: 'Instant' }, { value: 'dissolve', label: 'Dissolve' }, { value: 'slide-left', label: 'Slide left' }, { value: 'slide-right', label: 'Slide right' }, { value: 'slide-up', label: 'Slide up' }, { value: 'slide-down', label: 'Slide down' }]
function Prototype() {
  useEditor((s) => s.props); useEditor((s) => s.selection)
  const n = A.selected()[0], m = session.model, frames = m.children(null).map((id) => m.get(id)!).filter((f) => f.type === 'frame'), edit = canEdit()
  const top = n ? (() => { let x: DesignNode | undefined = n; while (x?.parentId) x = m.get(x.parentId); return x?.type === 'frame' ? x.id : undefined })() : undefined
  const play = <Button size="sm" className="w-full" disabled={!frames.length} onClick={() => set({ present: { start: top } })}>Preview{top ? ' from this frame' : ''}</Button>
  if (!n || ed().selection.length > 1) return <Section title="Prototype"><p className="text-xs text-muted">{frames.length ? 'Select a layer, then drag the round handle on its right edge to the frame it should open.' : 'Add a frame for each screen, then link them.'}</p>{play}</Section>
  const list = n.interactions ?? [], put = (v: Interaction[]) => m.update({ [n.id]: { interactions: v } }), set1 = (id: string, p: Partial<Interaction>) => put(list.map((i) => (i.id === id ? { ...i, ...p } : i)))
  return <><Section title="Interactions" action={edit ? <AddButton label="Add interaction" onClick={() => { const t = frames.find((f) => f.id !== top); put([...list, { id: uid(), trigger: 'click', action: t ? 'navigate' : 'back', target: t?.id, transition: 'dissolve', duration: 300 }]) }} /> : undefined}>
    {!list.length && <p className="text-xs text-muted">Nothing happens when people use this layer. Add an interaction, or drag its round handle to a frame.</p>}
    {list.map((i) => <fieldset key={i.id} disabled={!edit} className="space-y-2 rounded-md border border-line p-2"><div className="flex items-center gap-1"><Select compact label="Trigger" value={i.trigger} onChange={(trigger) => set1(i.id, { trigger, ...(trigger === 'delay' ? { delay: i.delay ?? 1000 } : {}) })} options={[{ value: 'click', label: 'On click' }, { value: 'hover', label: 'On hover' }, { value: 'delay', label: 'After delay' }]} />{edit && <RemoveButton label="Remove interaction" onClick={() => put(list.filter((x) => x.id !== i.id))} />}</div>
      {i.trigger === 'delay' && <><Num label="Delay in milliseconds" icon="ms" min={0} max={60000} step={100} digits={0} value={i.delay ?? 1000} onChange={(delay) => set1(i.id, { delay })} />{n.parentId && <p className="text-xs text-muted">Runs when this layer's screen opens.</p>}</>}
      <Select compact label="Action" value={i.action} onChange={(action) => set1(i.id, { action, ...(action === 'close' || action === 'back' ? { target: undefined } : { target: i.target ?? frames.find((f) => f.id !== top)?.id }) })} options={[{ value: 'navigate', label: 'Go to frame' }, { value: 'overlay', label: 'Open as overlay' }, { value: 'close', label: 'Close overlay' }, { value: 'back', label: 'Go back' }]} />
      {(i.action === 'navigate' || i.action === 'overlay') && <Select compact label="Target frame" placeholder="Choose a frame" value={frames.some((f) => f.id === i.target) ? i.target : undefined} onChange={(target) => set1(i.id, { target })} options={frames.filter((f) => f.id !== top || f.id === i.target).map((f) => ({ value: f.id, label: f.name }))} />}
      <Row><Select compact label="Transition" value={i.transition} onChange={(transition) => set1(i.id, { transition })} options={TRANSITIONS} /><Num label="Duration in milliseconds" icon="ms" min={0} max={10000} step={50} digits={0} disabled={i.transition === 'instant'} value={i.duration} onChange={(duration) => set1(i.id, { duration })} /></Row></fieldset>)}
  </Section><Section title="Preview">{play}</Section></>
}
