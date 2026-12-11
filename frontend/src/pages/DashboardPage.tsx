import { FilterBar } from '../components/FilterBar'
import { SummarySkeleton, SummaryView } from '../components/SummaryView'
import { Alert, PageHeader } from '../components/ui'
import { usePost, useScope } from '../lib/scope'
import type { Summary } from '../lib/types'

export function DashboardPage() {
  const { body, files, fileIds } = useScope()
  const { data, loading, error } = usePost<Summary>('/data/summary', body)
  return (
    <div className="space-y-4">
      <PageHeader title="Dashboard" />
      <FilterBar />
      {error && <Alert>{error}</Alert>}
      {files.length > 0 && fileIds.length === 0 && <Alert kind="info">Select at least one file in the "Files" filter</Alert>}
      {!data && loading && <SummarySkeleton />}
      {data && (
        <div aria-busy={loading} className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
          {data.kpis.rows === 0 ? <Alert kind="info">No rows match the filters</Alert> : <SummaryView summary={data} />}
        </div>
      )}
    </div>
  )
}
