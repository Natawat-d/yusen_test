import { useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { CaretDownIcon, ChartBarHorizontalIcon, KeyIcon, SignOutIcon, UserCircleIcon } from '@phosphor-icons/react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { Alert, Button, Field, Menu, MenuItem, Modal, inputCls } from './ui'

const NAV = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/data', label: 'Data & filters' },
  { to: '/report', label: 'Report' },
  { to: '/files', label: 'Files' },
]

export function Layout() {
  const { user, logout } = useAuth()
  const [pwOpen, setPwOpen] = useState(false)
  const nav = user?.role === 'admin' ? [...NAV, { to: '/users', label: 'Users' }] : NAV
  const name = user?.display_name || user?.username
  return (
    <div className="min-h-[100dvh] bg-page">
      <header className="sticky top-0 z-20 border-b border-line bg-white print:hidden">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-x-6 px-4">
          <span className="flex h-12 items-center gap-2 font-semibold tracking-tight text-ink">
            <span aria-hidden className="flex size-6 items-center justify-center rounded-md bg-brand text-white">
              <ChartBarHorizontalIcon size={15} weight="bold" />
            </span>
            Data Report
          </span>

          <nav
            aria-label="Main menu"
            className="order-last -mx-4 flex w-[calc(100%+2rem)] overflow-x-auto border-t border-line-soft px-2 sm:order-none sm:mx-0 sm:w-auto sm:border-0 sm:px-0"
          >
            {nav.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) =>
                  `relative flex h-11 shrink-0 items-center whitespace-nowrap px-3 text-sm font-medium transition-colors focus-visible:outline-offset-[-2px] sm:h-12 ${
                    isActive
                      ? 'text-brand after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-brand'
                      : 'text-ink-2 hover:text-ink'
                  }`
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto">
            <Menu
              label={`Account: ${name}`}
              triggerClassName="flex h-8 items-center gap-1.5 rounded-md px-2 text-sm text-ink-2 hover:bg-ink/5 hover:text-ink"
              trigger={
                <>
                  <UserCircleIcon size={20} aria-hidden />
                  <span className="hidden max-w-[12rem] truncate sm:inline">{name}</span>
                  {user?.role === 'admin' && (
                    <span className="rounded bg-brand-50 px-1.5 py-0.5 text-[11px] font-medium leading-none text-brand">admin</span>
                  )}
                  <CaretDownIcon size={12} aria-hidden />
                </>
              }
            >
              <div className="border-b border-line-soft px-2.5 pb-2 pt-1.5 text-xs text-ink-2">
                Signed in as <span className="font-medium text-ink">{user?.username}</span>
              </div>
              <div className="pt-1">
                <MenuItem icon={<KeyIcon size={16} />} onClick={() => setPwOpen(true)}>
                  Change password
                </MenuItem>
                <MenuItem icon={<SignOutIcon size={16} />} onClick={logout}>
                  Sign out
                </MenuItem>
              </div>
            </Menu>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[1400px] px-4 pb-10 pt-5">
        <Outlet />
      </main>
      <ChangePassword open={pwOpen} onClose={() => setPwOpen(false)} />
    </div>
  )
}

function ChangePassword({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (next !== confirm) return setMessage({ kind: 'error', text: 'The new passwords do not match' })
    try {
      await api('/auth/change-password', { body: { current_password: current, new_password: next } })
      setMessage({ kind: 'success', text: 'Password changed (other devices were signed out)' })
      setCurrent('')
      setNext('')
      setConfirm('')
    } catch (err) {
      setMessage({ kind: 'error', text: (err as Error).message })
    }
  }
  return (
    <Modal open={open} onClose={() => { setMessage(null); onClose() }} title="Change password">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Current password">
          <input type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} className={inputCls} />
        </Field>
        <Field label="New password" hint="At least 8 characters, with letters and numbers">
          <input type="password" autoComplete="new-password" required value={next} onChange={(e) => setNext(e.target.value)} className={inputCls} />
        </Field>
        <Field label="Confirm new password">
          <input type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputCls} />
        </Field>
        {message && <Alert kind={message.kind}>{message.text}</Alert>}
        <div className="flex justify-end">
          <Button type="submit" variant="primary">Save</Button>
        </div>
      </form>
    </Modal>
  )
}
