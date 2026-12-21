'use client'

// EventOpensSoon — OPENSOON.1. What the public event page shows while booking
// has not opened yet (RaceSignupWidget renders it only when
// registration_state === 'not_yet_open'):
//
//   - WHEN booking opens, on the event studio's clock (formatRecordTime in the
//     studio's zone; the zone's short name is added only for a visitor whose
//     own clock differs, and never during hydration);
//   - at that moment it ASKS THE SERVER (the public event read) and turns
//     into "Booking is open" only when the server says the window is open: a
//     visitor's clock may be fast, and the opening may have been moved. While
//     the server still says "not yet" it keeps what it shows and asks again
//     after a growing wait (5 s doubling to 60 s, MAX_CHECKS times), or shows
//     the new time when the opening moved. It never reloads by itself: the
//     one button reloads the page, and the page's own read serves the form;
//   - "Email me when booking opens": an email address and nothing else,
//     posted to /api/public/events/[slug]/notify-open. One email goes, once,
//     when the window opens. No marketing tick: it is not a marketing sign-up.
//
// The sentences here are short fixed transactional copy, as the waitlist
// form's are.

import { useEffect, useState } from 'react'
import { AlertCircle, Check, Clock, Loader2 } from 'lucide-react'
import { useTurnstile } from '@/components/useTurnstile'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'

export const OPENS_SOON_COPY = {
  open_now: 'Booking is open.',
  book_now: 'Book now',
  form_heading: 'Email me when booking opens',
  form_blurb: 'One email, when booking opens. Nothing else.',
  submit: 'Email me',
  submitting: 'Saving…',
  done: 'Done. We’ll email you once, when booking opens.',
  failed: 'We could not save that. Please try again.',
}

const WHEN = { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }
// setTimeout holds at most 2^31-1 ms (about 24 days); a later opening is
// simply not timed, and the page says when on its next load.
const MAX_TIMER_MS = 2_000_000_000
const RECHECK_BASE_MS = 5_000
const RECHECK_MAX_MS = 60_000
const MAX_CHECKS = 10

/** "Saturday 4 July at 09:00" on the studio's clock; null for no opening time. Pure. */
export function opensAtLabel(opensAt, zone, viewerZone = null) {
  if (!opensAt || Number.isNaN(Date.parse(opensAt))) return null
  return formatRecordTime(opensAt, zone, WHEN, 'en-IE', viewerZone)
}

function validEmail(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)
}

export default function EventOpensSoon({ slug, opensAt = null, zone = null, notYetCopy = '', opensLabel = 'Booking opens' }) {
  const turnstile = useTurnstile()
  const viewerZone = useViewerZone()
  const [opened, setOpened] = useState(false)
  // The opening time on show: the page's, until the server gives a later one.
  const [movedTo, setMovedTo] = useState(null)
  const at = movedTo || opensAt
  const [email, setEmail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(false)

  // The live switch. The local timer only decides WHEN to ask; the server's
  // own read decides whether booking is open.
  useEffect(() => {
    const atMs = at ? Date.parse(at) : NaN
    if (!Number.isFinite(atMs)) return undefined
    const wait = atMs - Date.now()
    if (wait > MAX_TIMER_MS) return undefined
    let stopped = false
    let timer = null
    const again = (n) => {
      if (stopped || n > MAX_CHECKS) return
      // check 2 waits 5 s, check 3 10 s, … up to 60 s.
      timer = setTimeout(() => check(n), Math.min(RECHECK_BASE_MS * 2 ** (n - 2), RECHECK_MAX_MS))
    }
    async function check(n) {
      try {
        const res = await fetch(`/api/public/events/${slug}`, { cache: 'no-store' })
        const json = await res.json()
        if (stopped) return
        const state = json?.success ? json.data?.registration_state : null
        // 'full' is an open window with no places: the page's read says so.
        if (state === 'open' || state === 'full') { setOpened(true); return }
        if (state === 'closed') return
        const serverAt = json?.data?.registration_opens_at
        if (state === 'not_yet_open' && serverAt && Date.parse(serverAt) > atMs + 1000) { setMovedTo(serverAt); return }
      } catch {
        if (stopped) return
      }
      again(n + 1)
    }
    timer = setTimeout(() => check(1), Math.max(wait, 0) + 1000)
    return () => { stopped = true; if (timer) clearTimeout(timer) }
  }, [at, slug])

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)
    if (!validEmail(email.trim())) { setError('Add a valid email.'); return }
    setSubmitting(true)
    try {
      const res = await fetch(`/api/public/events/${slug}/notify-open`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await turnstile.headers()) },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      })
      const json = await res.json().catch(() => ({}))
      if (res.status === 409 && json.code === 'open') { setOpened(true); return }
      if (!res.ok || json.success === false) {
        setError(json.error || OPENS_SOON_COPY.failed)
        return
      }
      setDone(true)
    } catch {
      setError(OPENS_SOON_COPY.failed)
    } finally {
      setSubmitting(false)
    }
  }

  if (opened) {
    return (
      <div className="mb-5 p-4 rounded-xl bg-white/5 border border-white/20 text-white/90 text-sm" role="status">
        <p className="flex items-start gap-2"><Check size={16} className="mt-0.5 shrink-0" /> {OPENS_SOON_COPY.open_now}</p>
        <button type="button" onClick={() => window.location.reload()} className="lp-btn w-full mt-3">
          <span>{OPENS_SOON_COPY.book_now}</span>
          <span className="lp-btn-arrow">→</span>
        </button>
      </div>
    )
  }

  const when = opensAtLabel(at, zone, viewerZone)
  const inputCls = 'w-full bg-white/5 border border-white/15 rounded-xl px-3.5 py-3 text-[15px] text-white placeholder-white/35 focus:outline-none focus:bg-white/10 focus:border-white/45 transition-colors'
  const labelCls = 'block text-[11px] font-semibold uppercase tracking-[0.14em] text-white/55 mb-2'

  return (
    <div className="mb-6">
      <div className="mb-4 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-sm flex items-start gap-2">
        <Clock size={14} className="mt-0.5 shrink-0" />
        <span>
          {when
            ? <><strong className="text-amber-200">{opensLabel}</strong> {when}.</>
            : notYetCopy}
        </span>
      </div>

      {done ? (
        <div className="p-4 rounded-xl bg-white/5 border border-white/15 text-white/85 text-sm flex items-start gap-2" role="status">
          <Check size={16} className="mt-0.5 shrink-0" />
          <span>{OPENS_SOON_COPY.done}</span>
        </div>
      ) : (
        <form noValidate onSubmit={handleSubmit} className="p-4 rounded-xl border border-white/15 bg-white/[0.03] space-y-3" aria-label={OPENS_SOON_COPY.form_heading}>
          <div>
            <h3 className="text-base font-semibold text-white">{OPENS_SOON_COPY.form_heading}</h3>
            <p className="text-[13px] text-white/55 mt-1">{OPENS_SOON_COPY.form_blurb}</p>
          </div>
          <div>
            <label className={labelCls} htmlFor={`on-email-${slug}`}>Email *</label>
            <input id={`on-email-${slug}`} type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          </div>
          {error && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-sm flex items-start gap-2" role="alert">
              <AlertCircle size={14} className="mt-0.5 shrink-0" /> {error}
            </div>
          )}
          <button type="submit" disabled={submitting} className="lp-btn w-full disabled:opacity-50 disabled:pointer-events-none">
            {submitting && <Loader2 size={16} className="animate-spin" />}
            <span>{submitting ? OPENS_SOON_COPY.submitting : OPENS_SOON_COPY.submit}</span>
          </button>
        </form>
      )}
    </div>
  )
}
