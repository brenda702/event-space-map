import { Check, MessageCircle, RotateCcw, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Avatar } from '@/components/Global'
import { Button, IconButton } from '@/components/ui/button'
import { message, must, supabase } from '@/lib/supabase'
import { cn, timeAgo } from '@/lib/utils'
import { useAuth } from '@/stores/auth'
import { confirmDialog, toast } from '@/stores/ui'
import { viewListeners } from '../canvas/engine'
import { session } from '../collab/session'
import { set, useEditor, type Comment, type Person } from '../store'

const TOKEN = /@\[([^\]]+)\]\(([0-9a-f-]{36})\)/g
function Body({ text, me }: { text: string; me?: string }) {
  const out: React.ReactNode[] = []; let at = 0
  for (const m of text.matchAll(TOKEN)) { out.push(text.slice(at, m.index), <span key={m.index} className={cn('rounded-sm px-0.5 text-info', m[2] === me && 'bg-selected')}>@{m[1]}</span>); at = m.index + m[0].length }
  return <p className="whitespace-pre-wrap break-words text-[13px]">{out}{text.slice(at)}</p>
}
/** Pins and the open thread, kept in place over the canvas as it moves. */
export function CommentsLayer() {
  const { comments, pageId, thread, people, showResolved } = useEditor(), ref = useRef<HTMLDivElement>(null)
  const pins = useMemo(() => comments.filter((c) => !c.parent_id && c.page_id === pageId && (showResolved || !c.resolved || c.id === thread)), [comments, pageId, showResolved, thread])
  useEffect(() => { const place = () => ref.current?.querySelectorAll<HTMLElement>('[data-x]').forEach((el) => { const p = session.engine?.toScreen({ x: Number(el.dataset.x), y: Number(el.dataset.y) }); if (p) el.style.transform = `translate(${p.x}px,${p.y}px)` }); place(); viewListeners.add(place); return () => { viewListeners.delete(place) } }, [pins, thread])
  const open = typeof thread === 'string' ? comments.find((c) => c.id === thread) : undefined, draft = thread && typeof thread === 'object' ? thread : null
  const who = (id: string) => people.find((p) => p.user_id === id)
  return <div ref={ref} className="pointer-events-none absolute inset-0 overflow-hidden">
    {pins.map((c) => <div key={c.id} data-x={c.position_x} data-y={c.position_y} className="absolute left-0 top-0"><button type="button" aria-label={`Comment by ${who(c.user_id)?.full_name ?? 'someone'}`} onClick={() => set({ thread: thread === c.id ? null : c.id })} className={cn('pointer-events-auto absolute -top-8 left-0 rounded-full rounded-bl-none border border-line bg-panel p-0.5 shadow-pop', thread === c.id && 'border-accent', c.resolved && 'opacity-60')}><Avatar name={who(c.user_id)?.full_name} src={who(c.user_id)?.avatar_url} size={26} /></button></div>)}
    {(open || draft) && <div data-x={open ? open.position_x : draft!.x} data-y={open ? open.position_y : draft!.y} className="absolute left-0 top-0 z-10"><div className="pointer-events-auto absolute -top-8 left-10 w-72 rounded-lg border border-line bg-panel shadow-pop" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); set({ thread: null }) } }}>{open ? <Thread root={open} /> : <><div className="flex items-center justify-between px-3 pt-2 text-xs font-medium">New comment<IconButton size="iconSm" label="Cancel" onClick={() => set({ thread: null })}><X /></IconButton></div><Composer at={draft!} /></>}</div></div>}
  </div>
}
function Thread({ root }: { root: Comment }) {
  const { comments, people, file } = useEditor(), me = useAuth((s) => s.session?.user.id), list = [root, ...comments.filter((c) => c.parent_id === root.id)], who = (id: string) => people.find((p) => p.user_id === id)
  const run = async (fn: () => PromiseLike<unknown>) => { try { await fn(); await session.loadComments(); session.notify('comments') } catch (e) { toast(message(e), 'error') } }
  const mayResolve = root.user_id === me || file?.role !== 'viewer'
  return <><div className="flex items-center justify-between border-b border-line py-1 pl-3 pr-1"><span className="text-xs text-muted">{root.resolved ? 'Resolved' : `${list.length} ${list.length === 1 ? 'comment' : 'comments'}`}</span><span className="flex">{mayResolve && <IconButton size="iconSm" label={root.resolved ? 'Reopen' : 'Resolve'} onClick={() => void run(() => must(supabase.from('comments').update({ resolved: !root.resolved }).eq('id', root.id).select('id'))).then(() => !root.resolved && set({ thread: null }))}>{root.resolved ? <RotateCcw /> : <Check />}</IconButton>}<IconButton size="iconSm" label="Close" onClick={() => set({ thread: null })}><X /></IconButton></span></div>
    <ul className="max-h-72 space-y-3 overflow-y-auto scroll-thin p-3">{list.map((c) => <li key={c.id} className="group flex gap-2"><Avatar name={who(c.user_id)?.full_name} src={who(c.user_id)?.avatar_url} size={22} /><div className="min-w-0 flex-1"><p className="flex items-center gap-1.5 text-xs"><span className="truncate font-medium">{who(c.user_id)?.full_name ?? 'Former member'}</span><span className="shrink-0 text-muted">{timeAgo(c.created_at)}</span>{(c.user_id === me || file?.role === 'owner') && <button type="button" aria-label="Delete comment" className="ml-auto text-muted opacity-0 hover:text-error focus-visible:opacity-100 group-hover:opacity-100" onClick={async () => { if (c === root && list.length > 1 && !(await confirmDialog({ title: 'Delete this thread?', body: 'Its replies are deleted too.', confirm: 'Delete', danger: true }))) return; if (c === root) set({ thread: null }); void run(() => must(supabase.from('comments').delete().eq('id', c.id).select('id'))) }}><Trash2 className="size-3" /></button>}</p><Body text={c.content} me={me} /></div></li>)}</ul>
    <Composer parent={root} /></>
}
function Composer({ parent, at }: { parent?: Comment; at?: { x: number; y: number } }) {
  const people = useEditor((s) => s.people), pageId = useEditor((s) => s.pageId), me = useAuth((s) => s.session!.user.id)
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [query, setQuery] = useState<string | null>(null), [hot, setHot] = useState(0), picked = useRef(new Map<string, string>()), area = useRef<HTMLTextAreaElement>(null)
  const options = query === null ? [] : people.filter((p) => p.role && p.user_id !== me && p.full_name.toLowerCase().includes(query.toLowerCase())).slice(0, 5)
  const change = (v: string, caret: number) => { setText(v); const m = /(?:^|\s)@([\p{L}\p{N} .'-]{0,30})$/u.exec(v.slice(0, caret)); setQuery(m ? m[1] : null); setHot(0) }
  const mention = (p: Person) => { const el = area.current!, caret = el.selectionStart, start = text.lastIndexOf('@', caret - 1); picked.current.set(p.full_name, p.user_id); setText(`${text.slice(0, start)}@${p.full_name} ${text.slice(caret)}`); setQuery(null); requestAnimationFrame(() => { el.focus(); el.selectionStart = el.selectionEnd = start + p.full_name.length + 2 }) }
  const send = async () => {
    let content = text.trim(); if (!content || busy) return
    for (const [name, id] of [...picked.current].sort((a, b) => b[0].length - a[0].length)) content = content.replaceAll(new RegExp(`@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}\\]])`, 'gu'), `@[${name.replace(/[[\]]/g, '')}](${id})`)
    setBusy(true)
    try {
      const row = await must(supabase.from('comments').insert({ file_id: session.fileId, page_id: parent?.page_id ?? pageId, user_id: me, parent_id: parent?.id ?? null, content, position_x: parent?.position_x ?? at!.x, position_y: parent?.position_y ?? at!.y }).select('id').single())
      setText(''); picked.current.clear(); await session.loadComments(); session.notify('comments'); if (!parent) set({ thread: row.id }); void session.loadPeople()
    } catch (e) { toast(message(e), 'error') } finally { setBusy(false) }
  }
  return <form className="relative p-2" onSubmit={(e) => { e.preventDefault(); void send() }}>
    {options.length > 0 && <ul role="listbox" aria-label="People to mention" className="absolute bottom-full left-2 right-2 rounded-md border border-line bg-panel p-1 shadow-pop">{options.map((p, i) => <li key={p.user_id} role="option" aria-selected={i === hot}><button type="button" onMouseDown={(e) => { e.preventDefault(); mention(p) }} className={cn('flex h-8 w-full items-center gap-2 rounded-sm px-2 text-xs hover:bg-hover', i === hot && 'bg-hover')}><Avatar name={p.full_name} src={p.avatar_url} size={20} />{p.full_name}</button></li>)}</ul>}
    <textarea ref={area} autoFocus rows={2} maxLength={3500} aria-label={parent ? 'Reply' : 'Comment'} placeholder={parent ? 'Reply. Use @ to mention someone.' : 'Add a comment. Use @ to mention someone.'} value={text} onChange={(e) => change(e.target.value, e.target.selectionStart)}
      onKeyDown={(e) => { if (options.length) { if (e.key === 'ArrowDown') { e.preventDefault(); setHot((hot + 1) % options.length); return } if (e.key === 'ArrowUp') { e.preventDefault(); setHot((hot - 1 + options.length) % options.length); return } if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); mention(options[hot]); return } if (e.key === 'Escape') { e.stopPropagation(); setQuery(null); return } } if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() } }}
      className="block w-full resize-none rounded-md border border-line bg-bg px-2 py-1.5 text-[13px] focus:border-accent focus:outline-none" />
    <div className="mt-1.5 flex justify-end"><Button type="submit" variant="primary" size="sm" loading={busy} disabled={!text.trim()}>{parent ? 'Reply' : 'Comment'}</Button></div>
  </form>
}
export function CommentsButton() {
  const { comments, showResolved } = useEditor(), open = comments.filter((c) => !c.parent_id && !c.resolved).length, done = comments.some((c) => c.resolved)
  if (!open && !done) return null
  return <div className="flex items-center gap-1 rounded-md border border-line bg-panel px-2 py-0.5 text-xs text-muted"><MessageCircle className="size-3.5" />{open} open{done && <button type="button" aria-pressed={showResolved} className="ml-1 h-6 rounded-sm px-1 hover:text-fg" onClick={() => set({ showResolved: !showResolved })}>{showResolved ? 'Hide resolved' : 'Show resolved'}</button>}</div>
}
