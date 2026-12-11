import { useEffect, useState } from 'react'
import { CaretDownIcon, CaretLeftIcon, CaretRightIcon, CaretUpDownIcon, CaretUpIcon, FunnelSimpleIcon } from '@phosphor-icons/react'
import { FilterBar } from '../components/FilterBar'
import { ExportButtons } from '../components/ExportButtons'
import { Alert, Button, PageHeader, Skeleton, selectSmCls } from '../components/ui'
import { fmtCell, fmtNum } from '../lib/format'
import { usePost, useScope } from '../lib/scope'
import type { Row } from '../lib/types'

type RowsResponse = { total: number; page: number; page_size: number; rows: Row[] }

export function DataPage() {
  const { body, schema, fileIds } = useScope()
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  const [sort, setSort] = useState<{ key: string; order: 'asc' | 'desc' } | null>(null)

  const bodyKey = JSON.stringify(body)
  useEffect(() => setPage(1), [bodyKey, pageSize, sort])

  const request = body ? { ...body, page, page_size: pageSize, sort: sort?.key ?? null, order: sort?.order ?? 'asc' } : null
  const { data, loading, error } = usePost<RowsResponse>('/data/rows', request)
  const columns = (schema?.columns ?? []).filter((c) => c.role !== 'hidden')
  const multiFile = fileIds.length > 1
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1
  const first = data ? (data.page - 1) * data.page_size + 1 : 0
  const last = data ? Math.min(data.total, data.page * data.page_size) : 0

  const toggleSort = (key: string) =>
    setSort((s) => (s?.key !== key ? { key, order: 'asc' } : s.order === 'asc' ? { key, order: 'desc' } : null))

  const th = 'border-b border-line px-3 py-2 font-medium'

  return (
    <div className="space-y-4">
      <PageHeader title="Data & filters" />
      <FilterBar />
      {error && <Alert>{error}</Alert>}
      {body && (
        <section aria-labelledby="results-heading" className="overflow-hidden rounded-lg border border-line bg-white">
          <header className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-line-soft px-4 py-2">
            <h2 id="results-heading" className="text-sm font-semibold text-ink">
              Results{' '}
              {data && <span className="font-normal tabular-nums text-ink-2">{fmtNum(data.total)} rows</span>}
            </h2>
            <ExportButtons />
          </header>
          {!data && loading ? (
            <div className="space-y-3 p-4" role="status" aria-label="Loading rows">
              {Array.from({ length: 8 }, (_, i) => (
                <Skeleton key={i} className="h-4 w-full" />
              ))}
            </div>
          ) : (
            <div aria-busy={loading} className={`max-h-[65vh] overflow-auto transition-opacity ${loading ? 'opacity-60' : ''}`}>
              <table className="min-w-full text-sm">
                <thead className="sticky top-0 z-10 bg-sunken">
                  <tr className="text-left text-xs text-ink-2">
                    <th className={`${th} w-px text-right`}>#</th>
                    {multiFile && <th className={th}>File</th>}
                    {columns.map((c) => {
                      const dir = sort?.key === c.key ? sort.order : null
                      const SortIcon = dir === 'asc' ? CaretUpIcon : dir === 'desc' ? CaretDownIcon : CaretUpDownIcon
                      return (
                        <th
                          key={c.key}
                          aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'}
                          className={`${th} ${c.type === 'number' ? 'text-right' : ''}`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleSort(c.key)}
                            className={`group inline-flex max-w-[14rem] items-center gap-1 rounded text-left hover:text-ink ${dir ? 'text-ink' : ''}`}
                            title={c.label}
                          >
                            <span className="line-clamp-2">{c.label}</span>
                            <SortIcon
                              aria-hidden
                              size={12}
                              weight={dir ? 'bold' : 'regular'}
                              className={`shrink-0 ${dir ? 'text-brand' : 'opacity-60 group-hover:opacity-100'}`}
                            />
                          </button>
                        </th>
                      )
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {data?.rows.map((r, i) => (
                    <tr key={`${r._file}-${r._row}`} className="hover:bg-sunken">
                      <td className="px-3 py-1.5 text-right text-xs tabular-nums text-ink-2">{(data.page - 1) * data.page_size + i + 1}</td>
                      {multiFile && <td className="whitespace-nowrap px-3 py-1.5 text-ink-2">{r._file_name}</td>}
                      {columns.map((c) => (
                        <td
                          key={c.key}
                          className={`whitespace-nowrap px-3 py-1.5 ${c.type === 'number' ? 'text-right tabular-nums' : ''} ${
                            c.role === 'id' ? 'font-mono text-[13px]' : ''
                          } ${c.type === 'date' ? 'tabular-nums' : ''}`}
                        >
                          {fmtCell(c, r[c.key])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {data && data.total === 0 && (
                <div className="flex flex-col items-center gap-2 px-4 py-12 text-center text-sm text-ink-2">
                  <FunnelSimpleIcon aria-hidden size={28} />
                  No rows match the filters
                </div>
              )}
            </div>
          )}
          {data && data.total > 0 && (
            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft px-4 py-2 text-sm">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-ink-2">
                <label className="flex items-center gap-2">
                  Rows per page
                  <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} className={selectSmCls}>
                    {[25, 50, 100, 200].map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
                <span className="tabular-nums">
                  Showing {fmtNum(first)}-{fmtNum(last)} of {fmtNum(data.total)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={() => setPage((p) => p - 1)} disabled={page <= 1}>
                  <CaretLeftIcon aria-hidden size={14} />
                  Previous
                </Button>
                <span className="tabular-nums text-ink-2">
                  Page {page} of {pages}
                </span>
                <Button size="sm" onClick={() => setPage((p) => p + 1)} disabled={page >= pages}>
                  Next
                  <CaretRightIcon aria-hidden size={14} />
                </Button>
              </div>
            </footer>
          )}
        </section>
      )}
    </div>
  )
}
