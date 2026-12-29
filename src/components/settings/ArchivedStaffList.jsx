'use client'
// STAFFARCH.1 — the Archived tab: one row per person and studio they have left.
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button, ConfirmDialog, Tag } from '@/components/ui'
import { formatRecordDay } from '@/lib/record-time'
import { INPUT, TEXT_LINK } from '../field-classes'
import NoteStrip from '../NoteStrip'
import RecordTable from '../requests/RecordTable'
import StudioFilter from './StudioFilter'
import { ROLE_LABELS } from './StaffSearchableList'

export default function ArchivedStaffList({ rows, studios, canOpenProfiles = false }) {
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [studioId, setStudioId] = useState('')
  const [restoring, setRestoring] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(null)
  const [closing, setClosing] = useState(null) // the row whose doors are being turned off

  const q = query.trim().toLowerCase()
  const shown = rows.filter((r) => (!studioId || r.location_id === studioId) && (!q || (r.full_name || '').toLowerCase().includes(q)))

  // Archiving someone again changes nothing but their doors: it is the retry.
  async function closeDoors(r) {
    if (closing) return
    setClosing(r.key)
    let message = 'No answer came back. Check your connection and try again.'
    try {
      const res = await fetch(`/api/staff/${r.profile_id}/studios/${r.location_id}/archive`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) message = data.error || 'That did not work. Try again.'
      else if (data.data.doors_open) message = `The door system at ${r.location_name} did not answer. ${r.full_name}'s doors may still be on. Try again later, or turn them off in UniFi.`
      else message = `${r.full_name}'s doors at ${r.location_name} are off.`
    } catch { /* the message above */ }
    setDone(message)
    setClosing(null)
    router.refresh()
  }

  async function restore() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/staff/${restoring.profile_id}/studios/${restoring.location_id}/restore`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        setError(data.error || 'That did not work. Try again.')
        return
      }
      setDone(`${restoring.full_name} is back at ${restoring.location_name}. ${data.data?.doors_open
        ? 'Their doors were never turned off, so they are still on.'
        : 'Door access stays off until you turn it on.'}`)
      setRestoring(null)
      router.refresh()
    } catch {
      setError('No answer came back. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const columns = [
    { key: 'name', header: 'Name', lead: true, render: (r) => (
      <span className="inline-flex flex-wrap items-center gap-2">
        <span className="font-medium">{r.full_name}</span>
        {r.doors_open && <Tag tone="rose">Doors may still be on</Tag>}
      </span>
    ) },
    { key: 'role', header: 'Role', render: (r) => ROLE_LABELS[r.role] || r.role || null },
    { key: 'studio', header: 'Studio', render: (r) => r.location_name || 'No studio' },
    { key: 'when', header: 'Archived', render: (r) => formatRecordDay(r.archived_at, r.timezone) || 'Date not recorded' },
    { key: 'by', header: 'Archived by', render: (r) => r.archived_by },
    {
      key: 'go', header: <span className="sr-only">Actions</span>, bare: true, align: 'right',
      render: (r) => (
        <span className="inline-flex items-center gap-4">
          {canOpenProfiles && (
            <Link href={`/settings/staff/${r.profile_id}`} aria-label={`Open ${r.full_name}`} className={`inline-flex min-h-[44px] items-center md:min-h-[32px] ${TEXT_LINK}`}>Open</Link>
          )}
          {r.doors_open && r.can_restore && (
            <Button size="sm" variant="secondary" className="max-md:min-h-[44px]" disabled={!!closing} aria-label={`Turn off doors for ${r.full_name} at ${r.location_name}`} onClick={() => closeDoors(r)}>
              {closing === r.key ? 'Turning off…' : 'Turn off doors'}
            </Button>
          )}
          {r.can_restore && (
            <Button size="sm" variant="secondary" className="max-md:min-h-[44px]" aria-label={`Restore ${r.full_name} at ${r.location_name}`} onClick={() => { setError(null); setRestoring(r) }}>
              Restore
            </Button>
          )}
        </span>
      ),
    },
  ]

  return (
    <div className="space-y-4">
      {done && <NoteStrip tone="apricot" onDismiss={() => setDone(null)}>{done}</NoteStrip>}
      <div className="flex flex-wrap items-center gap-3">
        <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search archived team members" placeholder="Search by name…" className={`min-w-0 flex-[1_1_260px] ${INPUT}`} />
        <StudioFilter studios={studios} value={studioId} onChange={setStudioId} />
        <p aria-live="polite" className="text-sm text-un1t-subtle">{shown.length} of {rows.length}</p>
      </div>
      {shown.length === 0 ? (
        <p className="border-y border-un1t-border py-8 text-center text-sm text-un1t-subtle">
          {rows.length === 0 ? 'Nobody is archived. When someone leaves a studio, archive them from the Active tab.' : 'No matches for that search.'}
        </p>
      ) : <RecordTable columns={columns} rows={shown} rowKey={(r) => r.key} />}
      <ConfirmDialog
        open={!!restoring}
        title={restoring ? `Restore ${restoring.full_name} at ${restoring.location_name}?` : ''}
        confirmLabel="Restore"
        busy={busy}
        error={error}
        onConfirm={restore}
        onClose={() => setRestoring(null)}
      >
        They can sign in again, with the role and permissions they had here. {restoring?.doors_open ? 'Their doors may still be on: check them on their profile afterwards.' : 'Door access stays off until you turn it on.'} They are not put back on any shifts.
      </ConfirmDialog>
    </div>
  )
}
