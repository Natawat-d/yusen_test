import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { DirectoryUser, FileInfo, Visibility } from '../lib/types'
import { Alert, Button, Modal, Spinner } from './ui'

const OPTIONS: { value: Visibility; label: string; hint: string }[] = [
  { value: 'private', label: 'Only the uploader and admins', hint: 'Nobody else can see the file or its data.' },
  { value: 'users', label: 'Chosen people', hint: 'They can view, filter, export and download it, but not change it.' },
  { value: 'everyone', label: 'Everyone with an account', hint: 'Every signed-in user can view it.' },
]

/** Lets the uploader (or an admin) choose who can see a file. */
export function SharingDialog({ file, onClose, onSaved }: { file: FileInfo; onClose: () => void; onSaved: () => Promise<void> }) {
  const { user } = useAuth()
  const [visibility, setVisibility] = useState<Visibility>(file.visibility)
  const [chosen, setChosen] = useState<Set<number>>(new Set(file.shared_with))
  const [people, setPeople] = useState<DirectoryUser[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api<DirectoryUser[]>('/users/directory')
      .then((list) => setPeople(list.filter((p) => p.id !== user?.id)))
      .catch((e) => setError((e as Error).message))
  }, [user?.id])

  const toggle = (id: number) =>
    setChosen((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await api(`/files/${file.id}/sharing`, {
        method: 'PUT',
        body: { visibility, user_ids: visibility === 'users' ? [...chosen] : [] },
      })
      await onSaved()
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const noneChosen = visibility === 'users' && chosen.size === 0

  const footer = (
    <div className="space-y-2">
      {error && <Alert>{error}</Alert>}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={busy || noneChosen} onClick={save}>
          Save
        </Button>
      </div>
    </div>
  )

  return (
    <Modal open onClose={onClose} title={`Sharing: ${file.display_name}`} footer={footer}>
      <div className="space-y-4 text-sm">
        <fieldset className="space-y-2">
          <legend className="mb-2 font-medium text-ink">Who can see this file</legend>
          {OPTIONS.map((o) => (
            <label
              key={o.value}
              className="flex cursor-pointer gap-2.5 rounded-lg border border-line px-3 py-2.5 transition-colors hover:bg-sunken has-[:checked]:border-brand/60 has-[:checked]:bg-brand-50"
            >
              <input type="radio" name="visibility" value={o.value} checked={visibility === o.value}
                onChange={() => setVisibility(o.value)} className="mt-0.5 shrink-0" />
              <span>
                <span className="block font-medium text-ink">{o.label}</span>
                <span className="block text-xs text-ink-2">{o.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {visibility === 'users' && (
          <div>
            <p className="mb-2 font-medium text-ink">People</p>
            {!people ? (
              <Spinner />
            ) : people.length === 0 ? (
              <p className="text-ink-2">There are no other users yet. An admin can add them on the Users page.</p>
            ) : (
              <ul className="max-h-60 divide-y divide-line-soft overflow-auto rounded-lg border border-line">
                {people.map((p) => (
                  <li key={p.id}>
                    <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 hover:bg-sunken">
                      <input type="checkbox" checked={chosen.has(p.id)} onChange={() => toggle(p.id)} className="shrink-0" />
                      <span className="text-ink">{p.display_name}</span>
                      {p.display_name !== p.username && <span className="text-xs text-ink-2">{p.username}</span>}
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <p className="text-xs text-ink-2">Admins can always see every file.</p>
      </div>
    </Modal>
  )
}
