// shadcn-style wrappers around Radix primitives, sharing one surface style.
import { Check, ChevronDown, ChevronRight, X } from 'lucide-react'
import {
  ContextMenu as CM, Dialog as D, DropdownMenu as DM, Popover as P, Select as S, Switch as Sw, Tabs as T, Tooltip as TT,
} from 'radix-ui'
import type { ComponentProps, ReactNode } from 'react'
import { cn, kbd } from '@/lib/utils'

const surface = 'z-50 rounded-lg border border-line bg-panel text-fg shadow-pop outline-none'
const item = 'relative flex h-7 cursor-default select-none items-center gap-2 rounded-sm px-2 text-xs outline-none data-[disabled]:pointer-events-none data-[highlighted]:bg-hover data-[disabled]:opacity-45 [&_svg]:size-3.5 [&_svg]:text-muted'

export function Tip({ label, shortcut, side = 'bottom', children }: { label: string; shortcut?: string; side?: 'top' | 'bottom' | 'left' | 'right'; children: ReactNode }) {
  return <TT.Root>
    <TT.Trigger asChild>{children}</TT.Trigger>
    <TT.Portal><TT.Content side={side} sideOffset={6} collisionPadding={8} className="z-[60] flex items-center gap-2 rounded-sm border border-line bg-panel px-2 py-1 text-xs text-fg shadow-pop">
      {label}{shortcut && <kbd className="font-sans text-muted">{kbd(shortcut)}</kbd>}
    </TT.Content></TT.Portal>
  </TT.Root>
}
export const TipProvider = TT.Provider

export function Dialog({ open, onClose, title, description, children, wide, className }: { open: boolean; onClose(): void; title: string; description?: string; children: ReactNode; wide?: boolean; className?: string }) {
  return <D.Root open={open} onOpenChange={(o) => !o && onClose()}>
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-50 bg-black/45" />
      <D.Content {...(description ? {} : { 'aria-describedby': undefined })} className={cn(surface, 'fixed left-1/2 top-1/2 max-h-[min(88dvh,760px)] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto scroll-thin p-5', wide ? 'max-w-3xl' : 'max-w-md', className)}>
        <div className="mb-4 pr-8">
          <D.Title className="text-base font-medium">{title}</D.Title>
          {description && <D.Description className="mt-1 text-sm text-muted">{description}</D.Description>}
        </div>
        {children}
        <D.Close aria-label="Close" className="absolute right-3 top-3 grid size-8 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg"><X className="size-4" /></D.Close>
      </D.Content>
    </D.Portal>
  </D.Root>
}

export type MenuEntry =
  | { label: string; icon?: ReactNode; shortcut?: string; onSelect?(): void; disabled?: boolean; danger?: boolean; checked?: boolean; items?: MenuEntry[]; hidden?: boolean }
  | 'separator' | null | false | undefined

function entries(list: MenuEntry[], K: typeof DM | typeof CM): ReactNode {
  const shown = list.filter((e) => e && !(typeof e === 'object' && e.hidden)) as Exclude<MenuEntry, null | false | undefined>[]
  return shown.map((e, i) => {
    if (e === 'separator') return i && i < shown.length - 1 && shown[i - 1] !== 'separator' ? <K.Separator key={i} className="mx-1 my-1 h-px bg-line" /> : null
    const body = <>{e.icon}<span className={cn('flex-1 truncate', e.danger && 'text-error')}>{e.label}</span>
      {e.shortcut && <span className="pl-4 text-[11px] text-muted">{kbd(e.shortcut)}</span>}</>
    if (e.items) return <K.Sub key={i}>
      <K.SubTrigger disabled={e.disabled} className={item}>{body}<ChevronRight /></K.SubTrigger>
      <K.Portal><K.SubContent className={cn(surface, 'max-h-80 min-w-44 overflow-y-auto p-1')}>{entries(e.items, K)}</K.SubContent></K.Portal>
    </K.Sub>
    if (e.checked !== undefined) return <K.CheckboxItem key={i} checked={e.checked} disabled={e.disabled} onSelect={e.onSelect} className={cn(item, 'pl-7')}>
      <K.ItemIndicator className="absolute left-2"><Check /></K.ItemIndicator>{body}</K.CheckboxItem>
    return <K.Item key={i} disabled={e.disabled} onSelect={e.onSelect} className={item}>{body}</K.Item>
  })
}
export function Menu({ trigger, items, align = 'start', header }: { trigger: ReactNode; items: MenuEntry[]; align?: 'start' | 'end' | 'center'; header?: ReactNode }) {
  return <DM.Root>
    <DM.Trigger asChild>{trigger}</DM.Trigger>
    <DM.Portal><DM.Content align={align} sideOffset={6} collisionPadding={8} className={cn(surface, 'max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-48 overflow-y-auto p-1')}>
      {header}{entries(items, DM)}
    </DM.Content></DM.Portal>
  </DM.Root>
}
export function ContextMenu({ children, items, onOpen }: { children: ReactNode; items: () => MenuEntry[]; onOpen?(o: boolean): void }) {
  return <CM.Root onOpenChange={onOpen}>
    <CM.Trigger asChild>{children}</CM.Trigger>
    <CM.Portal><CM.Content collisionPadding={8} className={cn(surface, 'min-w-52 p-1')}><LazyEntries items={items} /></CM.Content></CM.Portal>
  </CM.Root>
}
const LazyEntries = ({ items }: { items: () => MenuEntry[] }) => <>{entries(items(), CM)}</>

export function Popover({ trigger, children, align = 'start', side, className, open, onOpenChange }: { trigger: ReactNode; children: ReactNode; align?: 'start' | 'end' | 'center'; side?: 'left' | 'right' | 'top' | 'bottom'; className?: string; open?: boolean; onOpenChange?(o: boolean): void }) {
  return <P.Root open={open} onOpenChange={onOpenChange}>
    <P.Trigger asChild>{trigger}</P.Trigger>
    <P.Portal><P.Content align={align} side={side} sideOffset={8} collisionPadding={8} className={cn(surface, 'p-3', className)}>{children}</P.Content></P.Portal>
  </P.Root>
}

export interface Option<V extends string = string> { value: V; label: string }
export function Select<V extends string>({ value, onChange, options, label, className, disabled, placeholder, compact }: { value: V | undefined; onChange(v: V): void; options: Option<V>[]; label: string; className?: string; disabled?: boolean; placeholder?: string; compact?: boolean }) {
  return <S.Root value={value ?? ''} onValueChange={(v) => v && onChange(v as V)} disabled={disabled}>
    <S.Trigger aria-label={label} className={cn(compact ? 'field flex items-center justify-between gap-1' : 'flex h-9 w-full items-center justify-between gap-2 rounded-md border border-line bg-panel px-3 text-sm focus:border-accent focus:outline-none disabled:opacity-60', className)}>
      <span className="truncate"><S.Value placeholder={placeholder} /></span><S.Icon><ChevronDown className="size-3 shrink-0 text-muted" /></S.Icon>
    </S.Trigger>
    <S.Portal><S.Content position="popper" sideOffset={4} collisionPadding={8} className={cn(surface, 'max-h-72 min-w-[var(--radix-select-trigger-width)]')}>
      <S.Viewport className="p-1">{options.map((o) => <S.Item key={o.value} value={o.value} className={cn(item, 'pl-7')}>
        <S.ItemIndicator className="absolute left-2"><Check /></S.ItemIndicator><S.ItemText>{o.label}</S.ItemText></S.Item>)}</S.Viewport>
    </S.Content></S.Portal>
  </S.Root>
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange(v: boolean): void; label: string; disabled?: boolean }) {
  return <label className="flex min-h-7 items-center justify-between gap-3 text-xs"><span>{label}</span>
    <Sw.Root checked={checked} onCheckedChange={onChange} disabled={disabled} className="h-4 w-7 shrink-0 rounded-full border border-line bg-hover transition-colors data-[state=checked]:border-primary data-[state=checked]:bg-primary disabled:opacity-50">
      <Sw.Thumb className="block size-3 translate-x-px rounded-full bg-muted transition-transform data-[state=checked]:translate-x-3 data-[state=checked]:bg-primary-fg" />
    </Sw.Root></label>
}

export function Tabs({ value, onChange, tabs, label, children }: { value: string; onChange(v: string): void; tabs: Option[]; label: string; children?: ReactNode }) {
  return <T.Root value={value} onValueChange={onChange} className="flex min-h-0 flex-1 flex-col">
    <T.List aria-label={label} className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
      {tabs.map((t) => <T.Trigger key={t.value} value={t.value} className="h-7 rounded-md px-2 text-xs font-medium text-muted transition-colors hover:text-fg data-[state=active]:bg-selected data-[state=active]:text-fg">{t.label}</T.Trigger>)}
    </T.List>
    <T.Content value={value} className="flex min-h-0 flex-1 flex-col outline-none">{children}</T.Content>
  </T.Root>
}

export function Segmented<V extends string>({ value, onChange, options, label, disabled }: { value: V | undefined; onChange(v: V): void; options: { value: V; label: string; icon?: ReactNode }[]; label: string; disabled?: boolean }) {
  return <div role="group" aria-label={label} className="flex h-7 min-w-0 flex-1 rounded-sm bg-bg p-0.5">
    {options.map((o) => <button key={o.value} type="button" disabled={disabled} aria-pressed={value === o.value} aria-label={o.label} title={o.label} onClick={() => onChange(o.value)}
      className={cn('grid min-w-0 flex-1 place-items-center rounded-sm px-1 text-xs text-muted transition-colors hover:text-fg disabled:opacity-50 [&_svg]:size-3.5', value === o.value && 'bg-selected text-fg')}>{o.icon ?? <span className="truncate">{o.label}</span>}</button>)}
  </div>
}
export type DivProps = ComponentProps<'div'>
