'use client'
// STAFFARCH.1 — "Archive Sam from North?". Lists the shifts they come off
// before anything happens: the same function answers the question and does it.
import { useEffect, useState } from 'react'
import { ConfirmDialog } from '@/components/ui'
import { formatRecordDay } from '@/lib/record-time'
import { INPUT } from '../field-classes'

const DAY = { weekday: 'short', day: 'numeric', month: 'short' }
const SHOWN = 6

async function ask(url, options) {
  try {
    const res = await fetch(url, options)
    const data = await res.json().catch(() => ({}))
    return res.ok && data.success ? data : { error: data.error || 'That did not work. Try again.' }
  } catch {
    return { error: 'No answer came back. Check your connection and try again.' }
  }
}

/**
 * @param {{ id: string, full_name: string }} person
 * @param {{ id: string, name: string }[]} studios  where the caller may archive them
 * @param {boolean} [leaving]  opened by Finish leaving: the same act, in those words
 * @param {string} [startAt]  the studio the list is filtered to
 * @param {(message: string) => void} onDone
 */
export default function ArchiveStaffDialog({ person, studios, startAt, leaving = false, onClose, onDone }) {
  const [studioId, setStudioId] = useState(studios.some((s) => s.id === startAt) ? startAt : studios.length === 1 ? studios[0].id : '')
  const [plan, setPlan] = useState(null) // { studioId, last_studio, shifts } or { studioId, error }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const url = `/api/staff/${person.id}/studios/${studioId}/archive`
  const studio = studios.find((s) => s.id === studioId)
  const ready = plan?.studioId === studioId ? plan : null

  useEffect(() => {
    if (!studioId) return undefined
    let live = true
    ask(`/api/staff/${person.id}/studios/${studioId}/archive`).then((res) => {
      if (live) setPlan({ studioId, ...(res.error ? { error: res.error } : res.data) })
    })
    return () => { live = false }
  }, [person.id, studioId])

  async function run() {
    if (!ready || ready.error || busy) return
    setBusy(true)
    setError(null)
    const res = await ask(url, { method: 'POST' })
    setBusy(false)
    if (res.error) { setError(res.error); return }
    const n = res.data.removed_shifts
    onDone([
      `${person.full_name} is archived at ${studio.name}.`,
      n > 0 && `${n} ${n === 1 ? 'shift now needs' : 'shifts now need'} cover.`,
      res.warning,
    ].filter(Boolean).join(' '))
  }

  const canGo = !!ready && !ready.error
  return (
    <ConfirmDialog
      open
      title={leaving ? `Finish leaving: ${person.full_name}` : studio ? `Archive ${person.full_name} from ${studio.name}?` : `Archive ${person.full_name}`}
      confirmLabel={leaving ? 'Finish leaving now' : canGo ? `Archive from ${studio.name}` : 'Archive'}
      danger
      busy={busy}
      error={error || ready?.error}
      onConfirm={run}
      onClose={onClose}
    >
      <div className="space-y-3">
        {studios.length > 1 && (
          <label className="block">
            <span className="mb-1.5 block font-medium">Which studio have they left?</span>
            <select value={studioId} disabled={busy} onChange={(e) => { setStudioId(e.target.value); setError(null) }} className={`w-full ${INPUT}`}>
              <option value="" disabled>Choose a studio</option>
              {studios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        )}
        {studioId && !ready && <p className="text-un1t-subtle">Checking their shifts…</p>}
        {canGo && (
          <>
            <p>
              {ready.last_studio
                ? 'This is their only studio, so they are signed out of the CRM and the app, and their door access stops.'
                : `They lose access to ${studio.name} and its doors. Their other studios stay as they are.`}
            </p>
            {ready.shifts.length > 0 ? (
              <div>
                <p className="font-medium">
                  They come off {ready.shifts.length === 1 ? 'this shift' : `these ${ready.shifts.length} shifts`}, which will need cover:
                </p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {ready.shifts.slice(0, SHOWN).map((s, i) => (
                    <li key={`${s.date}-${s.start_time}-${i}`}>
                      {formatRecordDay(s.date, null, DAY)}, {s.start_time.slice(0, 5)} to {s.end_time.slice(0, 5)}{s.name ? `, ${s.name}` : ''}
                    </li>
                  ))}
                </ul>
                {ready.shifts.length > SHOWN && <p className="mt-1">And {ready.shifts.length - SHOWN} more.</p>}
              </div>
            ) : <p>They have no coming shifts here.</p>}
            <p className="text-un1t-subtle">Past shifts, pay, leave and contracts are kept. You can restore them at any time.</p>
          </>
        )}
      </div>
    </ConfirmDialog>
  )
}
