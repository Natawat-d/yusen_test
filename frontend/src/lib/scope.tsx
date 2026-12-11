/**
 * Shared "what am I looking at" state: selected files, their schema and the
 * active filters. Dashboard, Data and Report pages all read the same scope,
 * so a filter set on one page carries over to the others.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from './api'
import type { FileInfo, Filters, Schema, ScopeBody } from './types'

const STORAGE_KEY = 'data-report:scope:v1'

export const emptyFilters = (): Filters => ({ date_col: null, date_from: '', date_to: '', q: '', include: {}, blanks: {} })

type ScopeState = {
  files: FileInfo[]
  filesLoaded: boolean
  refreshFiles: () => Promise<FileInfo[]>
  fileIds: number[]
  setFileIds: (ids: number[]) => void
  schema: Schema | null
  reloadSchema: () => void
  filters: Filters
  patchFilters: (patch: Partial<Filters>) => void
  resetFilters: () => void
  /** Debounced request body for /data endpoints (null until the schema is ready). */
  body: ScopeBody | null
}

const ScopeContext = createContext<ScopeState | null>(null)

function loadStored(): { fileIds: number[]; filters: Filters } {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    return { fileIds: Array.isArray(raw.fileIds) ? raw.fileIds : [], filters: { ...emptyFilters(), ...(raw.filters ?? {}) } }
  } catch {
    return { fileIds: [], filters: emptyFilters() }
  }
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return debounced
}

export function ScopeProvider({ children }: { children: ReactNode }) {
  const stored = useRef(loadStored())
  const [files, setFiles] = useState<FileInfo[]>([])
  const [filesLoaded, setFilesLoaded] = useState(false)
  const [fileIds, setFileIdsState] = useState<number[]>(stored.current.fileIds)
  const [filters, setFilters] = useState<Filters>(stored.current.filters)
  const [schema, setSchema] = useState<Schema | null>(null)
  const [schemaVersion, setSchemaVersion] = useState(0)

  const refreshFiles = useCallback(async () => {
    const list = await api<FileInfo[]>('/files')
    setFiles(list)
    setFilesLoaded(true)
    setFileIdsState((ids) => {
      const valid = ids.filter((id) => list.some((f) => f.id === id))
      return valid.length ? valid : list.length ? [list[0].id] : []
    })
    return list
  }, [])

  useEffect(() => {
    refreshFiles().catch(() => setFilesLoaded(true))
  }, [refreshFiles])

  const setFileIds = useCallback((ids: number[]) => setFileIdsState(ids), [])

  // Load the schema of the selected files, then drop filters that no longer apply.
  const idsKey = fileIds.join(',')
  useEffect(() => {
    if (!filesLoaded) return
    if (!fileIds.length) {
      setSchema(null)
      return
    }
    const ctrl = new AbortController()
    api<Schema>('/data/schema', { body: { file_ids: fileIds }, signal: ctrl.signal })
      .then((s) => {
        setSchema(s)
        const keys = new Set(s.columns.map((c) => c.key))
        const dateKeys = new Set(s.columns.filter((c) => c.role === 'date').map((c) => c.key))
        setFilters((f) => ({
          ...f,
          date_col: f.date_col && dateKeys.has(f.date_col) ? f.date_col : (s.config.date_filter ?? null),
          include: Object.fromEntries(Object.entries(f.include).filter(([k]) => keys.has(k))),
          blanks: Object.fromEntries(Object.entries(f.blanks).filter(([k]) => keys.has(k))),
        }))
      })
      .catch(() => undefined)
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, filesLoaded, schemaVersion])

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ fileIds, filters }))
  }, [fileIds, filters])

  const patchFilters = useCallback((patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch })), [])
  const resetFilters = useCallback(
    () => setFilters({ ...emptyFilters(), date_col: schema?.config.date_filter ?? null }),
    [schema],
  )
  const reloadSchema = useCallback(() => setSchemaVersion((v) => v + 1), [])

  const rawBody = useMemo<ScopeBody | null>(() => {
    if (!schema || schema.file_ids.join(',') !== idsKey) return null
    return {
      file_ids: fileIds,
      date_col: filters.date_col,
      date_from: filters.date_from || null,
      date_to: filters.date_to || null,
      q: filters.q,
      include: filters.include,
      blanks: filters.blanks,
    }
  }, [schema, idsKey, fileIds, filters])
  const body = useDebounced(rawBody, 250)

  const value: ScopeState = {
    files,
    filesLoaded,
    refreshFiles,
    fileIds,
    setFileIds,
    schema,
    reloadSchema,
    filters,
    patchFilters,
    resetFilters,
    body,
  }
  return <ScopeContext.Provider value={value}>{children}</ScopeContext.Provider>
}

export function useScope(): ScopeState {
  const ctx = useContext(ScopeContext)
  if (!ctx) throw new Error('useScope outside ScopeProvider')
  return ctx
}

/** POST a scope body to an endpoint; keeps the previous result while reloading. */
export function usePost<T>(path: string, body: object | null) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const key = body ? JSON.stringify(body) : null
  useEffect(() => {
    if (!key) return
    const ctrl = new AbortController()
    setLoading(true)
    api<T>(path, { body: JSON.parse(key), signal: ctrl.signal })
      .then((d) => {
        setData(d)
        setError(null)
      })
      .catch((e: Error) => {
        if (e.name !== 'AbortError') setError(e.message)
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false)
      })
    return () => ctrl.abort()
  }, [path, key])
  return { data, loading, error }
}
