import { useState } from 'react'
import { FileCsvIcon, FileXlsIcon, PrinterIcon, WarningCircleIcon } from '@phosphor-icons/react'
import { downloadPost } from '../lib/api'
import { useScope } from '../lib/scope'
import { Button } from './ui'

/** Excel report / CSV of the current filters (built on the server). */
export function ExportButtons({ print = false }: { print?: boolean }) {
  const { body } = useScope()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = async (format: 'xlsx' | 'csv') => {
    if (!body) return
    setBusy(format)
    setError(null)
    try {
      await downloadPost('/data/export', { ...body, format }, `report.${format}`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      {error && (
        <span role="alert" className="flex items-center gap-1 text-sm text-red-700">
          <WarningCircleIcon aria-hidden size={16} weight="fill" />
          {error}
        </span>
      )}
      <Button variant="primary" disabled={!body || !!busy} onClick={() => run('xlsx')}>
        <FileXlsIcon aria-hidden size={16} />
        {busy === 'xlsx' ? 'Building…' : 'Export Excel (report + charts)'}
      </Button>
      <Button disabled={!body || !!busy} onClick={() => run('csv')}>
        <FileCsvIcon aria-hidden size={16} />
        {busy === 'csv' ? 'Building…' : 'Export CSV'}
      </Button>
      {print && (
        <Button onClick={() => window.print()}>
          <PrinterIcon aria-hidden size={16} />
          Print / Save PDF
        </Button>
      )}
    </div>
  )
}
