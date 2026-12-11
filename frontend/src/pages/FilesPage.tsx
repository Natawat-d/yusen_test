import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  DownloadSimpleIcon,
  FileXlsIcon,
  GlobeSimpleIcon,
  LockSimpleIcon,
  PencilSimpleIcon,
  TrashIcon,
  UploadSimpleIcon,
  UsersIcon,
  WarningIcon,
} from '@phosphor-icons/react'
import { ColumnSettings } from '../components/ColumnSettings'
import { SharingDialog } from '../components/SharingDialog'
import { Alert, Button, Card, Modal, PageHeader, iconButtonCls, inputCls, selectSmCls, useConfirm } from '../components/ui'
import { api, fileDownloadUrl } from '../lib/api'
import { fmtBytes, fmtNum, fmtUtc, ROLE_LABELS } from '../lib/format'
import { useScope } from '../lib/scope'
import type { FileInfo } from '../lib/types'

function sharingLabel(f: FileInfo): string {
  if (f.visibility === 'everyone') return 'Everyone'
  if (f.visibility === 'users') return f.can_edit ? `${f.shared_with.length} ${f.shared_with.length === 1 ? 'person' : 'people'}` : 'Shared with you'
  return 'Private'
}

const SHARING_ICON = { everyone: GlobeSimpleIcon, users: UsersIcon, private: LockSimpleIcon }

export function FilesPage() {
  const { files, refreshFiles, setFileIds, reloadSchema } = useScope()
  const navigate = useNavigate()
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [uploaded, setUploaded] = useState<FileInfo | null>(null)
  const [settingsFor, setSettingsFor] = useState<FileInfo | null>(null)
  const [warningsFor, setWarningsFor] = useState<FileInfo | null>(null)
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null)
  const [sharingFor, setSharingFor] = useState<FileInfo | null>(null)
  const { confirm, dialog } = useConfirm()

  /** Runs an action, then refreshes the file list. Returns false (and shows the error) if it failed. */
  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setError(null)
    try {
      await fn()
      await refreshFiles()
      reloadSchema()
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    }
  }

  const removeFile = async (f: FileInfo) => {
    if (!(await confirm(`Delete “${f.display_name}” and its ${fmtNum(f.row_count)} rows? This cannot be undone.`))) return
    const deleted = await run(() => api(`/files/${f.id}`, { method: 'DELETE' }))
    if (deleted && uploaded?.id === f.id) setUploaded(null)
  }

  const upload = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setUploaded(null)
    setError(null)
    try {
      const form = new FormData()
      form.append('file', file)
      const info = await api<FileInfo>('/files', { form })
      setUploaded(info)
      await refreshFiles()
      setFileIds([info.id])
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Files" />
      <Card title="Upload an Excel file">
        <div
          onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); upload(e.dataTransfer.files[0]) }}
          aria-busy={busy}
          className={`flex flex-col items-center justify-center gap-2.5 rounded-lg border border-dashed px-4 py-7 text-center text-sm transition-colors ${
            dragging ? 'border-brand bg-brand-50' : 'border-line-strong bg-sunken'
          }`}
        >
          <FileXlsIcon aria-hidden size={30} className={dragging ? 'text-brand' : 'text-ink-2'} />
          <p className="text-ink">Drop an .xlsx file here, or</p>
          <Button variant="primary" disabled={busy} onClick={() => inputRef.current?.click()}>
            <UploadSimpleIcon aria-hidden size={16} />
            {busy ? 'Reading file…' : 'Choose file'}
          </Button>
          <input ref={inputRef} type="file" accept=".xlsx,.xlsm" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
          <p className="max-w-xl text-xs text-ink-2">
            Any table layout works: the header row, each column's type (date / number / text) and its role are detected automatically.
            You can adjust them later with “Column settings”.
          </p>
        </div>
        {error && <div className="mt-3"><Alert>{error}</Alert></div>}
        {uploaded && (
          <div className="mt-3 space-y-2">
            <Alert kind="success">
              Imported <b>{uploaded.original_name}</b> (sheet “{uploaded.sheet_name}”, header on row {uploaded.header_row}): {fmtNum(uploaded.row_count)} rows,{' '}
              {uploaded.columns.length} columns{uploaded.config.profile === 'shipment' && ' · Shipment layout detected: containers counted once, Cartons/CBM summed once per Job'}.
              {' '}Only you and admins can see it until you share it.
            </Alert>
            {uploaded.warnings.length > 0 && (
              <Alert kind="warning">
                <p className="font-medium">Data quality notes ({uploaded.warnings.length})</p>
                <ul className="list-disc pl-5">
                  {uploaded.warnings.map((w) => <li key={w}>{w}</li>)}
                </ul>
              </Alert>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => navigate('/')}>Open dashboard</Button>
              <Button onClick={() => setSettingsFor(uploaded)}>Column settings</Button>
              <Button onClick={() => setSharingFor(uploaded)}>Sharing</Button>
              <Button variant="danger" onClick={() => removeFile(uploaded)}>
                <TrashIcon aria-hidden size={16} />
                Remove this upload
              </Button>
            </div>
          </div>
        )}
      </Card>

      <Card title={`Files you can see (${files.length})`} flush>
        {files.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-ink-2">No files yet</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-line-soft bg-sunken text-left text-xs text-ink-2">
                  <th className="py-2 pl-4 pr-3 font-medium">Name</th>
                  <th className="py-2 pr-3 font-medium">Sheet</th>
                  <th className="py-2 pr-3 text-right font-medium">Rows</th>
                  <th className="py-2 pr-3 font-medium">Columns</th>
                  <th className="py-2 pr-3 font-medium">Uploaded by</th>
                  <th className="py-2 pr-3 font-medium">Visible to</th>
                  <th className="py-2 pr-3 font-medium">Uploaded</th>
                  <th className="py-2 pr-4 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {files.map((f) => {
                  const SharingIcon = SHARING_ICON[f.visibility] ?? LockSimpleIcon
                  return (
                  <tr key={f.id} className="align-top hover:bg-sunken/60">
                    <td className="py-2.5 pl-4 pr-3">
                      {renaming?.id === f.id ? (
                        <form
                          className="flex gap-1"
                          onSubmit={(e) => {
                            e.preventDefault()
                            run(() => api(`/files/${f.id}`, { method: 'PATCH', body: { display_name: renaming.name } })).then(() => setRenaming(null))
                          }}
                        >
                          <input autoFocus aria-label="File name" value={renaming.name} onChange={(e) => setRenaming({ id: f.id, name: e.target.value })} className={`${inputCls} min-w-[12rem]`} />
                          <Button type="submit" variant="primary">Save</Button>
                          <Button variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button>
                        </form>
                      ) : (
                        <>
                          <div className="font-medium text-ink">{f.display_name}</div>
                          <div className="text-xs text-ink-2">{f.original_name} · {fmtBytes(f.size_bytes)}</div>
                          {f.warnings.length > 0 && (
                            <button
                              type="button"
                              className="mt-0.5 inline-flex items-center gap-1 rounded text-xs font-medium text-amber-700 hover:underline"
                              onClick={() => setWarningsFor(f)}
                            >
                              <WarningIcon aria-hidden size={13} weight="fill" />
                              {f.warnings.length} data notes
                            </button>
                          )}
                        </>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      {f.sheet_names.length > 1 && f.can_edit ? (
                        <select
                          aria-label="Sheet to import"
                          value={f.sheet_name}
                          onChange={(e) => run(() => api(`/files/${f.id}`, { method: 'PATCH', body: { sheet_name: e.target.value } }))}
                          className={selectSmCls}
                        >
                          {f.sheet_names.map((s) => <option key={s}>{s}</option>)}
                        </select>
                      ) : (
                        f.sheet_name
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{fmtNum(f.row_count)}</td>
                    <td className="py-2.5 pr-3">
                      <div className="flex max-w-[15rem] flex-wrap gap-1">
                        {Object.entries(
                          f.columns.reduce<Record<string, number>>((acc, c) => ({ ...acc, [c.role]: (acc[c.role] ?? 0) + 1 }), {}),
                        ).map(([role, n]) => (
                          <span key={role} className="whitespace-nowrap rounded bg-sunken px-1.5 py-0.5 text-xs text-ink-2 ring-1 ring-inset ring-line-soft">
                            {ROLE_LABELS[role]?.split(' ')[0] ?? role} <span className="font-medium tabular-nums text-ink">{n}</span>
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">{f.uploaded_by ?? '–'}</td>
                    <td className="whitespace-nowrap py-2.5 pr-3">
                      <span className="inline-flex items-center gap-1.5">
                        <SharingIcon aria-hidden size={14} className="text-ink-2" />
                        {sharingLabel(f)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 tabular-nums">{fmtUtc(f.uploaded_at)}</td>
                    <td className="py-2 pr-4">
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" onClick={() => { setFileIds([f.id]); navigate('/') }}>Open</Button>
                        <Button size="sm" onClick={() => setSettingsFor(f)}>{f.can_edit ? 'Column settings' : 'View columns'}</Button>
                        {f.can_edit && <Button size="sm" onClick={() => setSharingFor(f)}>Sharing</Button>}
                        <a
                          href={fileDownloadUrl(f.id)}
                          aria-label={`Download original: ${f.display_name}`}
                          title="Download original"
                          className={iconButtonCls}
                        >
                          <DownloadSimpleIcon aria-hidden size={16} />
                        </a>
                        {f.can_edit && (
                          <>
                            <button
                              type="button"
                              aria-label={`Rename ${f.display_name}`}
                              title="Rename"
                              className={iconButtonCls}
                              onClick={() => setRenaming({ id: f.id, name: f.display_name })}
                            >
                              <PencilSimpleIcon aria-hidden size={16} />
                            </button>
                            <Button size="sm" variant="danger" aria-label={`Delete ${f.display_name}`} onClick={() => removeFile(f)}>
                              <TrashIcon aria-hidden size={16} />
                              Delete
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={!!warningsFor} onClose={() => setWarningsFor(null)} title={`Data notes: ${warningsFor?.display_name ?? ''}`} wide>
        <ul className="list-disc space-y-1.5 pl-5 text-sm marker:text-ink-2">
          {warningsFor?.warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      </Modal>

      {settingsFor && (
        <ColumnSettings
          file={settingsFor}
          onClose={() => setSettingsFor(null)}
          onSaved={async () => {
            await refreshFiles()
            reloadSchema()
          }}
        />
      )}
      {sharingFor && (
        <SharingDialog
          file={sharingFor}
          onClose={() => setSharingFor(null)}
          onSaved={async () => {
            await refreshFiles()
            reloadSchema()
          }}
        />
      )}
      {dialog}
    </div>
  )
}
