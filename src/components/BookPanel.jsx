'use client'

// BOOK-PANEL (UIX-P3) — shared staff booking panel: consultations against
// the availability engine + Glofox class booking, with an optional
// confirmation drop into an open WhatsApp/Instagram thread. Extracted from
// CommandCentre (BOOK-ON-PROFILE.1) so the contact profile page reuses the
// exact same UI. `notifyLabel` lets the host relabel the confirm toggle for
// its context (inbox chat vs profile WhatsApp).
import { useState, useEffect } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui'
import { chipClasses } from '@/components/field-classes'
import { FIELD, SUBHEAD, TOUCH, resultClasses } from '@/components/contact/profile-ui'
import { classBookResultView } from '@/lib/glofox-class-book-result'
import { un1tClassBookResultView } from '@/lib/un1t-class-book-result'

// UN1TWRITE.15 — where the class half of the panel lists, books and cancels.
// 'glofox' is the default and byte-identical to before; 'un1t_online' is a
// un1t.online studio (the staff routes need location_id too).
export const CLASS_PROVIDER_ENDPOINTS = Object.freeze({
  glofox: Object.freeze({ list: '/api/glofox/classes', book: '/api/glofox/classes/book', cancel: '/api/glofox/classes/cancel' }),
  un1t_online: Object.freeze({ list: '/api/un1t-online/classes', book: '/api/un1t-online/classes/book', cancel: '/api/un1t-online/classes/cancel' }),
})

// The un1t.online list's class → the panel's class shape. size stays null:
// spots_left is "as of last sync", so no "N of M" is shown.
function un1tPanelClass(c) {
  const ms = Date.parse(c?.starts_at)
  return {
    id: c.id, name: c.name, time_start_ms: Number.isFinite(ms) ? ms : null, duration: null,
    size: null, booked: null, spots_left: Number.isFinite(c.spots_left) ? c.spots_left : null,
    waiting: 0, trainers: [], booking_status: null, community: c.community === true,
  }
}
import { bookChatConfirmationText } from '@/lib/book-chat-copy'
import { dayHasWindows } from '@/lib/booking-windows'

function fmtDay(d) {
  return d.toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short' })
}

function fmtSlot(time) {
  const [h, m] = time.split(':').map(Number)
  const ampm = h >= 12 ? 'pm' : 'am'
  const h12 = h % 12 || 12
  return `${h12}:${String(m).padStart(2, '0')}${ampm}`
}

// What a consultation booking was, for the chat confirmation's {class}:
// "Consultation, Friday 6 October at 10:00am". A YYYY-MM-DD + HH:MM as Dublin
// wall-clock copy, no Date composition with Z suffixes (the BOOKING.2 lesson).
// BOOKCHATCOPY.1 — the sentence around it is the studio's editable text.
function bookingWhat(eventName, dateStr, time) {
  const [y, mo, d] = dateStr.split('-').map(Number)
  const label = new Date(Date.UTC(y, mo - 1, d, 12)).toLocaleDateString('en-IE', {
    weekday: 'long', day: 'numeric', month: 'long',
  })
  return `${eventName}, ${label} at ${fmtSlot(time)}`
}

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

function fmtClassTime(ms) {
  if (!ms) return ''
  return new Date(ms).toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short' })
    + ' ' + new Date(ms).toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit' })
}

function fmtClockTime(ms) {
  if (!ms) return ''
  return new Date(ms).toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit' })
}

// Group an already-time-sorted class list into per-day sections with
// friendly headers (Today / Tomorrow / "Sat 13 Jun").
function groupClassesByDay(classes) {
  const dayLabel = (ms) => {
    if (!ms) return 'Unscheduled'
    const d = new Date(ms)
    const today = new Date()
    const tomorrow = new Date()
    tomorrow.setDate(today.getDate() + 1)
    const same = (a, b) =>
      a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
    if (same(d, today)) return 'Today'
    if (same(d, tomorrow)) return 'Tomorrow'
    return d.toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short' })
  }
  const groups = []
  for (const cls of classes) {
    const label = dayLabel(cls.time_start_ms)
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.items.push(cls)
    else groups.push({ label, items: [cls] })
  }
  return groups
}

function BookPanel({ contactId, locationId, glofoxMemberId, eventTypes, channel, conversationId, onBooked, notifyLabel = 'Send confirmation in the chat', classProvider = 'glofox', onClassesLoaded }) {
  const isUn1t = classProvider === 'un1t_online'
  const endpoints = isUn1t ? CLASS_PROVIDER_ENDPOINTS.un1t_online : CLASS_PROVIDER_ENDPOINTS.glofox
  // un1t.online: the card is only mounted for a contact with an account there.
  const canBookClasses = isUn1t ? true : !!glofoxMemberId
  const [eventId, setEventId] = useState('')
  const [dateStr, setDateStr] = useState(null)
  const [slots, setSlots] = useState(null)
  const [slotsLoading, setSlotsLoading] = useState(false)
  const [slotsTry, setSlotsTry] = useState(0) // bumped by Try again
  const [slotsFailed, setSlotsFailed] = useState(false) // not the same as a full day
  const [booking, setBooking] = useState(false)
  const [result, setResult] = useState(null)
  const [dropInThread, setDropInThread] = useState(true)

  // Glofox classes (UIX-P3b) — fetched once when the Book tab opens.
  const [classes, setClasses] = useState(null)
  const [classesError, setClassesError] = useState(null)
  const [classResult, setClassResult] = useState(null)
  // Collapsible day groups — null means the default (only the first
  // day open); after the first toggle the Set is authoritative.
  const [openDays, setOpenDays] = useState(null)

  useEffect(() => {
    let cancelled = false
    if (isUn1t) {
      fetch(`${endpoints.list}?location_id=${encodeURIComponent(locationId || '')}&contact_id=${encodeURIComponent(contactId || '')}`)
        .then(r => r.json())
        .then(d => {
          if (cancelled) return
          if (d.success) {
            setClasses((d.data?.classes || []).map(un1tPanelClass))
            onClassesLoaded?.(d.data)
          } else { setClasses([]); setClassesError(d.error || 'Could not load classes') }
        }, () => { if (!cancelled) { setClasses([]); setClassesError('Could not load classes') } })
      return () => { cancelled = true }
    }
    const qs = locationId ? `?location_id=${encodeURIComponent(locationId)}` : ''
    fetch(`/api/glofox/classes${qs}`)
      .then(r => r.json())
      .then(d => {
        if (cancelled) return
        if (d.success) setClasses(d.configured === false ? [] : d.classes || [])
        else { setClasses([]); setClassesError(d.error || 'Could not load classes') }
      }, () => { if (!cancelled) { setClasses([]); setClassesError('Could not load classes') } })
    return () => { cancelled = true }
  }, [locationId]) // eslint-disable-line react-hooks/exhaustive-deps

  const event = eventTypes.find(e => e.id === eventId) || null

  // Next 14 days, filtered to the event's available weekdays.
  const days = []
  if (event) {
    for (let i = 0; i < 14; i++) {
      const d = new Date()
      d.setDate(d.getDate() + i)
      if (dayHasWindows(event.availability, DAY_KEYS[d.getDay()])) {
        const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
        days.push({ d, ds })
      }
    }
  }

  useEffect(() => {
    setSlots(null)
    setSlotsFailed(false)
    setResult(null)
    if (!event?.slug || !dateStr) return
    let cancelled = false
    setSlotsLoading(true)
    fetch(`/api/public/bookings/${event.slug}/slots?date=${dateStr}`)
      .then(r => r.json())
      .then(d => {
        if (cancelled) return
        if (d.success) setSlots(d.data?.slots || [])
        else setSlotsFailed(true)
      }, () => { if (!cancelled) setSlotsFailed(true) })
      .finally(() => { if (!cancelled) setSlotsLoading(false) })
    return () => { cancelled = true }
  }, [event?.slug, dateStr, slotsTry])

  // Best-effort drop into the open WA/IG thread. Returns a status
  // note for the result line; a closed WA window reports the skip
  // rather than failing the booking.
  async function sendThreadText(text) {
    if (!dropInThread || !channel || !conversationId) return null
    // EMAIL-INBOX.1 — no chat drop-in for email threads: the booking's
    // own confirmation email/SMS covers the customer, and a one-line
    // chat blurb as a standalone email would read oddly.
    if (channel === 'em') return null
    const sendUrl = channel === 'ig'
      ? `/api/instagram/conversations/${conversationId}/send`
      : `/api/whatsapp/conversations/${conversationId}/send`
    try {
      const sendRes = await fetch(sendUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      const sendData = await sendRes.json().catch(() => ({}))
      return sendData.success
        ? 'Confirmation sent in the chat.'
        : `Booked, but the chat message didn't send (${sendData.error || 'window closed — templates only'}).`
    } catch {
      return 'Booked, but the chat message didn\'t send.'
    }
  }

  async function book(time) {
    if (booking) return
    setBooking(true)
    setResult(null)
    try {
      const res = await fetch('/api/bookings/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event_type_id: eventId,
          contact_id: contactId,
          booking_date: dateStr,
          start_time: time,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!data.success) {
        setResult({ ok: false, message: data.error || 'Booking failed' })
        return
      }

      // BOOKCHATCOPY.1 — the studio's editable booking confirmation (the route
      // hands it back as chat_template), or the plain default.
      const threadNote = await sendThreadText(bookChatConfirmationText({
        what: bookingWhat(event.name, dateStr, time),
        template: data.chat_template,
      }))
      const channels = data.confirmation?.channels_sent?.length
        ? ` Confirmation ${data.confirmation.channels_sent.join(' + ')} sent.`
        : ''
      setResult({ ok: true, message: `Booked for ${fmtSlot(time)}.${channels}${threadNote ? ` ${threadNote}` : ''}` })
      setSlots(null)
      setDateStr(null)
      onBooked?.()
    } finally {
      setBooking(false)
    }
  }

  // UIX-P3b — book the linked Glofox member into a class. Glofox
  // enforces capacity/double-booking; its message_code comes back
  // verbatim. A successful booking keeps the returned booking id so
  // the operator gets a one-click Undo (also the E2E cancel leg).
  async function bookClass(cls) {
    if (booking) return
    setBooking(true)
    setClassResult(null)
    try {
      const res = await fetch(endpoints.book, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isUn1t
          ? { contact_id: contactId, location_id: locationId, event_id: cls.id }
          : { contact_id: contactId, event_id: cls.id }),
      })
      const data = await res.json().catch(() => ({}))
      // GLOFOXWRITEJUDGE.1 — already booked is shown as done, not as an error.
      const view = isUn1t ? un1tClassBookResultView(data, cls.name) : classBookResultView(data, cls.name)
      if (!view.ok) {
        setClassResult({ ok: false, message: view.message })
        return
      }
      // BOOKCHATCOPY.1 — as for a consultation above.
      const threadNote = view.sendChat
        ? await sendThreadText(bookChatConfirmationText({
          what: [cls.name, fmtClassTime(cls.time_start_ms)].filter(Boolean).join(', '),
          template: isUn1t ? data.data?.chat_template : data.chat_template,
        }))
        : ''
      setClassResult({
        ok: true,
        message: `${view.message}${threadNote ? ` ${threadNote}` : ''}`,
        bookingId: view.bookingId,
      })
      onBooked?.()
    } finally {
      setBooking(false)
    }
  }

  async function undoClassBooking(bookingId) {
    if (booking || !bookingId) return
    setBooking(true)
    try {
      const res = await fetch(endpoints.cancel, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isUn1t
          ? { contact_id: contactId, location_id: locationId, booking_id: bookingId }
          : { contact_id: contactId, booking_id: bookingId }),
      })
      const data = await res.json().catch(() => ({}))
      setClassResult(data.success
        ? { ok: true, message: isUn1t ? 'Booking cancelled in un1t.online.' : 'Booking cancelled in Glofox.' }
        : { ok: false, message: data.error || 'Cancel failed' })
      if (data.success && isUn1t) onBooked?.()
    } finally {
      setBooking(false)
    }
  }

  if (eventTypes.length === 0 && !isUn1t) {
    return (
      <p className="py-4 text-sm text-un1t-subtle">
        No active bookable events at this studio yet.
      </p>
    )
  }

  return (
    <div className="space-y-3">
      {eventTypes.length > 0 && (<>
      <select
        value={eventId}
        onChange={e => { setEventId(e.target.value); setDateStr(null); setResult(null) }}
        aria-label="Session type"
        className={FIELD}
      >
        <option value="">Choose a session type…</option>
        {eventTypes.map(et => (
          <option key={et.id} value={et.id}>{et.name} ({et.duration_minutes}m)</option>
        ))}
      </select>

      {event && (
        <div className="flex flex-wrap gap-1.5">
          {days.length === 0 && (
            <p className="text-sm text-un1t-subtle">No available days in the next two weeks.</p>
          )}
          {days.map(({ d, ds }) => (
            <button
              key={ds}
              type="button"
              aria-pressed={dateStr === ds}
              onClick={() => setDateStr(ds)}
              className={chipClasses(dateStr === ds)}
            >
              {fmtDay(d)}
            </button>
          ))}
        </div>
      )}

      {dateStr && (
        slotsLoading ? (
          <p className="text-sm text-un1t-subtle">Loading slots…</p>
        ) : slotsFailed ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-un1t-danger">
            Could not load the times for that day.
            <Button type="button" variant="secondary" size="sm" onClick={() => setSlotsTry(n => n + 1)}>Try again</Button>
          </div>
        ) : slots && slots.length === 0 ? (
          <p className="text-sm text-un1t-subtle">No free slots that day.</p>
        ) : slots && (
          <div className="grid grid-cols-3 gap-1.5">
            {slots.map(s => (
              <Button
                key={s.start}
                type="button"
                variant="secondary"
                size="sm"
                disabled={booking}
                onClick={() => book(s.start)}
                className={`!px-1 ${TOUCH}`}
              >
                {fmtSlot(s.start)}
              </Button>
            ))}
          </div>
        )
      )}

      {result && (
        <p className={resultClasses(result.ok)}>
          {result.message}
        </p>
      )}
      </>)}

      {/* ── Glofox classes (UIX-P3b) — grouped by day ── */}
      <div className={eventTypes.length > 0 ? 'pt-3 border-t border-un1t-border' : ''}>
        <p className={`${SUBHEAD} mb-2`}>{isUn1t ? 'un1t.online classes, next 14 days' : 'Glofox classes — next 7 days'}</p>

        {classes === null && <p className="text-sm text-un1t-subtle">Loading classes…</p>}
        {classesError && <p className="text-sm text-un1t-danger">{classesError}</p>}
        {classes && classes.length === 0 && !classesError && (
          <p className="text-sm text-un1t-subtle">No upcoming classes found.</p>
        )}

        {!canBookClasses && classes && classes.length > 0 && (
          <p className="mb-2 text-sm text-tone-apricot-ink">
            Not linked to a Glofox member — booking is disabled for this contact.
          </p>
        )}

        {classes && classes.length > 0 && (
          <div className="max-h-80 overflow-y-auto border-y border-un1t-border pr-0.5">
            {groupClassesByDay(classes).map((group, idx) => {
              const isOpen = openDays ? openDays.has(group.label) : idx === 0
              const toggle = () => {
                const groups = groupClassesByDay(classes)
                const next = new Set(
                  openDays ?? groups.filter((g, i) => i === 0).map(g => g.label)
                )
                if (next.has(group.label)) next.delete(group.label)
                else next.add(group.label)
                setOpenDays(next)
              }
              return (
                <div key={group.label} className="border-b border-un1t-border last:border-0">
                  <button
                    type="button"
                    onClick={toggle}
                    aria-expanded={isOpen}
                    className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-md px-1 hover:bg-un1t-surface focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-un1t-accent md:min-h-[38px]"
                  >
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-un1t-text">
                      <ChevronRight size={14} aria-hidden="true" className={`text-un1t-subtle ${isOpen ? 'rotate-90' : ''}`} />
                      {group.label}
                    </span>
                    <span className="text-sm text-un1t-subtle">
                      {group.items.length} {group.items.length === 1 ? 'class' : 'classes'}
                    </span>
                  </button>
                  {isOpen && (
                    <div className="mb-1">
                      {group.items.map(cls => {
                        const full = cls.spots_left === 0
                        return (
                          <div key={cls.id} className="flex items-center justify-between gap-2 px-1 py-2">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium text-un1t-text">{cls.name}</p>
                              <p className="text-sm text-un1t-subtle">
                                {fmtClockTime(cls.time_start_ms)}
                                {cls.trainers?.length ? ` · ${cls.trainers[0]}` : ''}
                                {cls.spots_left != null
                                  ? ` · ${full ? 'Full' : cls.size == null ? `${cls.spots_left} spots left` : `${cls.spots_left} of ${cls.size} spots`}`
                                  : ''}
                                {cls.community ? ' · Members only' : ''}
                              </p>
                            </div>
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={booking || !canBookClasses || full}
                              onClick={() => bookClass(cls)}
                              className={`shrink-0 ${TOUCH}`}
                            >
                              {full ? 'Full' : 'Book'}
                            </Button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {classResult && (
          <p className={`mt-2 ${resultClasses(classResult.ok)}`}>
            {classResult.message}
            {classResult.bookingId && (
              <button
                type="button"
                onClick={() => undoClassBooking(classResult.bookingId)}
                disabled={booking}
                className="ml-2 text-un1t-subtle underline hover:text-un1t-text max-md:min-h-[44px] max-md:px-2 disabled:opacity-50"
              >
                Undo
              </button>
            )}
          </p>
        )}
      </div>

      {conversationId && (
        <label className="flex items-center gap-2 text-sm text-un1t-subtle max-md:min-h-[44px]">
          <input
            type="checkbox"
            checked={dropInThread}
            onChange={e => setDropInThread(e.target.checked)}
            className="h-4 w-4 accent-un1t-accent"
          />
          {notifyLabel}
        </label>
      )}
    </div>
  )
}

export default BookPanel
