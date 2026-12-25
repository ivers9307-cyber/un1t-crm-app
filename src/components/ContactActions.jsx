'use client'

import { useState } from 'react'
import { Plus, Mail } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { FIELD, TOUCH } from '@/components/contact/profile-ui'
import SequencePicker from './SequencePicker'
import { postActivityWrite } from '@/lib/activity-write-gate'

// Per-contact quick actions: add a note, log an activity, or enrol the
// contact in a sequence.
//
// Messaging (WhatsApp + SMS) moved to ContactComposer in
// CONTACT-COMPOSER.1 — the unified, window-aware "Message this
// customer" box — so it's no longer duplicated here.
//
// ROLEUI.2 — each button follows the rule of what it calls, judged at the
// contact's location by the page (contactWorkGates in
// src/lib/contact-page-gates.js): canNote → POST …/notes (`contacts`),
// canTask → POST /api/activities/tasks (C148: web Tasks AND Contacts at the
// contact's studio; it used to be a browser insert judged by RLS on the phone
// keys), canSequence → the sequence enrol (`email`). A missing flag hides
// the button.
export default function ContactActions({ contactId, locationId, canNote = false, canTask = false, canSequence = false }) {
  const [showForm, setShowForm] = useState(null) // 'note' | 'activity' | 'sequence' | null
  const [saving, setSaving] = useState(false)
  const [taskError, setTaskError] = useState(null)
  const [noteError, setNoteError] = useState(null)
  const router = useRouter()

  if (!canNote && !canTask && !canSequence) return null

  async function addNote(e) {
    e.preventDefault()
    const content = String(new FormData(e.target).get('content') || '').trim()
    if (!content) return
    setSaving(true)
    setNoteError(null)
    // GLOFOX-NOTES — go through the session-authed route (not a direct browser
    // insert) so the server can attribute the note to the current user and push
    // it into Glofox for the front desk. The direct-insert path had no author +
    // no server-side push.
    const res = await fetch(`/api/contacts/${contactId}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // CARDLENS.6 — filed at the page's acting studio (locationId).
      body: JSON.stringify({ content, ...(locationId ? { location_id: locationId } : {}) }),
    }).catch(() => null)
    setSaving(false)
    // A note that was not saved stays in the box, with the reason.
    if (!res?.ok) {
      const body = await res?.json().catch(() => null)
      setNoteError(body?.error || 'The note was not saved. Try again.')
      return
    }
    setShowForm(null)
    router.refresh()
  }

  async function addActivity(e) {
    e.preventDefault()
    setSaving(true)
    setTaskError(null)
    const fd = new FormData(e.target)
    // The route makes it a task (mig 073: the manual form always does).
    const outcome = await postActivityWrite('/api/activities/tasks', {
      contact_id: contactId,
      subject: fd.get('subject'),
      type: fd.get('type') || 'call',
      due_date: fd.get('due_date') || null,
      due_time: fd.get('due_time') || null,
      note: fd.get('note') || null,
      location_id: locationId,
    })
    setSaving(false)
    // A refusal keeps the form (and what was typed) open with the reason.
    if (!outcome.ok) { setTaskError(outcome.message); return }
    setShowForm(null)
    router.refresh()
  }

  return (
    <div className="relative">
      <div className="flex gap-2 flex-wrap">
        {canNote && (
          <Button type="button" variant="secondary" size="sm" icon={Plus} onClick={() => { setNoteError(null); setShowForm(showForm === 'note' ? null : 'note') }}
            className={TOUCH}>
            Note
          </Button>
        )}
        {canTask && (
          <Button type="button" variant="secondary" size="sm" icon={Plus} onClick={() => { setTaskError(null); setShowForm(showForm === 'activity' ? null : 'activity') }}
            className={TOUCH}>
            Activity
          </Button>
        )}
        {canSequence && (
          <Button type="button" variant="secondary" size="sm" icon={Mail} onClick={() => setShowForm(showForm === 'sequence' ? null : 'sequence')}
            className={TOUCH}>
            Sequence
          </Button>
        )}
      </div>

      {showForm === 'note' && (
        <form onSubmit={addNote} className="absolute right-0 top-10 z-10 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-un1t-border bg-un1t-bg p-4 shadow-lg">
          <textarea name="content" rows={3} placeholder="Add a note..."
            className={`${FIELD} resize-none`} />
          {noteError && <p role="alert" className="mt-2 text-sm text-un1t-danger">{noteError}</p>}
          <div className="flex justify-end gap-2 mt-2">
            <Button type="button" variant="ghost" size="sm" className={TOUCH} onClick={() => setShowForm(null)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={saving} className={TOUCH}>
              {saving ? 'Saving...' : 'Save'}
            </Button>
          </div>
        </form>
      )}

      {showForm === 'sequence' && (
        <div className="absolute right-0 top-10 z-10">
          <SequencePicker
            contactIds={[contactId]}
            locationId={locationId}
            variant="popover"
            onClose={() => setShowForm(null)}
          />
        </div>
      )}

      {showForm === 'activity' && (
        <form onSubmit={addActivity} className="absolute right-0 top-10 z-10 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-un1t-border bg-un1t-bg p-4 shadow-lg space-y-2">
          <input name="subject" placeholder="Follow up with lead" required
            className={FIELD} />
          <select name="type"
            className={FIELD}>
            <option value="call">Call</option>
            <option value="email">Email</option>
            <option value="meeting">Meeting</option>
            <option value="task">Task</option>
          </select>
          <div className="flex gap-2">
            <input name="due_date" type="date"
              className={`flex-1 ${INPUT}`} />
            <input name="due_time" type="time"
              className={`w-28 ${INPUT}`} />
          </div>
          <textarea name="note" rows={2} placeholder="Optional note..."
            className={`${FIELD} resize-none`} />
          {taskError && <p role="alert" className="text-sm text-un1t-danger">{taskError}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" className={TOUCH} onClick={() => setShowForm(null)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={saving} className={TOUCH}>
              {saving ? 'Saving...' : 'Save'}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
