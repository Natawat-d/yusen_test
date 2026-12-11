import { useState } from 'react'
import { ArrowRightIcon, PlusIcon } from '@phosphor-icons/react'
import { api } from '../lib/api'
import { ROLE_LABELS, ROLES_BY_TYPE } from '../lib/format'
import type { Column, DatasetConfig, FileInfo, LeadTime } from '../lib/types'
import { Alert, Button, Field, Modal, inputCls, useConfirm } from './ui'

const TYPE_LABELS = { date: 'Date', number: 'Number', text: 'Text' }

/** Edit how a file is read: column roles/labels and the counting config. */
export function ColumnSettings({ file, onClose, onSaved }: { file: FileInfo; onClose: () => void; onSaved: () => Promise<void> }) {
  const [columns, setColumns] = useState<Column[]>(file.columns)
  const [config, setConfig] = useState<DatasetConfig>(file.config)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { confirm, dialog } = useConfirm()
  const readOnly = !file.can_edit

  const dates = columns.filter((c) => c.role === 'date')
  const visible = columns.filter((c) => c.role !== 'hidden')
  const setCol = (key: string, patch: Partial<Column>) => setColumns((cs) => cs.map((c) => (c.key === key ? { ...c, ...patch } : c)))

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await api(`/files/${file.id}/settings`, {
        method: 'PUT',
        body: { columns: columns.map((c) => ({ key: c.key, role: c.role, label: c.label })), config },
      })
      await onSaved()
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const reset = async () => {
    if (!(await confirm('Re-detect columns from the original file? Your changes to these settings will be lost.'))) return
    setBusy(true)
    try {
      await api(`/files/${file.id}/settings/reset`, { method: 'POST' })
      await onSaved()
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const keySelect = (value: string | null, onChange: (v: string | null) => void, options: Column[], empty: string) => (
    <select disabled={readOnly} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} className={inputCls}>
      <option value="">{empty}</option>
      {options.map((c) => (
        <option key={c.key} value={c.key}>
          {c.label}
        </option>
      ))}
    </select>
  )

  const footer = (
    <div className="space-y-2">
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!readOnly ? (
          <Button variant="ghost" disabled={busy} onClick={reset}>
            Re-detect from file
          </Button>
        ) : (
          <span className="text-sm text-ink-2">Read only: only the uploader or an admin can edit</span>
        )}
        <div className="flex gap-2">
          <Button onClick={onClose}>Close</Button>
          {!readOnly && (
            <Button variant="primary" disabled={busy} onClick={save}>
              Save
            </Button>
          )}
        </div>
      </div>
    </div>
  )

  const sectionTitle = 'mb-2 text-sm font-semibold text-ink'

  return (
    <Modal open onClose={onClose} title={`Column settings: ${file.display_name}`} wide footer={footer}>
      <div className="space-y-6">
        {file.config.profile === 'shipment' && (
          <Alert kind="info">Shipment layout detected. Defaults are set (distinct containers, Cartons/CBM once per Job, lead times); change them below.</Alert>
        )}

        <section>
          <h3 className={sectionTitle}>How to count</h3>
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Count distinct values of" hint="e.g. container no. Empty = count rows">
              {keySelect(config.count_key, (v) => setConfig({ ...config, count_key: v }), visible, '(count rows)')}
            </Field>
            <Field label="Numbers repeat on every row of…" hint="e.g. Cartons repeat on every container of a Job → summed once per Job">
              {keySelect(config.measure_key, (v) => setConfig({ ...config, measure_key: v }), visible, '(sum every row)')}
            </Field>
            <Field label="Default date column for the filter">
              {keySelect(config.date_filter, (v) => setConfig({ ...config, date_filter: v }), dates, '(none)')}
            </Field>
          </div>
        </section>

        {dates.length > 0 && (
          <section>
            <h3 className={sectionTitle}>
              Timeline lines <span className="font-normal text-ink-2">(up to 4)</span>
            </h3>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-x-4 gap-y-1.5">
              {dates.map((c) => {
                const on = config.date_series.includes(c.key)
                return (
                  <label key={c.key} className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5 shrink-0"
                      disabled={readOnly || (!on && config.date_series.length >= 4)}
                      checked={on}
                      onChange={() =>
                        setConfig({
                          ...config,
                          date_series: on ? config.date_series.filter((k) => k !== c.key) : [...config.date_series, c.key],
                        })
                      }
                    />
                    {c.label}
                  </label>
                )
              })}
            </div>
          </section>
        )}

        {dates.length > 1 && (
          <section>
            <h3 className={sectionTitle}>
              Lead times <span className="font-normal text-ink-2">(average gap between two date columns)</span>
            </h3>
            <div className="space-y-2">
              {config.lead_times.map((lt, i) => {
                const update = (patch: Partial<LeadTime>) =>
                  setConfig({ ...config, lead_times: config.lead_times.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
                return (
                  <div key={i} className="grid items-center gap-2 md:grid-cols-[1fr_auto_1fr_1fr_auto]">
                    {keySelect(lt.start, (v) => update({ start: v ?? '' }), dates, 'Start…')}
                    <ArrowRightIcon aria-hidden size={16} className="mx-auto hidden text-ink-2 md:block" />
                    {keySelect(lt.end, (v) => update({ end: v ?? '' }), dates, 'End…')}
                    <input disabled={readOnly} aria-label="Lead time name" value={lt.label} onChange={(e) => update({ label: e.target.value })} placeholder="Name" className={inputCls} />
                    {!readOnly && (
                      <Button variant="ghost" onClick={() => setConfig({ ...config, lead_times: config.lead_times.filter((_, j) => j !== i) })}>
                        Delete
                      </Button>
                    )}
                  </div>
                )
              })}
              {!readOnly && config.lead_times.length < 8 && (
                <Button onClick={() => setConfig({ ...config, lead_times: [...config.lead_times, { start: dates[0].key, end: dates[1].key, label: '' }] })}>
                  <PlusIcon aria-hidden size={14} />
                  Add lead time
                </Button>
              )}
            </div>
          </section>
        )}

        <section>
          <h3 className={sectionTitle}>
            Columns <span className="font-normal text-ink-2">({columns.length})</span>
          </h3>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-ink-2">
                  <th className="py-1.5 pr-3 font-medium">Display name</th>
                  <th className="py-1.5 pr-3 font-medium">Type</th>
                  <th className="py-1.5 pr-3 font-medium">Use as</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {columns.map((c) => (
                  <tr key={c.key}>
                    <td className="py-1.5 pr-3">
                      <input disabled={readOnly} aria-label={`Column name ${c.key}`} value={c.label} onChange={(e) => setCol(c.key, { label: e.target.value })} className={inputCls} />
                    </td>
                    <td className="whitespace-nowrap py-1.5 pr-3 text-ink-2">{TYPE_LABELS[c.type]}</td>
                    <td className="py-1.5 pr-3">
                      <select disabled={readOnly} aria-label={`Role of ${c.label}`} value={c.role} onChange={(e) => setCol(c.key, { role: e.target.value as Column['role'] })} className={inputCls}>
                        {ROLES_BY_TYPE[c.type].map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABELS[r]}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

      </div>
      {dialog}
    </Modal>
  )
}
