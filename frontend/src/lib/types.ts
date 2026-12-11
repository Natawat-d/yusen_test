export type User = {
  id: number
  username: string
  display_name: string
  role: 'admin' | 'user'
  is_active: boolean
  created_at: string
  last_login_at: string | null
}

export type ColumnType = 'date' | 'number' | 'text'
export type ColumnRole = 'date' | 'category' | 'measure' | 'id' | 'text' | 'hidden'

export type Column = {
  key: string
  label: string
  type: ColumnType
  role: ColumnRole
  values?: string[]
  min?: string | number
  max?: string | number
}

export type LeadTime = { start: string; end: string; label: string }

export type DatasetConfig = {
  profile: string | null
  count_key: string | null
  measure_key: string | null
  date_filter: string | null
  date_series: string[]
  lead_times: LeadTime[]
}

export type FileInfo = {
  id: number
  display_name: string
  original_name: string
  size_bytes: number
  sheet_name: string
  sheet_names: string[]
  header_row: number
  row_count: number
  skipped_rows: number
  warnings: string[]
  columns: Column[]
  config: DatasetConfig
  uploaded_by: string | null
  uploaded_at: string
  can_edit: boolean
  /** Who besides the uploader and admins can see the file. */
  visibility: Visibility
  /** User ids the file is shared with; only filled in for people who can edit it. */
  shared_with: number[]
}

export type Visibility = 'private' | 'everyone' | 'users'

export type DirectoryUser = { id: number; username: string; display_name: string }

export type Metric = { key: string; label: string }

export type Schema = {
  file_ids: number[]
  columns: Column[]
  config: DatasetConfig | Record<string, never>
  metrics: Metric[]
  rows: number
}

export type Filters = {
  date_col: string | null
  date_from: string
  date_to: string
  q: string
  include: Record<string, string[]>
  blanks: Record<string, 'blank' | 'filled'>
}

export type ScopeBody = Omit<Filters, 'date_from' | 'date_to'> & {
  file_ids: number[]
  date_from: string | null
  date_to: string | null
}

export type GroupItem = { label: string; value: string | null; values: Record<string, number> }
export type Group = { key: string; label: string; distinct: number; items: GroupItem[] }

export type Summary = {
  kpis: {
    rows: number
    metrics: Metric[]
    values: Record<string, number>
    measures: { key: string; label: string; sum: number; per_entity: number | null }[]
    lead_times: (LeadTime & { avg_days: number | null; count: number })[]
    milestones: { key: string; label: string; filled: number; total: number }[]
    date_range: { key: string; label: string; min: string; max: string } | null
  }
  groups: Group[]
  timeline: {
    bucket: 'day' | 'week' | 'month'
    series: { key: string; label: string }[]
    points: Record<string, string | number>[]
  }
}

export type Row = Record<string, string | number | null> & { _row: number; _file: number; _file_name: string }
