export const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, '') + '/api'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

let onUnauthorized: () => void = () => {}
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn
}

type Options = { method?: string; body?: unknown; form?: FormData; signal?: AbortSignal }

async function request(path: string, opts: Options = {}): Promise<Response> {
  const headers: Record<string, string> = {}
  let body: BodyInit | undefined
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  } else if (opts.form) {
    body = opts.form
  }
  const res = await fetch(API_BASE + path, {
    method: opts.method ?? (body ? 'POST' : 'GET'),
    credentials: 'same-origin',
    headers,
    body,
    signal: opts.signal,
  })
  if (res.status === 401 && !path.startsWith('/auth/login')) onUnauthorized()
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`
    try {
      const data = await res.json()
      if (typeof data.detail === 'string') message = data.detail
      else if (Array.isArray(data.detail)) message = data.detail.map((d: { msg: string }) => d.msg).join(', ')
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, message)
  }
  return res
}

export async function api<T>(path: string, opts: Options = {}): Promise<T> {
  const res = await request(path, opts)
  return (res.status === 204 ? undefined : await res.json()) as T
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** POST a body and save the file the server returns. */
export async function downloadPost(path: string, body: unknown, fallbackName: string) {
  const res = await request(path, { body })
  const disposition = res.headers.get('Content-Disposition') ?? ''
  const name = /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? fallbackName
  saveBlob(await res.blob(), name)
}

export const fileDownloadUrl = (id: number) => `${API_BASE}/files/${id}/download`
