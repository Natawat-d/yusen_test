import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowCounterClockwiseIcon, CalendarBlankIcon, FileXlsIcon, MagnifyingGlassIcon, UploadSimpleIcon, XIcon } from '@phosphor-icons/react'
import { blankLabel, fmtNum } from '../lib/format'
import { useScope } from '../lib/scope'
import { MultiSelect } from './MultiSelect'
import { Button, inputCls } from './ui'

const dateInputCls = 'h-[30px] min-w-0 rounded bg-transparent px-1 text-[13px] tabular-nums text-ink'

/** One filter panel that scopes every chart and table below it. */
export function FilterBar() {
  const { files, fileIds, setFileIds, schema, filters, patchFilters, resetFilters } = useScope()
  const [q, setQ] = useState(filters.q)
  const [blankCol, setBlankCol] = useState('')
  const hintId = useId()

  useEffect(() => setQ(filters.q), [filters.q])
  useEffect(() => {
    const t = setTimeout(() => q !== filters.q && patchFilters({ q }), 400)
    return () => clearTimeout(t)
  }, [q, filters.q, patchFilters])

  if (!files.length) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-line-strong bg-white px-6 py-10 text-center print:hidden">
        <FileXlsIcon aria-hidden size={32} className="text-ink-2" />
        <div>
          <p className="font-medium text-ink">No data yet</p>
          <p className="text-sm text-ink-2">Upload an Excel file to get started.</p>
        </div>
        <Link
          to="/files"
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-brand px-3 text-sm font-medium text-white hover:bg-brand-600"
        >
          <UploadSimpleIcon aria-hidden size={16} />
          Upload an Excel file
        </Link>
      </div>
    )
  }

  const columns = schema?.columns ?? []
  const dateCols = columns.filter((c) => c.role === 'date')
  const categoryCols = columns.filter((c) => c.role === 'category' && (c.values?.length ?? 0) > 1)
  const dateCol = dateCols.find((c) => c.key === filters.date_col)
  const active =
    (filters.date_from || filters.date_to ? 1 : 0) +
    (filters.q ? 1 : 0) +
    Object.values(filters.include).filter((v) => v.length).length +
    Object.keys(filters.blanks).length

  return (
    <div className="rounded-lg border border-line bg-white print:hidden" role="search" aria-label="Data filters">
      <div className="flex flex-wrap items-center gap-2 p-3">
        <MultiSelect
          label="Files"
          allLabel="None selected"
          options={files.map((f) => ({ value: String(f.id), label: `${f.display_name} (${fmtNum(f.row_count)} rows)` }))}
          selected={fileIds.map(String)}
          onChange={(v) => setFileIds(v.map(Number))}
        />

        {dateCols.length > 0 && (
          <div
            role="group"
            aria-label="Date range"
            className="flex min-h-8 max-w-full flex-wrap items-center gap-x-1 rounded-md border border-control bg-white pl-2 pr-1"
          >
            <CalendarBlankIcon aria-hidden size={15} className="shrink-0 text-ink-2" />
            <select
              aria-label="Date column to filter on"
              value={filters.date_col ?? ''}
              onChange={(e) => patchFilters({ date_col: e.target.value || null })}
              className="h-[30px] max-w-[12rem] truncate rounded bg-transparent pr-1 text-[13px] font-medium text-ink [field-sizing:content]"
            >
              {dateCols.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
            <span aria-hidden className="mx-1 h-4 w-px bg-line" />
            <input
              type="date"
              aria-label="From date"
              value={filters.date_from}
              min={dateCol?.min as string | undefined}
              max={dateCol?.max as string | undefined}
              onChange={(e) => patchFilters({ date_from: e.target.value })}
              className={dateInputCls}
            />
            <span className="text-[13px] text-ink-2">to</span>
            <input
              type="date"
              aria-label="To date"
              value={filters.date_to}
              min={dateCol?.min as string | undefined}
              max={dateCol?.max as string | undefined}
              onChange={(e) => patchFilters({ date_to: e.target.value })}
              className={dateInputCls}
            />
          </div>
        )}

        <div className="relative min-w-0 flex-[1_1_16rem]">
          <MagnifyingGlassIcon aria-hidden size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-2" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search Job, Invoice, PO or container (comma-separate several)"
            title="Search Job / Invoice / PO / Container numbers. Separate several values with a comma or space."
            aria-label="Search numbers"
            aria-describedby={hintId}
            className={`${inputCls} pl-8`}
          />
          <span id={hintId} className="sr-only">
            Separate several values with a comma or space.
          </span>
        </div>

        <Button variant="ghost" onClick={() => { setQ(''); resetFilters() }} disabled={!active}>
          <ArrowCounterClockwiseIcon aria-hidden size={15} />
          Clear filters{active ? ` (${active})` : ''}
        </Button>
      </div>

      {(categoryCols.length > 0 || columns.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line-soft px-3 py-2.5">
          {categoryCols.map((c) => (
            <MultiSelect
              key={c.key}
              label={c.label}
              options={(c.values ?? []).map((v) => ({ value: v, label: blankLabel(v) }))}
              selected={filters.include[c.key] ?? []}
              onChange={(v) => patchFilters({ include: { ...filters.include, [c.key]: v } })}
            />
          ))}

          {Object.entries(filters.blanks).map(([key, mode]) => (
            <span
              key={key}
              className="inline-flex h-8 max-w-full items-center gap-1 rounded-md border border-brand/50 bg-brand-50 pl-2.5 pr-1 text-[13px] text-brand"
            >
              <span className="min-w-0 truncate">{columns.find((c) => c.key === key)?.label ?? key}:</span>
              <span className="shrink-0 font-medium">{mode === 'blank' ? 'is blank' : 'has a value'}</span>
              <button
                type="button"
                aria-label="Remove condition"
                className="inline-flex size-6 shrink-0 items-center justify-center rounded hover:bg-brand/10"
                onClick={() => {
                  const next = { ...filters.blanks }
                  delete next[key]
                  patchFilters({ blanks: next })
                }}
              >
                <XIcon aria-hidden size={12} weight="bold" />
              </button>
            </span>
          ))}

          <div className="flex flex-wrap items-center gap-1.5">
            <select
              aria-label="Pick a column for a blank / has-value condition"
              value={blankCol}
              onChange={(e) => setBlankCol(e.target.value)}
              className="h-8 max-w-[16rem] rounded-md border border-dashed border-line-strong bg-white px-2 text-[13px] text-ink-2 hover:border-control [field-sizing:content]"
            >
              <option value="">+ Blank / has-value condition…</option>
              {columns
                .filter((c) => c.role !== 'hidden' && !(c.key in filters.blanks))
                .map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
            </select>
            {blankCol && (
              <>
                {(['blank', 'filled'] as const).map((mode) => (
                  <Button
                    key={mode}
                    onClick={() => {
                      patchFilters({ blanks: { ...filters.blanks, [blankCol]: mode } })
                      setBlankCol('')
                    }}
                  >
                    {mode === 'blank' ? 'is blank' : 'has a value'}
                  </Button>
                ))}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
