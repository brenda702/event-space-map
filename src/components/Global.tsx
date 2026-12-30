import { Check, CircleAlert, Info, TriangleAlert, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { initials, cn } from '@/lib/utils'
import { dismiss, useDialogs, useToasts } from '@/stores/ui'
import { Button, Field, Input } from './ui/button'
import { Dialog } from './ui/overlay'

const icons = {
  success: <Check className="size-4 text-muted" />, error: <CircleAlert className="size-4 text-error" />,
  warn: <TriangleAlert className="size-4 text-warn" />, info: <Info className="size-4 text-info" />,
}
export function Toaster() {
  const list = useToasts((s) => s.list)
  return <div aria-live="polite" className="pointer-events-none fixed bottom-4 left-1/2 z-[70] flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-col gap-2">
    {list.map((t) => <div key={t.id} role={t.kind === 'error' ? 'alert' : 'status'} className="pointer-events-auto flex items-center gap-2.5 rounded-md border border-line bg-panel py-2 pl-3 pr-1.5 text-[13px] shadow-pop">
      {icons[t.kind]}<span className="max-w-md">{t.text}</span>
      {t.action && <Button size="sm" onClick={() => { t.action!.run(); dismiss(t.id) }}>{t.action.label}</Button>}
      <button type="button" aria-label="Dismiss" className="grid size-6 place-items-center rounded-sm text-muted hover:bg-hover" onClick={() => dismiss(t.id)}><X className="size-3.5" /></button>
    </div>)}
  </div>
}

export function Dialogs() {
  const { confirm, prompt } = useDialogs()
  const [value, setValue] = useState('')
  useEffect(() => { if (prompt) setValue(prompt.value) }, [prompt])
  const answer = (ok: boolean) => { confirm?.resolve(ok); useDialogs.setState({ confirm: null }) }
  const submit = (v: string | null) => { prompt?.resolve(v); useDialogs.setState({ prompt: null }) }
  return <>
    <Dialog open={!!confirm} onClose={() => answer(false)} title={confirm?.title ?? ''} description={confirm?.body}>
      <div className="flex justify-end gap-2"><Button onClick={() => answer(false)}>Cancel</Button>
        <Button variant={confirm?.danger ? 'danger' : 'primary'} onClick={() => answer(true)}>{confirm?.confirm}</Button></div>
    </Dialog>
    <Dialog open={!!prompt} onClose={() => submit(null)} title={prompt?.title ?? ''}>
      <form onSubmit={(e) => { e.preventDefault(); if (value.trim()) submit(value.trim()) }} className="space-y-4">
        <Field label={prompt?.label ?? ''}><Input autoFocus value={value} maxLength={200} onFocus={(e) => e.target.select()} onChange={(e) => setValue(e.target.value)} /></Field>
        <div className="flex justify-end gap-2"><Button onClick={() => submit(null)}>Cancel</Button><Button variant="primary" type="submit" disabled={!value.trim()}>{prompt?.confirm}</Button></div>
      </form>
    </Dialog>
  </>
}

export function Avatar({ name, src, size = 28, color, className }: { name?: string | null; src?: string | null; size?: number; color?: string; className?: string }) {
  const [failed, setFailed] = useState(false)
  return <span title={name ?? undefined} className={cn('grid shrink-0 select-none place-items-center overflow-hidden rounded-full border border-line bg-selected font-medium text-fg', className)}
    style={{ width: size, height: size, fontSize: size * 0.38, ...(color ? { boxShadow: `0 0 0 2px ${color}` } : {}) }}>
    {src && !failed ? <img src={src} alt="" className="size-full object-cover" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : initials(name)}
  </span>
}
export const Logo = ({ className }: { className?: string }) =>
  <svg viewBox="12 10 42 40" aria-hidden className={cn('size-5', className)} fill="none" stroke="currentColor" strokeWidth="4"><path d="M39 20H20v24h24V34H33M44 25v0" /><rect x="39" y="15" width="10" height="10" /></svg>
