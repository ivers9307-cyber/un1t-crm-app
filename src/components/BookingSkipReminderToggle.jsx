'use client'

// Per-booking reminder skip toggle (mig 075). Operator-side: a
// customer asked "please don't remind me about this booking",
// the operator clicks the bell to mute it. No side effects, just
// metadata the runner reads. C134 WEBBOOKINGWRITES.1: written through
// POST /api/bookings/[id]/skip-reminder (the WEB `bookings` key at the
// booking's studio), no longer the browser client, whose RLS judged the
// PHONE key; a failure puts the bell back and says so.
//
// Hidden for past bookings (date in the past) and for bookings
// whose reminder was already sent / skipped (reminder_sent_at
// stamped). After that point the flag is moot.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Bell, BellOff } from 'lucide-react'
import { todayStrIn, DEFAULT_TZ } from '@shared/zoned-time'

const SKIP_FAILED = 'Could not change the reminder setting. Try again.'

// `zone` is the booking's studio zone (TZ.7): booking_date is that studio's
// calendar day, so "past" is judged on its clock.
export default function BookingSkipReminderToggle({ bookingId, skipReminder, reminderSentAt, bookingDate, zone = DEFAULT_TZ }) {
  const [skip, setSkip] = useState(!!skipReminder)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const router = useRouter()

  // Hide the toggle once the runner has already acted on this
  // booking. Either the reminder went out, or it was previously
  // skipped — either way, flipping the flag now changes nothing.
  if (reminderSentAt) return null

  // Hide for past bookings — the time has gone, reminders aren't
  // relevant. Cleaner than showing a no-op control.
  const today = todayStrIn(zone)
  if (bookingDate && bookingDate < today) return null

  async function toggle() {
    setBusy(true)
    setError(null)
    const next = !skip
    setSkip(next)
    try {
      const res = await fetch(`/api/bookings/${bookingId}/skip-reminder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skip_reminder: next }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.success) {
        setSkip(!next)
        setError(data?.error || SKIP_FAILED)
        return
      }
      router.refresh()
    } catch {
      setSkip(!next)
      setError(SKIP_FAILED)
    } finally {
      setBusy(false)
    }
  }

  const Icon = skip ? BellOff : Bell
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        onClick={toggle}
        disabled={busy}
        title={skip
          ? 'Reminder skipped. Click to re-enable'
          : 'Reminder enabled. Click to skip for this booking only'}
        aria-pressed={skip}
        className={`grid h-11 w-11 place-items-center rounded-lg transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent disabled:opacity-50 md:h-9 md:w-9 ${
          skip
            ? 'bg-tone-apricot text-tone-apricot-ink'
            : 'text-un1t-subtle hover:bg-un1t-control hover:text-un1t-text'
        }`}
      >
        <Icon size={18} aria-hidden="true" />
      </button>
      {error && (
        <span role="alert" className="absolute left-0 top-full z-10 mt-1 w-56 rounded-lg border border-un1t-border bg-un1t-bg p-2 text-sm text-un1t-danger shadow-lg md:left-auto md:right-0">{error}</span>
      )}
    </span>
  )
}
