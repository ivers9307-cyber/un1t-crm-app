'use client'
// STAFFARCH.1 — the Archived tab: one row per person and studio they have left.
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button, ConfirmDialog } from '@/components/ui'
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

  const q = query.trim().toLowerCase()
  const shown = rows.filter((r) => (!studioId || r.location_id === studioId) && (!q || (r.full_name || '').toLowerCase().includes(q)))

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
      setDone(`${restoring.full_name} is back at ${restoring.location_name}. Door access stays off until you turn it on.`)
      setRestoring(null)
      router.refresh()
    } catch {
      setError('No answer came back. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const columns = [
    { key: 'name', header: 'Name', lead: true, render: (r) => <span className="font-medium">{r.full_name}</span> },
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
        They can sign in again, with the role and permissions they had here. Door access stays off until you turn it on. They are not put back on any shifts.
      </ConfirmDialog>
    </div>
  )
}
