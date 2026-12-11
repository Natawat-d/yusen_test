import { useEffect, useState } from 'react'
import { fmtDate, fmtNum } from '../lib/format'
import { useScope } from '../lib/scope'
import type { Summary } from '../lib/types'
import { GroupChart, Milestones, StatTile, TimelineChart } from './charts'
import { Skeleton } from './ui'

/** KPI strip + progress + timeline + one ranked bar chart per category column. */
export function SummaryView({ summary, showTables = false }: { summary: Summary; showTables?: boolean }) {
  const { schema } = useScope()
  const { kpis, groups, timeline } = summary
  const [metricKey, setMetricKey] = useState(kpis.metrics[0]?.key ?? '__units')
  useEffect(() => {
    if (!kpis.metrics.some((m) => m.key === metricKey)) setMetricKey(kpis.metrics[0]?.key ?? '__units')
  }, [kpis.metrics, metricKey])

  const metric = kpis.metrics.find((m) => m.key === metricKey) ?? kpis.metrics[0]
  const unit = kpis.metrics[0]
  const config = schema?.config
  const perLabel = config?.measure_key ? schema?.columns.find((c) => c.key === config.measure_key)?.label : null
  const charted = groups.filter((g) => g.distinct > 1)
  const single = groups.filter((g) => g.distinct === 1)

  const countTiles = kpis.metrics.filter((m) => m.key.startsWith('__'))
  return (
    // Container queries (not viewport breakpoints) so the A4-wide Report page and its printout get the same columns.
    <div className="@container space-y-4">
      <p className="text-xs text-ink-2">
        <span className="font-medium tabular-nums text-ink">{fmtNum(kpis.rows)} rows</span>
        {kpis.date_range && (
          <>
            {' '}
            · {kpis.date_range.label} from <span className="tabular-nums">{fmtDate(kpis.date_range.min)}</span> to{' '}
            <span className="tabular-nums">{fmtDate(kpis.date_range.max)}</span>
          </>
        )}
      </p>

      <section aria-label="Key figures" className="break-inside-avoid overflow-hidden rounded-lg border border-line bg-white">
        <div className="-ml-px -mt-px grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))]">
          {countTiles.map((m) => (
            <StatTile key={m.key} label={m.label} value={fmtNum(kpis.values[m.key])} />
          ))}
          {kpis.measures.map((m) => (
            <StatTile
              key={m.key}
              label={`Sum of ${m.label}`}
              value={fmtNum(m.sum)}
              note={perLabel ? `counted once per ${perLabel}` : undefined}
            />
          ))}
          {kpis.lead_times.map((lt) => (
            <StatTile
              key={lt.label}
              label={`Avg ${lt.label}`}
              value={fmtNum(lt.avg_days, 1)}
              unit={lt.avg_days === null ? undefined : 'days'}
              note={`from ${fmtNum(lt.count)} ${perLabel ?? 'rows'}`}
            />
          ))}
        </div>
      </section>

      <Milestones items={kpis.milestones} unitLabel={unit?.label ?? ''} />

      <TimelineChart timeline={timeline} unitLabel={unit?.label ?? 'Count'} />

      {charted.length > 0 && (
        <section aria-labelledby="breakdown-heading" className="space-y-3 pt-2">
          <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
            <h2 id="breakdown-heading" className="text-sm font-semibold text-ink">
              Breakdown by category
            </h2>
            <div className="flex items-center gap-2 print:hidden">
              <label htmlFor="metric" className="text-sm text-ink-2">
                Group charts show
              </label>
              <select
                id="metric"
                value={metricKey}
                onChange={(e) => setMetricKey(e.target.value)}
                className="h-8 rounded-md border border-control bg-white px-2 text-sm text-ink"
              >
                {kpis.metrics.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid gap-4 @2xl:grid-cols-2">
            {metric && charted.map((g) => <GroupChart key={g.key} group={g} metric={metric} />)}
          </div>
        </section>
      )}

      {single.length > 0 && (
        <p className="text-xs text-ink-2">
          Same value in every row: {single.map((g) => `${g.label} = ${g.items[0]?.label}`).join('; ')}
        </p>
      )}

      {showTables &&
        charted.map((g) => (
          <section key={g.key} className="break-inside-avoid overflow-hidden rounded-lg border border-line bg-white">
            <h3 className="px-4 pb-2 pt-3 text-sm font-semibold text-ink">Table: by {g.label}</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-y border-line-soft bg-sunken text-left text-xs text-ink-2">
                    <th className="px-4 py-1.5 font-medium">{g.label}</th>
                    {kpis.metrics.map((m) => (
                      <th key={m.key} className="px-4 py-1.5 text-right font-medium">
                        {m.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {g.items.map((item) => (
                    <tr key={item.label}>
                      <td className="px-4 py-1.5">{item.label}</td>
                      {kpis.metrics.map((m) => (
                        <td key={m.key} className="px-4 py-1.5 text-right tabular-nums">
                          {fmtNum(item.values[m.key])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
    </div>
  )
}

/** Shape of the summary while the first result loads. */
export function SummarySkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading summary">
      <Skeleton className="h-3 w-56" />
      <div className="overflow-hidden rounded-lg border border-line bg-white">
        <div className="-ml-px -mt-px grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))]">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="space-y-2 border-l border-t border-line-soft px-4 py-3">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-6 w-16" />
          </div>
        ))}
        </div>
      </div>
      <div className="space-y-3 rounded-lg border border-line bg-white p-4">
        <Skeleton className="h-3.5 w-40" />
        <Skeleton className="h-56 w-full" />
      </div>
    </div>
  )
}
