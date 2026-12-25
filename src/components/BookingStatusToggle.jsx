'use client'

// Booking status pill on /bookings. Three flows:
//
//   confirmed → completed   POST /api/bookings/[id]/status (low-stakes;
//                           the customer turned up)
//   confirmed → no_show     same, operator marking a no-show
//   confirmed → cancelled   goes through POST /api/bookings/[id]/cancel
//                           with a confirm dialog + optional
//                           customer email. Cancel is the one
//                           transition with side effects (notify),
//                           so it gets the API path. Tier 2.
//
// Status pill colours use the un1t light-theme ramp: -700 text on
// /20 tinted background reads cleanly without washing out.
//
// C134 WEBBOOKINGWRITES.1 — completed/no_show/confirmed used to be a
// browser-client write (RLS judged the PHONE `bookings` key, and the answer
// was never read, so a refused write looked done). It is the service-role
// route now, judged on the WEB key at the booking's studio; a failure puts
// the old status back and shows the route's error. `canEdit` false renders a
// plain label (the page passes the route's rule).

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronDown } from 'lucide-react'
import { Button, Field, Modal, Tag } from '@/components/ui'
import { tagClasses } from '@/components/ui/styles'
import { INPUT } from './field-classes'

const STATUS_FAILED = 'Could not change the booking status. Try again.'

const STATUS_TONES = { confirmed: 'mint', completed: 'neutral', cancelled: 'rose', no_show: 'apricot' }
const toneOf = (status) => STATUS_TONES[status] || STATUS_TONES.confirmed

const statusOptions = ['confirmed', 'completed', 'cancelled', 'no_show']

export default function BookingStatusToggle({ bookingId, currentStatus, canEdit = true }) {
  const [status, setStatus] = useState(currentStatus)
  const [open, setOpen] = useState(false)
  const [cancelModal, setCancelModal] = useState(false)
  const [error, setError] = useState(null)
  const router = useRouter()

  async function setNonCancelStatus(newStatus) {
    const previous = status
    setStatus(newStatus)
    setOpen(false)
    setError(null)
    try {
      const res = await fetch(`/api/bookings/${bookingId}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.success) {
        setStatus(previous)
        setError(data?.error || STATUS_FAILED)
        return
      }
      router.refresh()
    } catch {
      setStatus(previous)
      setError(STATUS_FAILED)
    }
  }

  // A cancelled booking is a label too: cancel is one-way (the route answers
  // 409), so a menu of writes that can only fail is not offered.
  if (!canEdit || status === 'cancelled') {
    return (
      <Tag tone={toneOf(status)} className="!inline-block first-letter:uppercase">{status.replace('_', ' ')}</Tag>
    )
  }

  function handlePick(newStatus) {
    setOpen(false)
    if (newStatus === 'cancelled' && status !== 'cancelled') {
      setCancelModal(true)
      return
    }
    setNonCancelStatus(newStatus)
  }

  return (
    <div className="relative">
      <button
        type="button"
        aria-expanded={open}
        title="Change the status of this booking"
        onClick={() => setOpen(!open)}
        className="group inline-flex min-h-[44px] items-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent md:min-h-[36px]"
      >
        <span className={tagClasses({ tone: toneOf(status), className: 'group-hover:underline' })}>
          <span className="inline-block first-letter:uppercase">{status.replace('_', ' ')}</span>
          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      </button>
      {error && (
        <p role="alert" className="absolute left-0 top-full z-10 mt-1 w-56 rounded-lg border border-un1t-border bg-un1t-bg p-2 text-sm text-un1t-danger shadow-lg md:left-auto md:right-0">{error}</p>
      )}
      {open && (
        <div className="absolute left-0 top-full z-10 mt-1 min-w-[150px] rounded-xl border border-un1t-border bg-un1t-bg py-1 shadow-lg md:left-auto md:right-0">
          {statusOptions.map(opt => (
            <button
              key={opt}
              type="button"
              onClick={() => handlePick(opt)}
              className={`flex min-h-[44px] w-full items-center px-3.5 text-left text-sm hover:bg-un1t-surface md:min-h-[36px] ${
                opt === status ? 'font-semibold text-un1t-text' : 'text-un1t-subtle'
              }`}
            >
              <span className="inline-block first-letter:uppercase">{opt.replace('_', ' ')}</span>
            </button>
          ))}
        </div>
      )}

      {cancelModal && (
        <CancelBookingModal
          bookingId={bookingId}
          onClose={() => setCancelModal(false)}
          onCancelled={() => {
            setStatus('cancelled')
            setCancelModal(false)
            router.refresh()
          }}
        />
      )}
    </div>
  )
}

function CancelBookingModal({ bookingId, onClose, onCancelled }) {
  const [notify, setNotify] = useState(true)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function handleCancel() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/bookings/${bookingId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notify_customer: notify, reason: reason.trim() || null }),
      })
      const data = await res.json()
      if (!data.success) {
        setError(data.error || 'Cancellation failed')
        setBusy(false)
        return
      }
      onCancelled()
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Cancel this booking?"
      size="sm"
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Keep booking</Button>
          <Button variant="danger" onClick={handleCancel} loading={busy}>{busy ? 'Cancelling…' : 'Cancel booking'}</Button>
        </>
      )}
    >
      <div className="space-y-4">
        <p className="text-sm text-un1t-subtle">
          The customer&apos;s slot will be released. This is one-way: re-booking requires a new reservation.
        </p>
        <label className="flex cursor-pointer items-start gap-2.5 text-sm text-un1t-text">
          <input type="checkbox" checked={notify} onChange={e => setNotify(e.target.checked)} className="h-5 w-5 shrink-0 accent-un1t-accent" />
          <span>
            Email the customer that their booking has been cancelled.
            <span className="mt-0.5 block text-un1t-subtle">
              Skipped automatically if they&apos;ve opted out of administrative emails.
            </span>
          </span>
        </label>
        {notify && (
          <Field id={`cancel-reason-${bookingId}`} label="Reason (optional, included in the email)">
            {(p) => (
              <textarea {...p} value={reason} onChange={e => setReason(e.target.value)} rows={2}
                placeholder="e.g. Class is full / Coach unavailable" className={`${INPUT} w-full resize-none`} />
            )}
          </Field>
        )}
        {error && <div role="alert" className="rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink">{error}</div>}
      </div>
    </Modal>
  )
}
