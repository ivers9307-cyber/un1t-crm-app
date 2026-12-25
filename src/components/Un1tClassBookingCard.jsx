'use client'

// UN1TWRITE.15 — book a contact into a un1t.online class from the contact
// page, one card per un1t.online studio where they hold an account (the page
// decides which, through un1tBookingStudios). The class list, booking and
// Undo are the shared BookPanel with classProvider 'un1t_online'; this card
// adds the credits line and the person's upcoming bookings at the studio,
// each with Cancel and (UN1TMOVE.1) Move, which moves the booking to another
// class in one un1t.online call rather than a cancel then a book. Everything
// goes through /api/un1t-online/classes*, gated on the BOOKING studio.
// UN1TMOVE.2 — a done move drops the studio's editable "your booking was
// moved" text (class_move_confirmation_text, handed back as chat_template)
// into the open WhatsApp thread when the confirmation is ticked, exactly as
// BookPanel does for a booking: best effort, it never undoes the move.
// UN1TCOMP.1 — on the credits line, "Add complimentary credits" for staff who
// hold un1t_comp_credits at this studio (Un1tCompCredits), and the grants
// already given here; a done grant re-reads the balance and the list.

import { useCallback, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button, Card } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { SUBHEAD, TOUCH, resultClasses } from '@/components/contact/profile-ui'
import BookPanel from '@/components/BookPanel'
import Un1tCompCredits from '@/components/Un1tCompCredits'
import Un1tPaymentLink from '@/components/Un1tPaymentLink'
import { UN1T_STAFF_COPY } from '@/lib/un1t-staff-booking-copy'
import { moveChatConfirmationText } from '@/lib/book-chat-copy'

function creditsText(credits) {
  if (!credits) return null
  if (credits.unlimited) return 'Unlimited'
  if (Number.isFinite(credits.balance) && credits.balance > 0) return `Credits: ${credits.balance}`
  if (credits.balance === 0) return 'No credits: un1t.online will refuse unless they hold a membership'
  return null
}

function fmtWhen(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('en-IE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export default function Un1tClassBookingCard({ contactId, locationId, studioName, waConversationId, waWindowOpen }) {
  const router = useRouter()
  const [info, setInfo] = useState(null) // { credits, upcoming } from the class list
  const [busy, setBusy] = useState(null) // booking id being cancelled or moved
  const [note, setNote] = useState(null)
  const [moving, setMoving] = useState(null) // { bookingId, eventId: the chosen class or '' }
  const [notifyMove, setNotifyMove] = useState(true)
  const canWhatsApp = !!waConversationId && !!waWindowOpen

  // After a booking or a cancel: re-read the credits and the upcoming list
  // only. The panel is never remounted, so its result line and Undo stay.
  const reload = useCallback(async () => {
    try {
      const res = await fetch(`/api/un1t-online/classes?location_id=${encodeURIComponent(locationId)}&contact_id=${encodeURIComponent(contactId)}`)
      const data = await res.json().catch(() => ({}))
      if (data.success) setInfo(data.data)
    } catch { /* the list stays as it was */ }
    router.refresh()
  }, [contactId, locationId, router])

  async function cancelBooking(bookingId) {
    if (busy) return
    setBusy(bookingId)
    setNote(null)
    try {
      const res = await fetch('/api/un1t-online/classes/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_id: contactId, location_id: locationId, booking_id: bookingId }),
      })
      const data = await res.json().catch(() => ({}))
      if (data.success) {
        setNote({ ok: true, message: 'Booking cancelled in un1t.online.' })
        reload()
      } else {
        setNote({ ok: false, message: data.error || 'Cancel failed' })
      }
    } finally {
      setBusy(null)
    }
  }

  // The moved text into the open WhatsApp thread: a status note, never a throw.
  async function sendMovedText(text) {
    if (!canWhatsApp || !notifyMove) return ''
    try {
      const res = await fetch(`/api/whatsapp/conversations/${waConversationId}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      const data = await res.json().catch(() => ({}))
      return data.success ? ' Message sent in the chat.' : ` The chat message did not send (${data.error || 'window closed'}).`
    } catch {
      return ' The chat message did not send.'
    }
  }

  async function moveBooking() {
    if (busy || !moving?.eventId) return
    const { bookingId, eventId } = moving
    const leaving = (info?.upcoming || []).find((u) => u.booking_id === bookingId)
    const target = (info?.classes || []).find((c) => c.id === eventId)
    setBusy(bookingId)
    setNote(null)
    try {
      const res = await fetch('/api/un1t-online/classes/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_id: contactId, location_id: locationId, booking_id: bookingId, event_id: eventId }),
      })
      const data = await res.json().catch(() => ({}))
      if (data.success) {
        const text = moveChatConfirmationText({
          from: leaving ? [leaving.name, fmtWhen(leaving.starts_at)].filter(Boolean).join(', ') : '',
          to: target ? [target.name, [target.day, target.time].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '',
          template: data.data?.chat_template,
        })
        const threadNote = await sendMovedText(text)
        setNote({ ok: true, message: `${UN1T_STAFF_COPY.moved}${threadNote}` })
        setMoving(null)
        reload()
      } else {
        setNote({ ok: false, message: data.error || 'Move failed' })
      }
    } finally {
      setBusy(null)
    }
  }

  const credits = creditsText(info?.credits)
  const classes = info?.classes || []
  const asOf = info?.credits?.as_of ? fmtWhen(info.credits.as_of) : null
  const upcoming = info?.upcoming || []
  const comp = info?.comp || null

  return (
    <Card title={<>Book a class at {studioName}</>}>
      {credits && (
        <p className="mb-3 text-sm font-medium text-un1t-text">
          {credits}
          {asOf ? <span className="font-normal text-un1t-subtle"> (as of {asOf})</span> : null}
        </p>
      )}
      {comp && info?.zone && (comp.can_grant || (comp.given || []).length > 0) && (
        <Un1tCompCredits
          contactId={contactId}
          locationId={locationId}
          studioName={studioName}
          zone={info.zone}
          canGrant={comp.can_grant === true}
          given={comp.given}
          canWhatsApp={canWhatsApp}
          waConversationId={waConversationId}
          onGranted={reload}
        />
      )}
      <Un1tPaymentLink contactId={contactId} locationId={locationId} studioName={studioName} zone={info?.zone} />
      <BookPanel
        contactId={contactId}
        locationId={locationId}
        eventTypes={[]}
        classProvider="un1t_online"
        onClassesLoaded={setInfo}
        channel={canWhatsApp ? 'wa' : null}
        conversationId={canWhatsApp ? waConversationId : null}
        notifyLabel="Also send a WhatsApp confirmation"
        onBooked={reload}
      />
      {upcoming.length > 0 && (
        <div className="mt-4 border-t border-un1t-border pt-3">
          <p className={SUBHEAD}>Upcoming at {studioName}</p>
          <ul>
            {upcoming.map((b) => {
              const open = moving?.bookingId === b.booking_id
              const targets = classes.filter((c) => c.id !== b.event_id)
              return (
                <li key={b.booking_id} className="border-b border-un1t-border py-2.5 last:border-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 break-words text-sm text-un1t-text">{b.name} · {fmtWhen(b.starts_at)}</span>
                    <span className="shrink-0 flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setMoving(open ? null : { bookingId: b.booking_id, eventId: '' })}
                        disabled={busy !== null || targets.length === 0}
                        className={TOUCH}
                      >
                        Move
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => cancelBooking(b.booking_id)}
                        disabled={busy !== null}
                        className={`!text-un1t-danger ${TOUCH}`}
                      >
                        Cancel
                      </Button>
                    </span>
                  </div>
                  {open && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <select
                        aria-label={`Move ${b.name} to`}
                        value={moving.eventId}
                        onChange={(e) => setMoving({ bookingId: b.booking_id, eventId: e.target.value })}
                        disabled={busy !== null}
                        className={`flex-1 ${INPUT}`}
                      >
                        <option value="">Choose a class…</option>
                        {targets.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} · {c.day} {c.time}{c.spots_left === 0 ? ' (full)' : ''}
                          </option>
                        ))}
                      </select>
                      {canWhatsApp && (
                        <label className="flex w-full items-center gap-2 text-sm text-un1t-subtle max-md:min-h-[44px]">
                          <input type="checkbox" checked={notifyMove} onChange={(e) => setNotifyMove(e.target.checked)} className="h-4 w-4 accent-un1t-accent" />
                          Also send a WhatsApp message about the move
                        </label>
                      )}
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={moveBooking}
                        disabled={busy !== null || !moving.eventId}
                        className={TOUCH}
                      >
                        Move here
                      </Button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {note && <p className={`mt-2 ${resultClasses(note.ok)}`}>{note.message}</p>}
    </Card>
  )
}
