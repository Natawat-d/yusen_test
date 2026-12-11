import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { CheckCircleIcon, InfoIcon, WarningCircleIcon, WarningIcon, XIcon } from '@phosphor-icons/react'

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost'

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'border-brand bg-brand text-white hover:border-brand-600 hover:bg-brand-600',
  secondary: 'border-line-strong bg-white text-ink shadow-[0_1px_0_rgb(16_32_56/0.04)] hover:bg-sunken',
  danger: 'border-red-200 bg-white text-red-700 hover:border-red-300 hover:bg-red-50',
  ghost: 'border-transparent bg-transparent text-ink-2 hover:bg-ink/5 hover:text-ink',
}

const BUTTON_SIZES = {
  md: 'h-8 px-3 text-sm',
  sm: 'h-7 px-2.5 text-[13px]',
}

export function Button({
  children,
  variant = 'secondary',
  size = 'md',
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: 'md' | 'sm' }) {
  return (
    <button
      type="button"
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border font-medium transition-colors active:translate-y-px disabled:pointer-events-none disabled:opacity-50 ${BUTTON_SIZES[size]} ${BUTTON_VARIANTS[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}

/** Panel with an optional title bar. `flush` removes the body padding (for full-bleed tables). */
export function Card({
  title,
  actions,
  children,
  className = '',
  flush = false,
}: {
  title?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
  flush?: boolean
}) {
  return (
    <section className={`rounded-lg border border-line bg-white ${className}`}>
      {(title || actions) && (
        <header className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-line-soft px-4 py-2">
          <h2 className="text-sm font-semibold text-ink">{title}</h2>
          <div className="flex items-center gap-1 print:hidden">{actions}</div>
        </header>
      )}
      <div className={flush ? '' : 'p-4'}>{children}</div>
    </section>
  )
}

/** Page title row: h1 on the left, page-level actions on the right. Hidden in print. */
export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 print:hidden">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>
        {description && <p className="mt-0.5 max-w-[70ch] text-sm text-ink-2">{description}</p>}
      </div>
      {actions}
    </div>
  )
}

const ALERT_STYLES = {
  error: { box: 'border-red-200 bg-red-50 text-red-800', icon: WarningCircleIcon },
  info: { box: 'border-[#d3dce8] bg-brand-50 text-brand', icon: InfoIcon },
  success: { box: 'border-green-200 bg-green-50 text-green-800', icon: CheckCircleIcon },
  warning: { box: 'border-amber-200 bg-amber-50 text-amber-900', icon: WarningIcon },
}

export function Alert({ kind = 'error', children }: { kind?: 'error' | 'info' | 'success' | 'warning'; children: ReactNode }) {
  const { box, icon: Icon } = ALERT_STYLES[kind]
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={`flex gap-2 rounded-md border px-3 py-2 text-sm ${box}`}>
      <Icon aria-hidden weight="fill" size={16} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/** Native <dialog> modal: Esc and backdrop click close it. `footer` stays pinned below the scrolling body. */
export function Modal({
  open,
  onClose,
  title,
  children,
  wide = false,
  footer,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  wide?: boolean
  footer?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-labelledby={titleId}
      className={`m-auto w-[calc(100%-2rem)] rounded-lg border border-line bg-white p-0 text-ink shadow-pop ${wide ? 'max-w-5xl' : 'max-w-md'}`}
    >
      {open && (
        <div className="flex max-h-[85vh] flex-col">
          <header className="flex items-center justify-between gap-4 border-b border-line-soft py-2.5 pl-5 pr-3">
            <h2 id={titleId} className="min-w-0 truncate text-[15px] font-semibold text-ink" title={title}>
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-ink/5 hover:text-ink"
              aria-label="Close"
            >
              <XIcon size={18} aria-hidden />
            </button>
          </header>
          <div className="overflow-auto px-5 py-4">{children}</div>
          {footer && <footer className="border-t border-line-soft bg-sunken px-5 py-3">{footer}</footer>}
        </div>
      )}
    </dialog>
  )
}

/** In-page confirmation instead of window.confirm(). */
export function useConfirm() {
  const [state, setState] = useState<{ message: string; resolve: (ok: boolean) => void } | null>(null)
  const confirm = (message: string) => new Promise<boolean>((resolve) => setState({ message, resolve }))
  const close = (ok: boolean) => {
    state?.resolve(ok)
    setState(null)
  }
  const dialog = (
    <Modal
      open={!!state}
      onClose={() => close(false)}
      title="Confirm"
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={() => close(false)}>Cancel</Button>
          <Button variant="danger" onClick={() => close(true)}>
            Confirm
          </Button>
        </div>
      }
    >
      <p className="text-sm text-ink">{state?.message}</p>
    </Modal>
  )
  return { confirm, dialog }
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block text-sm">
      <span className="mb-1.5 block font-medium text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-2">{hint}</span>}
    </label>
  )
}

/** Square icon-only button or link (always pair with aria-label and title). */
export const iconButtonCls =
  'inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-line-strong bg-white text-ink-2 transition-colors hover:bg-sunken hover:text-ink active:translate-y-px'

/** Full-width text input / select. */
export const inputCls =
  'h-8 w-full min-w-0 rounded-md border border-control bg-white px-2.5 text-sm text-ink placeholder:text-ink-2 disabled:cursor-not-allowed disabled:border-line-strong disabled:bg-sunken disabled:text-ink-2'

/** Compact inline select (pagination, table cells). */
export const selectSmCls =
  'h-7 rounded-md border border-control bg-white px-1.5 text-[13px] text-ink disabled:cursor-not-allowed disabled:border-line-strong disabled:bg-sunken disabled:text-ink-2'

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 py-6 text-sm text-ink-2" role="status">
      <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-line border-t-brand" />
      {label}
    </div>
  )
}

/** Grey placeholder block shown while the first result loads. */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded-md bg-line-soft ${className}`} />
}

/** Disclosure menu: a button that shows a short list of actions. Esc, outside click and tabbing away close it. */
export function Menu({
  trigger,
  label,
  children,
  align = 'end',
  triggerClassName = '',
}: {
  trigger: ReactNode
  label?: string
  children: ReactNode
  align?: 'start' | 'end'
  triggerClassName?: string
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div
      ref={ref}
      className="relative"
      onBlur={(e) => e.relatedTarget && !ref.current?.contains(e.relatedTarget as Node) && setOpen(false)}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={label}
        title={label}
        onClick={() => setOpen((o) => !o)}
        className={triggerClassName}
      >
        {trigger}
      </button>
      {open && (
        <div
          id={id}
          className={`absolute top-full z-30 mt-1 min-w-48 rounded-lg border border-line bg-white p-1 shadow-pop ${align === 'end' ? 'right-0' : 'left-0'}`}
          onClick={(e) => {
            // Picking an item closes the menu and puts focus back on its button (dialogs then return focus there).
            if ((e.target as HTMLElement).closest('button, a')) {
              setOpen(false)
              button.current?.focus()
            }
          }}
        >
          {children}
        </div>
      )}
    </div>
  )
}

export const menuItemCls =
  'flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-left text-sm text-ink hover:bg-sunken focus-visible:outline-offset-[-2px]'

export function MenuItem({
  icon,
  danger = false,
  children,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon?: ReactNode; danger?: boolean }) {
  return (
    <button type="button" className={`${menuItemCls} ${danger ? 'text-red-700 hover:bg-red-50' : ''} ${className}`} {...props}>
      {icon && <span aria-hidden className={`flex ${danger ? '' : 'text-ink-2'}`}>{icon}</span>}
      {children}
    </button>
  )
}
