import { useState } from 'react'
import { ChartBarHorizontalIcon } from '@phosphor-icons/react'
import { useAuth } from '../lib/auth'
import { Alert, Button, Field, inputCls } from '../components/ui'

export function LoginPage() {
  const { login } = useAuth()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await login(username, password)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-page px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2.5">
          <span aria-hidden className="flex size-9 items-center justify-center rounded-lg bg-brand text-white">
            <ChartBarHorizontalIcon size={20} weight="bold" />
          </span>
          <div>
            <h1 className="text-lg font-semibold leading-tight tracking-tight text-ink">Data Report</h1>
            <p className="text-sm text-ink-2">Import Excel, filter, chart and export reports</p>
          </div>
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-lg border border-line bg-white p-6 shadow-paper">
          <Field label="Username">
            <input autoFocus autoComplete="username" required value={username} onChange={(e) => setUsername(e.target.value)} className={inputCls} />
          </Field>
          <Field label="Password">
            <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} />
          </Field>
          {error && <Alert>{error}</Alert>}
          <Button type="submit" variant="primary" disabled={busy} className="w-full">
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
        <p className="mt-4 text-center text-xs text-ink-2">No account? Ask an administrator to create one.</p>
      </div>
    </div>
  )
}
