import { useEffect, useState } from 'react'
import { CheckCircleIcon, PauseCircleIcon } from '@phosphor-icons/react'
import { Alert, Button, Card, Field, Modal, PageHeader, inputCls, selectSmCls, useConfirm } from '../components/ui'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { fmtUtc } from '../lib/format'
import type { User } from '../lib/types'

export function UsersPage() {
  const { user: me } = useAuth()
  const [users, setUsers] = useState<User[]>([])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [form, setForm] = useState({ username: '', display_name: '', password: '', role: 'user' })
  const [resetFor, setResetFor] = useState<User | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const { confirm, dialog } = useConfirm()

  const load = () => api<User[]>('/users').then(setUsers).catch((e) => setError(e.message))
  useEffect(() => {
    load()
  }, [])

  const run = async (fn: () => Promise<unknown>, success?: string) => {
    setError(null)
    setNotice(null)
    try {
      await fn()
      await load()
      if (success) setNotice(success)
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    }
  }

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    if (await run(() => api('/users', { body: form }), `Created account ${form.username}`))
      setForm({ username: '', display_name: '', password: '', role: 'user' })
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Users" />
      <Card title="Add user">
        <form onSubmit={create} className="grid items-end gap-3 md:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_10rem_auto]">
          <Field label="Username (login)">
            <input required pattern="[A-Za-z0-9._\-]{3,64}" title="a-z, 0-9, . _ - at least 3 characters" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} className={inputCls} />
          </Field>
          <Field label="Display name">
            <input value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} className={inputCls} />
          </Field>
          <Field label="Initial password">
            <input required type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className={inputCls} />
          </Field>
          <Field label="Role">
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className={inputCls}>
              <option value="user">User</option>
              <option value="admin">Admin</option>
            </select>
          </Field>
          <Button type="submit" variant="primary" className="justify-center">
            Create account
          </Button>
        </form>
        <dl className="mt-3 grid grid-cols-[max-content_1fr] gap-x-2 gap-y-0.5 text-xs text-ink-2">
          <dt className="font-medium text-ink">User:</dt>
          <dd>sees their own files and files shared with them, and edits or deletes only their own</dd>
          <dt className="font-medium text-ink">Admin:</dt>
          <dd>sees and manages every file and all users</dd>
        </dl>
      </Card>

      {error && <Alert>{error}</Alert>}
      {notice && <Alert kind="success">{notice}</Alert>}

      <Card title={`All users (${users.length})`} flush>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-line-soft bg-sunken text-left text-xs text-ink-2">
                <th className="py-2 pl-4 pr-3 font-medium">Username</th>
                <th className="py-2 pr-3 font-medium">Display name</th>
                <th className="py-2 pr-3 font-medium">Role</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 pr-3 font-medium">Last sign-in</th>
                <th className="py-2 pr-4 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {users.map((u) => {
                const self = u.id === me?.id
                return (
                  <tr key={u.id} className="hover:bg-sunken/60">
                    <td className="py-2 pl-4 pr-3 font-medium">{u.username}{self && <span className="ml-1 text-xs font-normal text-ink-2">(you)</span>}</td>
                    <td className="py-2 pr-3">{u.display_name}</td>
                    <td className="py-2 pr-3">
                      <select
                        aria-label={`Role of ${u.username}`}
                        disabled={self}
                        value={u.role}
                        onChange={(e) => run(() => api(`/users/${u.id}`, { method: 'PATCH', body: { role: e.target.value } }))}
                        className={selectSmCls}
                      >
                        <option value="user">User</option>
                        <option value="admin">Admin</option>
                      </select>
                    </td>
                    <td className="py-2 pr-3">
                      {u.is_active ? (
                        <span className="inline-flex items-center gap-1 text-green-700">
                          <CheckCircleIcon aria-hidden size={15} weight="fill" />
                          Active
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-ink-2">
                          <PauseCircleIcon aria-hidden size={15} weight="fill" />
                          Disabled
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3 tabular-nums">{fmtUtc(u.last_login_at)}</td>
                    <td className="py-2 pr-4">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button size="sm" onClick={() => { setResetFor(u); setNewPassword('') }}>Reset password</Button>
                        {!self && (
                          <>
                            <Button size="sm" onClick={() => run(() => api(`/users/${u.id}`, { method: 'PATCH', body: { is_active: !u.is_active } }))}>
                              {u.is_active ? 'Disable' : 'Enable'}
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={async () => {
                                if (await confirm(`Delete account ${u.username}? Files they uploaded are kept.`))
                                  run(() => api(`/users/${u.id}`, { method: 'DELETE' }), `Deleted ${u.username}`)
                              }}
                            >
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
      </Card>

      <Modal open={!!resetFor} onClose={() => setResetFor(null)} title={`Reset password: ${resetFor?.username ?? ''}`}>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault()
            if (resetFor && (await run(() => api(`/users/${resetFor.id}`, { method: 'PATCH', body: { password: newPassword } }), `Password reset for ${resetFor.username}`)))
              setResetFor(null)
          }}
        >
          <Field label="New password" hint="At least 8 characters, with letters and numbers. The user is signed out on every device.">
            <input required type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={inputCls} />
          </Field>
          {error && <Alert>{error}</Alert>}
          <div className="flex justify-end">
            <Button type="submit" variant="primary">Save</Button>
          </div>
        </form>
      </Modal>
      {dialog}
    </div>
  )
}
