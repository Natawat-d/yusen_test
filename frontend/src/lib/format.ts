import type { Column } from './types'

export function fmtNum(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '–'
  return value.toLocaleString('en-US', { maximumFractionDigits: digits })
}

/** 'YYYY-MM-DDTHH:MM:SS' (naive) -> 'DD/MM/YYYY' or 'DD/MM/YYYY HH:MM'. */
export function fmtDate(iso: string | null | undefined, withTime = true): string {
  if (!iso) return ''
  const [d, t = '00:00:00'] = iso.split('T')
  const [y, m, day] = d.split('-')
  const date = `${day}/${m}/${y}`
  return withTime && !t.startsWith('00:00:00') ? `${date} ${t.slice(0, 5)}` : date
}

/** Server timestamps (created/uploaded) are UTC without a zone suffix. */
export function fmtUtc(iso: string | null | undefined): string {
  if (!iso) return '–'
  const d = new Date(iso.endsWith('Z') ? iso : iso + 'Z')
  return d.toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function fmtCell(col: Column, value: unknown): string {
  if (value === null || value === undefined || value === '') return ''
  if (col.type === 'date' && typeof value === 'string') return fmtDate(value)
  if (col.type === 'number' && typeof value === 'number') return fmtNum(value, 3)
  return String(value)
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function fmtDays(value: number | null): string {
  return value === null ? '–' : `${fmtNum(value, 1)} days`
}

export const blankLabel = (v: string) => (v === '' ? '(blank)' : v)

export const ROLE_LABELS: Record<string, string> = {
  date: 'Date (filter / timeline)',
  category: 'Category (filter / charts)',
  measure: 'Measure (sum)',
  id: 'ID / number (search)',
  text: 'Text (search)',
  hidden: 'Hidden',
}

export const ROLES_BY_TYPE: Record<string, string[]> = {
  date: ['date', 'hidden'],
  number: ['measure', 'category', 'id', 'hidden'],
  text: ['category', 'id', 'text', 'hidden'],
}
