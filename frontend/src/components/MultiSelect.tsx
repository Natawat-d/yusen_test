import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { CaretDownIcon, MagnifyingGlassIcon } from '@phosphor-icons/react'

type Option = { value: string; label: string }

/** Compact dropdown with checkboxes and a search box for long lists. */
export function MultiSelect({
  label,
  options,
  selected,
  onChange,
  allLabel = 'All',
}: {
  label: string
  options: Option[]
  selected: string[]
  onChange: (values: string[]) => void
  allLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      if (ref.current?.contains(document.activeElement)) trigger.current?.focus()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const visible = useMemo(
    () => options.filter((o) => o.label.toLowerCase().includes(query.toLowerCase())),
    [options, query],
  )
  const chosen = new Set(selected)
  const summary =
    selected.length === 0
      ? allLabel
      : selected.length === 1
        ? (options.find((o) => o.value === selected[0])?.label ?? selected[0])
        : `${selected.length} selected`

  const toggle = (value: string) =>
    onChange(chosen.has(value) ? selected.filter((v) => v !== value) : [...selected, value])

  return (
    <div
      className="relative max-w-full"
      ref={ref}
      onBlur={(e) => e.relatedTarget && !ref.current?.contains(e.relatedTarget as Node) && setOpen(false)}
    >
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        title={`${label}: ${summary}`}
        className={`flex h-8 max-w-[20rem] items-center gap-1.5 rounded-md border px-2.5 text-[13px] transition-colors ${
          selected.length
            ? 'border-brand/50 bg-brand-50 text-brand hover:border-brand'
            : 'border-line-strong bg-white text-ink hover:bg-sunken'
        }`}
      >
        <span className={`min-w-0 max-w-[11rem] truncate ${selected.length ? 'text-brand' : 'text-ink-2'}`}>{label}:</span>
        <span className="min-w-0 max-w-[8rem] shrink-0 truncate font-medium">{summary}</span>
        <CaretDownIcon aria-hidden size={12} className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''} ${selected.length ? '' : 'text-ink-2'}`} />
      </button>
      {open && (
        <div id={id} role="group" aria-label={label} className="absolute left-0 z-30 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-lg border border-line bg-white p-1.5 shadow-pop">
          {options.length > 8 && (
            <div className="relative mb-1.5">
              <MagnifyingGlassIcon aria-hidden size={14} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-ink-2" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search…"
                aria-label={`Search ${label}`}
                className="h-8 w-full rounded-md border border-control bg-white pl-7 pr-2 text-sm placeholder:text-ink-2"
              />
            </div>
          )}
          <div className="mb-1 flex items-center justify-between border-b border-line-soft px-1 pb-1.5 text-xs">
            <button
              type="button"
              className="rounded px-1 py-0.5 font-medium text-brand hover:bg-brand-50"
              onClick={() => onChange([...new Set([...selected, ...visible.map((o) => o.value)])])}
            >
              Select all
            </button>
            <span className="tabular-nums text-ink-2">{selected.length ? `${selected.length} of ${options.length}` : `${options.length} values`}</span>
            <button type="button" className="rounded px-1 py-0.5 text-ink-2 hover:bg-ink/5 hover:text-ink" onClick={() => onChange([])}>
              Clear
            </button>
          </div>
          <ul className="max-h-64 overflow-auto">
            {visible.map((o) => (
              <li key={o.value}>
                <label className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-sunken">
                  <input type="checkbox" checked={chosen.has(o.value)} onChange={() => toggle(o.value)} className="size-3.5 shrink-0" />
                  <span className="truncate" title={o.label}>{o.label}</span>
                </label>
              </li>
            ))}
            {!visible.length && <li className="px-1.5 py-2 text-sm text-ink-2">No matches</li>}
          </ul>
        </div>
      )}
    </div>
  )
}
