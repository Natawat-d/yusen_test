import { ExportButtons } from '../components/ExportButtons'
import { FilterBar } from '../components/FilterBar'
import { SummarySkeleton, SummaryView } from '../components/SummaryView'
import { Alert, PageHeader } from '../components/ui'
import { useAuth } from '../lib/auth'
import { blankLabel } from '../lib/format'
import { usePost, useScope } from '../lib/scope'
import type { Summary } from '../lib/types'

/** Printable report of the current scope; Excel/CSV come from the server. */
export function ReportPage() {
  const { user } = useAuth()
  const { body, schema, files, fileIds, filters } = useScope()
  const { data, loading, error } = usePost<Summary>('/data/summary', body)
  const label = (key: string) => schema?.columns.find((c) => c.key === key)?.label ?? key

  const described: [string, string][] = []
  if (filters.date_col && (filters.date_from || filters.date_to))
    described.push([`Date range (${label(filters.date_col)})`, `${filters.date_from || '…'} to ${filters.date_to || '…'}`])
  if (filters.q) described.push(['Search', filters.q])
  for (const [k, v] of Object.entries(filters.include)) if (v.length) described.push([label(k), v.map(blankLabel).join(', ')])
  for (const [k, v] of Object.entries(filters.blanks)) described.push([label(k), v === 'blank' ? 'is blank' : 'has a value'])

  const meta: [string, string][] = [
    ['Created', `${new Date().toLocaleString('en-GB')} by ${user?.display_name || user?.username}`],
    ['Files', files.filter((f) => fileIds.includes(f.id)).map((f) => f.display_name).join(', ') || '-'],
    ...(described.length ? described : [['Filters', 'None (all data)'] as [string, string]]),
  ]

  return (
    <div className="space-y-4">
      <PageHeader
        title="Report"
        description="This page is the report for the current filters. Print it to PDF, or download Excel (charts plus every row)."
        actions={<ExportButtons print />}
      />
      <FilterBar />
      {error && <Alert>{error}</Alert>}
      {/* The sheet is A4 content width (186 mm) on screen too, so charts print at the size they are drawn. */}
      {!data && loading && (
        <div className="mx-auto max-w-[calc(186mm+3.5rem+2px)] rounded-lg bg-white p-7 shadow-paper">
          <SummarySkeleton />
        </div>
      )}
      {data && (
        <article className="mx-auto max-w-[calc(186mm+3.5rem+2px)] space-y-5 rounded-lg border border-line bg-white p-7 shadow-paper print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none">
          <header className="border-b border-line pb-4">
            <h2 className="text-xl font-semibold tracking-tight text-brand">Data report</h2>
            <dl className="mt-3 grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1 text-sm">
              {meta.map(([k, v], i) => (
                <div key={`${i}-${k}`} className="contents">
                  <dt className="text-ink-2">{k}</dt>
                  <dd className="min-w-0 break-words text-ink">{v}</dd>
                </div>
              ))}
            </dl>
          </header>
          {data.kpis.rows === 0 ? <Alert kind="info">No rows match the filters</Alert> : <SummaryView summary={data} showTables />}
        </article>
      )}
    </div>
  )
}
