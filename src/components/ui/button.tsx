import { cva, type VariantProps } from 'class-variance-authority'
import { LoaderCircle } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Tip } from './overlay'

const button = cva(
  'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-fg hover:opacity-90',
        secondary: 'border-line bg-panel text-fg hover:bg-hover',
        ghost: 'text-fg hover:bg-hover',
        danger: 'border-line bg-panel text-error hover:bg-hover',
      },
      size: { sm: 'h-7 px-2.5 text-xs', md: 'h-9 px-3.5 text-sm', lg: 'h-10 px-4 text-sm', icon: 'size-8', iconSm: 'size-6 [&_svg]:size-3.5' },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
)
export type ButtonProps = ComponentProps<'button'> & VariantProps<typeof button> & { loading?: boolean }
export function Button({ className, variant, size, loading, children, disabled, ...p }: ButtonProps) {
  return <button type="button" className={cn(button({ variant, size }), className)} disabled={disabled || loading} {...p}>
    {loading && <LoaderCircle className="animate-spin" />}{children}
  </button>
}

export function IconButton({ label, shortcut, active, side, className, size = 'icon', ...p }: Omit<ButtonProps, 'aria-label'> & { label: string; shortcut?: string; active?: boolean; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return <Tip label={label} shortcut={shortcut} side={side}>
    <Button variant="ghost" size={size} aria-label={label} aria-pressed={active} className={cn('text-muted hover:text-fg', active && 'bg-selected text-fg hover:bg-selected', className)} {...p} />
  </Tip>
}

export function Input({ className, ...p }: ComponentProps<'input'>) {
  return <input className={cn('h-9 w-full rounded-md border border-line bg-panel px-3 text-sm text-fg transition-colors focus:border-accent focus:outline-none disabled:opacity-60', className)} {...p} />
}
export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string; children: ReactNode }) {
  return <label className="block space-y-1.5">
    <span className="block text-[13px] font-medium">{label}</span>
    {children}
    {error ? <span role="alert" className="block text-xs text-error">{error}</span> : hint ? <span className="block text-xs text-muted">{hint}</span> : null}
  </label>
}
export const Spinner = ({ className }: { className?: string }) => <LoaderCircle aria-hidden className={cn('size-5 animate-spin text-muted', className)} />
export const Loading = ({ label }: { label: string }) =>
  <div role="status" className="grid h-full min-h-40 place-items-center"><span className="flex items-center gap-2 text-sm text-muted"><Spinner className="size-4" />{label}</span></div>
export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="mx-auto flex max-w-sm flex-col items-center gap-2 py-16 text-center">
    <div className="mb-1 text-muted [&_svg]:size-6 [&_svg]:stroke-[1.5]">{icon}</div>
    <h2 className="text-[15px]">{title}</h2>
    {children && <p className="text-sm text-muted">{children}</p>}
    {action && <div className="mt-3">{action}</div>}
  </div>
}
