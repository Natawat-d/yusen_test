import { useRef, useState, type ReactNode } from 'react'
import { DownloadSimpleIcon } from '@phosphor-icons/react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { saveBlob } from '../lib/api'
import { fmtDate, fmtNum } from '../lib/format'
import type { Group, Metric, Summary } from '../lib/types'

/** Validated categorical order (CVD-safe adjacent pairs); colour follows the series' position in the config. */
export const SERIES_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600']
const GRID = '#e7e7e7'
const AXIS = '#c2c2c2'
const INK = '#191919'
const INK_2 = '#666666'

type LegendItem = { label: string; color: string }

/** Rasterise the chart SVG (plus title and legend) to a PNG download. */
async function exportPng(container: HTMLElement, title: string, legend: LegendItem[]) {
  const svg = container.querySelector('svg.recharts-surface') as SVGSVGElement | null
  if (!svg) return
  const { width, height } = svg.getBoundingClientRect()
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.setAttribute('width', String(width))
  clone.setAttribute('height', String(height))
  const font = getComputedStyle(container).fontFamily
  clone.setAttribute('style', `font-family:${font};font-size:12px`)
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml;charset=utf-8' }))
  const img = new Image()
  await new Promise((resolve, reject) => {
    img.onload = resolve
    img.onerror = reject
    img.src = url
  })
  const scale = 2
  const header = 36 + (legend.length > 1 ? 22 : 0)
  const canvas = document.createElement('canvas')
  canvas.width = (width + 32) * scale
  canvas.height = (height + header + 16) * scale
  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width + 32, height + header + 16)
  ctx.fillStyle = '#191919'
  ctx.font = `600 15px ${font}`
  ctx.fillText(title, 16, 24)
  let x = 16
  if (legend.length > 1) {
    ctx.font = `12px ${font}`
    for (const item of legend) {
      ctx.fillStyle = item.color
      ctx.fillRect(x, 42, 14, 3)
      ctx.fillStyle = INK_2
      ctx.fillText(item.label, x + 20, 47)
      x += ctx.measureText(item.label).width + 40
    }
  }
  ctx.drawImage(img, 16, header, width, height)
  URL.revokeObjectURL(url)
  canvas.toBlob((blob) => blob && saveBlob(blob, `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim()}.png`), 'image/png')
}

/** Card wrapper: title, legend, PNG export and a table view twin for every chart. */
export function ChartCard({
  title,
  subtitle,
  legend = [],
  table,
  children,
  heading: Heading = 'h3',
}: {
  title: string
  subtitle?: string
  legend?: LegendItem[]
  table: { headers: string[]; rows: (string | number)[][] }
  children: ReactNode
  heading?: 'h2' | 'h3'
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [asTable, setAsTable] = useState(false)
  return (
    <section className="break-inside-avoid rounded-lg border border-line bg-white">
      <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 px-4 pt-3">
        <div className="min-w-[min(100%,13rem)] flex-1">
          <Heading className="text-sm font-semibold text-ink">{title}</Heading>
          {subtitle && <p className="text-xs text-ink-2">{subtitle}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5 print:hidden">
          <div role="group" aria-label={`${title}: view as`} className="inline-flex rounded-md border border-line-strong p-0.5">
            {(['Chart', 'Table'] as const).map((view) => {
              const pressed = (view === 'Table') === asTable
              return (
                <button
                  key={view}
                  type="button"
                  aria-pressed={pressed}
                  onClick={() => setAsTable(view === 'Table')}
                  className={`h-6 rounded-[4px] px-2 text-xs font-medium transition-colors ${pressed ? 'bg-brand-50 text-brand' : 'text-ink-2 hover:text-ink'}`}
                >
                  {view}
                </button>
              )
            })}
          </div>
          {!asTable && (
            <button
              type="button"
              title="Download this chart as a PNG image"
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-ink-2 hover:bg-ink/5 hover:text-ink"
              onClick={() => ref.current && exportPng(ref.current, title, legend)}
            >
              <DownloadSimpleIcon aria-hidden size={14} />
              PNG
            </button>
          )}
        </div>
      </header>
      {!asTable && legend.length > 1 && (
        <ul aria-label="Legend" className="flex flex-wrap gap-x-4 gap-y-1 px-4 pt-2 text-xs text-ink-2">
          {legend.map((item) => (
            <li key={item.label} className="flex items-center gap-1.5">
              <span aria-hidden className="h-[3px] w-3.5 rounded-full" style={{ background: item.color }} />
              {item.label}
            </li>
          ))}
        </ul>
      )}
      <div ref={ref} className="px-2 pb-3 pt-2">
        {asTable ? <DataTable headers={table.headers} rows={table.rows} /> : children}
      </div>
    </section>
  )
}

export function DataTable({ headers, rows }: { headers: string[]; rows: (string | number)[][] }) {
  return (
    <div className="max-h-80 overflow-auto px-2">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-white">
          <tr className="border-b border-line text-left text-xs text-ink-2">
            {headers.map((h, i) => (
              <th key={i} className={`py-1.5 pr-3 font-medium ${i ? 'text-right' : ''}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line-soft">
          {rows.map((r, i) => (
            <tr key={i} className="hover:bg-sunken">
              {r.map((v, j) => (
                <td key={j} className={`py-1 pr-3 ${j ? 'text-right tabular-nums' : ''}`}>
                  {typeof v === 'number' ? fmtNum(v) : v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const tooltipStyle = {
  contentStyle: { borderRadius: 8, border: '1px solid #dde1e6', fontSize: 12, boxShadow: '0 1px 2px rgba(16,32,56,0.06), 0 8px 24px rgba(16,32,56,0.12)' },
  labelStyle: { color: INK, fontWeight: 600, marginBottom: 2 },
  itemStyle: { color: INK, padding: 0 },
}

const BUCKET_LABEL = { day: 'Per day', week: 'Per week (starting Monday)', month: 'Per month' }

export function TimelineChart({ timeline, unitLabel }: { timeline: Summary['timeline']; unitLabel: string }) {
  const { series, points, bucket } = timeline
  if (!series.length) return null
  const legend = series.map((s, i) => ({ label: s.label, color: SERIES_COLORS[i % SERIES_COLORS.length] }))
  const fmtTick = (d: string) => (bucket === 'month' ? d.slice(0, 7) : fmtDate(d).slice(0, 5))
  return (
    <ChartCard
      heading="h2"
      title={`${unitLabel} by date`}
      subtitle={`${BUCKET_LABEL[bucket]}, one line per date column`}
      legend={legend}
      table={{
        headers: ['Date', ...series.map((s) => s.label)],
        rows: points.map((p) => [fmtDate(String(p.date)), ...series.map((s) => Number(p[s.key]))]),
      }}
    >
      {points.length === 0 ? (
        <p className="px-2 py-8 text-center text-sm text-ink-2">No dates in the filtered data</p>
      ) : (
        <ResponsiveContainer width="100%" height={300}>
          <LineChart data={points} margin={{ top: 8, right: 24, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="date" tickFormatter={fmtTick} stroke={AXIS} tick={{ fill: INK_2, fontSize: 12 }} tickLine={false} minTickGap={16} />
            <YAxis allowDecimals={false} stroke={AXIS} tick={{ fill: INK_2, fontSize: 12 }} tickLine={false} axisLine={false} width={44} />
            <Tooltip {...tooltipStyle} labelFormatter={(d) => fmtDate(String(d))} formatter={(v) => fmtNum(Number(v))} />
            {series.map((s, i) => (
              <Line
                key={s.key}
                type="linear"
                dataKey={s.key}
                name={s.label}
                stroke={SERIES_COLORS[i % SERIES_COLORS.length]}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                dot={points.length <= 40 ? { r: 3, strokeWidth: 2, fill: '#fff' } : false}
                activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      )}
    </ChartCard>
  )
}

const truncate = (s: string) => (s.length > 26 ? s.slice(0, 25) + '…' : s)

/** Category label on the bar chart axis: one line, truncated, full text on hover. */
function CategoryTick({ x, y, payload }: { x?: number | string; y?: number | string; payload?: { value?: unknown } }) {
  const label = String(payload?.value ?? '')
  return (
    <text x={x} y={y} dy="0.355em" textAnchor="end" fill={INK} fontSize={12}>
      <title>{label}</title>
      {truncate(label)}
    </text>
  )
}

/** Ranked horizontal bars for one category column. */
export function GroupChart({ group, metric }: { group: Group; metric: Metric }) {
  const data = group.items.map((i) => ({ label: i.label, value: i.values[metric.key] ?? 0 }))
  const longest = Math.max(...data.map((d) => Math.min(d.label.length, 26)), 4)
  const yWidth = Math.min(184, longest * 7 + 16)
  const height = data.length * 28 + 36
  return (
    <ChartCard
      title={group.label}
      subtitle={`${metric.label} · ${group.distinct} values`}
      table={{ headers: [group.label, metric.label], rows: data.map((d) => [d.label, d.value]) }}
    >
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 56, bottom: 4, left: 4 }} barCategoryGap={6}>
          <CartesianGrid horizontal={false} stroke={GRID} />
          <XAxis type="number" stroke={AXIS} tick={{ fill: INK_2, fontSize: 11 }} tickLine={false} tickFormatter={(v) => fmtNum(Number(v))} />
          <YAxis type="category" dataKey="label" width={yWidth} stroke={AXIS} tick={CategoryTick} tickLine={false} interval={0} />
          <Tooltip {...tooltipStyle} cursor={{ fill: 'rgba(37,125,224,0.06)' }} formatter={(v) => [fmtNum(Number(v)), metric.label]} />
          <Bar dataKey="value" name={metric.label} fill={SERIES_COLORS[0]} radius={[0, 2, 2, 0]} maxBarSize={16} isAnimationActive={false}>
            <LabelList dataKey="value" position="right" formatter={(v: unknown) => fmtNum(Number(v))} style={{ fill: INK_2, fontSize: 12 }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  )
}

/** One cell of the KPI strip (SummaryView draws the hairlines between cells). */
export function StatTile({ label, value, unit, note }: { label: string; value: string; unit?: string; note?: string }) {
  return (
    // Label may take two lines; it absorbs the spare height so values line up across a row.
    <div className="flex min-w-0 flex-col border-l border-t border-line-soft px-4 py-3">
      <div className="flex-1">
        <div className="line-clamp-2 text-xs text-ink-2" title={label}>
          {label}
        </div>
      </div>
      <div className="mt-1 flex items-baseline gap-1 text-[1.625rem] font-semibold leading-tight tracking-tight tabular-nums text-ink">
        {value}
        {unit && <span className="text-sm font-normal tracking-normal text-ink-2">{unit}</span>}
      </div>
      <div className="mt-0.5 min-h-4 truncate text-xs text-ink-2" title={note}>
        {note}
      </div>
    </div>
  )
}

/** How many units already reached each timeline date (e.g. delivered 50 / 91). */
export function Milestones({ items, unitLabel }: { items: Summary['kpis']['milestones']; unitLabel: string }) {
  if (!items.length) return null
  return (
    <section className="break-inside-avoid rounded-lg border border-line bg-white px-4 py-3">
      <h2 className="text-sm font-semibold text-ink">Progress</h2>
      <p className="mb-3 text-xs text-ink-2">{unitLabel} with a date</p>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-x-8 gap-y-4">
        {items.map((m) => {
          const pct = m.total ? (m.filled / m.total) * 100 : 0
          return (
            <li key={m.key} className="min-w-0">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-ink" title={m.label}>
                  {m.label}
                </span>
                <span className="shrink-0 font-semibold tabular-nums text-ink">{fmtNum(pct, 0)}%</span>
              </div>
              <div aria-hidden className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line-soft">
                <div className="h-full rounded-full" style={{ width: `${pct}%`, background: SERIES_COLORS[0] }} />
              </div>
              <div className="mt-1 text-xs tabular-nums text-ink-2">
                {fmtNum(m.filled)} of {fmtNum(m.total)}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
