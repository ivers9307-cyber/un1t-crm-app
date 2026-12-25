'use client'
// ConsultationsList.jsx — CONSULTATIONS SP1
//
// Newest-first list of a contact's consultations (date · coach · notes),
// with a "New consultation" trigger and per-row Edit / Delete. Composes
// ConsultationForm for the create + edit forms.
//
// Props:
//   contactId     — string UUID of the contact
//   consultations — Array<consultations row> (the page already orders
//                   them newest-first, but we don't depend on that)
//   coaches       — Array<{ id, name }> for the coach select + name
//                   resolution
//   currentUserId — id of the signed-in user, used as the default coach
//                   for a new consultation
//   zone          — the contact's home studio zone (TZ.13), handed to the form
//
// Edit/Delete hit the consultations API; router.refresh() after a delete.
// Every non-submit button is type="button".

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { MessageSquarePlus } from 'lucide-react'
import { Card, Button, ConfirmDialog } from '@/components/ui'
import { Notice, TOUCH } from '@/components/contact/profile-ui'
import ConsultationForm from '@/components/ConsultationForm'
import { formatRecordDay, zoneForStudio } from '@/lib/record-time'

// CONTACTDATES.1 — the day on the clock of the studio the consultation was
// filed at, so the server and the browser write the same day (no hydration
// error) and it is the studio's, not the machine's.
function formatConsultDate(iso, zone) {
  return formatRecordDay(iso, zone) ?? ''
}

export default function ConsultationsList({ contactId, consultations = [], coaches = [], currentUserId = '', zone, zones = null }) {
  const router = useRouter()
  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState(null)
  const [deletingId, setDeletingId] = useState(null) // the one the delete question is about

  // coach_id → display name lookup.
  const coachName = useMemo(() => {
    const m = new Map()
    for (const c of coaches) m.set(c.id, c.name)
    return m
  }, [coaches])

  // Defensive newest-first sort (page already does this server-side).
  const ordered = useMemo(
    () => [...consultations].sort((a, b) => String(b.consulted_at || '').localeCompare(String(a.consulted_at || ''))),
    [consultations],
  )

  async function deleteConsultation(cid) {
    setBusyId(cid)
    setError(null)
    try {
      const r = await fetch(`/api/contacts/${contactId}/consultations/${cid}`, { method: 'DELETE' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.success === false) {
        setError(j.error || `Failed (${r.status})`)
        return
      }
      router.refresh()
    } catch (e) {
      setError(e?.message || 'Network error')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Card
      title="Consultations"
      actions={
        !adding && (
          <Button type="button" variant="secondary" size="sm" className={TOUCH} icon={MessageSquarePlus} onClick={() => { setAdding(true); setEditingId(null) }}>
            New consultation
          </Button>
        )
      }
    >
      {error && (
        <Notice className="mb-3">{error}</Notice>
      )}

      {adding && (
        <div className="mb-4">
          <ConsultationForm
            contactId={contactId}
            coaches={coaches}
            selectedCoachId={currentUserId}
            zone={zone}
            onDone={() => setAdding(false)}
            onCancel={() => setAdding(false)}
          />
        </div>
      )}

      {ordered.length === 0 && !adding && (
        <p className="text-sm text-un1t-subtle">No consultations logged yet.</p>
      )}

      <div className="divide-y divide-un1t-border">
        {ordered.map((c) => {
          if (editingId === c.id) {
            return (
              <div key={c.id} className="py-3">
                <ConsultationForm
                  contactId={contactId}
                  coaches={coaches}
                  consultation={c}
                  zone={zone}
                  onDone={() => setEditingId(null)}
                  onCancel={() => setEditingId(null)}
                />
              </div>
            )
          }
          const name = c.coach_id ? (coachName.get(c.coach_id) || 'Coach') : 'Unassigned'
          return (
            <div key={c.id} className="py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-sm font-medium text-un1t-text">{formatConsultDate(c.consulted_at, zoneForStudio(zones, c.location_id, zone))}</span>
                  <span className="truncate text-sm text-un1t-subtle">· {name}</span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button type="button" variant="ghost" size="sm" className={TOUCH} disabled={busyId === c.id} onClick={() => { setEditingId(c.id); setAdding(false) }}>Edit</Button>
                  <Button type="button" variant="ghost" size="sm" className={TOUCH} loading={busyId === c.id} onClick={() => setDeletingId(c.id)}>Delete</Button>
                </div>
              </div>
              {c.notes && <p className="mt-1.5 whitespace-pre-wrap break-words text-sm text-un1t-subtle">{c.notes}</p>}
            </div>
          )
        })}
      </div>

      <ConfirmDialog
        open={Boolean(deletingId)}
        title="Delete this consultation?"
        confirmLabel="Delete consultation"
        danger
        onClose={() => setDeletingId(null)}
        onConfirm={() => { const cid = deletingId; setDeletingId(null); deleteConsultation(cid) }}
      />
    </Card>
  )
}
