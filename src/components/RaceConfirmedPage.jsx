'use client'

// RaceConfirmedPage — post-payment success page (mig 084).
//
// Polls the registration once on load. If the status is still
// pending_payment (webhook hasn't landed yet), polls every 2s for up
// to 20 seconds — in practice the webhook beats the redirect 99% of the
// time. Every other outcome is an end state with its own words and way
// forward (`pageState`, `STATE_COPY`): the page never says "finalising"
// for an entry that is cancelled, lapsed, or still unpaid after the poll.
//
// EVENTCONFIRM.1 — the confirmed state fits the event's kind: its heading,
// sentence, "how many" cell and "what's next" come from the kind copy map the
// signup widget uses (src/lib/event-kind-copy.js), so a workshop is not a
// "team" on a "start line" and one person is never a team. A confirmed entry
// also gets a map link for the venue's address, a WhatsApp / native share of
// the event's own page, and a line pointing at the confirmation email, which
// is where the manage link lives: this page is keyed by a registration id,
// which is not a secret, so it never holds that link itself.

import { useEffect, useState, useRef } from 'react'
import Link from 'next/link'
import { Loader2, AlertCircle, Calendar, BadgeCheck, QrCode, MapPin, Share2, Mail } from 'lucide-react'
import { timeRowLabel } from '@/lib/event-time-slots'
import { confirmedCopy } from '@/lib/event-kind-copy'
import { formatRecordDay } from '@/lib/record-time'

const POLL_BUDGET_MS = 20_000
const POLL_EVERY_MS = 2000

// Which of the page's states an entry is in. `polling` is true only while an
// unpaid entry is still inside the poll's budget.
//   confirmed    paid (or free): the pass, as before.
//   finalising   unpaid, the poll is still running: as before.
//   unconfirmed  unpaid and the poll gave up: "Check again" and "Register again".
//   lapsed       unpaid past the event's hold: never resumed, register again.
//   cancelled    the entry was cancelled.
//   placed       a solo entrant staff placed into a team.
//   other        any other status: one neutral sentence.
export function pageState(data, polling) {
  const status = data?.status
  if (status === 'confirmed') return 'confirmed'
  if (status === 'pending_payment') {
    if (data.lapsed) return 'lapsed'
    return polling ? 'finalising' : 'unconfirmed'
  }
  if (status === 'cancelled') return 'cancelled'
  if (status === 'placed') return 'placed'
  return 'other'
}

// The header's words for each state that is not `confirmed` (whose line names
// the team and event, below). `lapsed` shows the operator's own sentence when
// the event has one (`lapsed_message`), as the entry page does.
const STATE_COPY = {
  finalising: { title: 'Almost there…', body: 'Finalising your payment — this should only take a moment.' },
  unconfirmed: { title: 'Payment not confirmed', body: 'We have not had confirmation of your payment yet, so your place is not confirmed. If you have paid, it can take a few minutes to reach us.' },
  lapsed: { title: 'Entry lapsed', body: 'This entry was not paid for in time, so its place was released.' },
  // No open checkout to offer: either the payment is still settling, or the
  // checkout failed or expired inside the hold. One sentence true of both.
  unconfirmed_no_checkout: { title: 'Payment not confirmed', body: 'We have not had confirmation of a payment for this entry, so your place is not confirmed. If you have paid, it can take a few minutes to reach us: check again shortly. If your checkout expired or did not go through, register again.' },
  cancelled: { title: 'Entry cancelled', body: 'This entry has been cancelled.' },
  placed: { title: 'Placed in a team', body: 'This entry has been placed in a team.' },
  other: { title: 'Your entry', body: 'There is nothing to pay for this entry. Contact the event team if you have a question about it.' },
}
const ACTION_COPY = {
  check_again: 'Check again',
  checking: 'Checking…',
  register_again: 'Register again',
  check_failed: 'We could not check just now. Try again in a moment.',
  load_failed: 'We could not load your entry. Check your connection and try again.',
}
// EVENTCONFIRM.1 — the confirmed entry's extras. The email line shows only
// when a confirmation email went (`email.sent` from the read) and is true to
// what that email holds (`email.manage_link`).
export const CONFIRMED_EXTRAS_COPY = {
  map: 'Open in Maps',
  share_heading: 'Bring someone',
  whatsapp: 'Share on WhatsApp',
  share: 'Share',
  copied: 'Link copied',
  email_with_manage: 'We’ve emailed your confirmation, with a link to manage your booking.',
  email_plain: 'We’ve emailed your confirmation with your check-in code.',
}

const linkBtn = 'flex items-center justify-center gap-1.5 text-[13px] font-semibold py-3 rounded-xl border border-white/18 text-white/90 bg-white/[0.03] hover:bg-white/[0.08] hover:border-white/40 transition-colors'

// The share row: a wa.me link (the person picks the chat) and one button that
// opens the phone's share sheet where there is one, else copies the link.
// `share` is the read's { url, title, text, whatsapp_url }: public facts only.
function ShareRow({ share }) {
  const [copied, setCopied] = useState(false)
  // "Link copied" is a moment's answer, then the button is "Share" again.
  useEffect(() => {
    if (!copied) return undefined
    const t = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(t)
  }, [copied])
  async function shareOrCopy() {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: share.title, text: share.title, url: share.url })
        return
      } catch (e) {
        // The person closed the sheet: nothing to do. Anything else: copy.
        if (e?.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(share.url)
      setCopied(true)
    } catch {
      // No clipboard either (an old in-app browser): the WhatsApp link stands.
    }
  }
  return (
    <div className="mt-5">
      <div className="flex items-center justify-center gap-2 text-[12px] text-white/55 mb-2"><Share2 size={14} /> {CONFIRMED_EXTRAS_COPY.share_heading}</div>
      <div className="grid grid-cols-2 gap-2">
        {share.whatsapp_url && (
          <a href={share.whatsapp_url} target="_blank" rel="noopener noreferrer" className={linkBtn}>{CONFIRMED_EXTRAS_COPY.whatsapp}</a>
        )}
        <button type="button" onClick={shareOrCopy} className={linkBtn}>
          <span role="status">{copied ? CONFIRMED_EXTRAS_COPY.copied : CONFIRMED_EXTRAS_COPY.share}</span>
        </button>
      </div>
    </div>
  )
}

// `brandName` (optional): names the organisation on the verified-member badge.
export default function RaceConfirmedPage({ slug, registrationId, brandName = '' }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [polling, setPolling] = useState(false)
  // "Try again" (nothing loaded yet) starts the poll afresh; "Check again"
  // (an entry is on screen) is ONE read, never another 20 seconds of polling.
  const [attempt, setAttempt] = useState(0)
  const [checking, setChecking] = useState(false)
  // A "Check again" read that was refused or dropped: a short plain note.
  const [checkFailed, setCheckFailed] = useState(false)
  const stoppedAt = useRef(null)
  const loaded = useRef(false)

  useEffect(() => {
    if (!registrationId) {
      setError('Missing registration reference. Check the link from your confirmation email.')
      return
    }
    let cancelled = false
    let pollTimer = null
    const singleRead = loaded.current
    stoppedAt.current = Date.now() + (singleRead ? 0 : POLL_BUDGET_MS)

    async function tick() {
      try {
        const r = await fetch(`/api/public/event-registrations/${registrationId}`, { cache: 'no-store' })
        const j = await r.json()
        if (cancelled) return
        setChecking(false)
        if (!j.success) {
          setPolling(false)
          // A refusal on a later read (a rate limit, say) keeps what the page
          // already shows; only a first read with no answer is an error page.
          if (!loaded.current) setError({ message: j.error || 'Could not load registration', retry: false })
          else if (singleRead) setCheckFailed(true)
          return
        }
        loaded.current = true
        setError(null)
        setData(j.data)
        // A lapsed entry is still pending_payment, and is never resumed: stop.
        if (j.data.status === 'pending_payment' && !j.data.lapsed && Date.now() < stoppedAt.current) {
          setPolling(true)
          pollTimer = setTimeout(tick, POLL_EVERY_MS)
        } else {
          setPolling(false)
        }
      } catch {
        if (cancelled) return
        // A dropped connection or an unreadable answer: the poll stops. With
        // an entry already on screen it becomes "not confirmed yet" with
        // "Check again"; with nothing loaded, a plain sentence and a retry.
        setChecking(false)
        setPolling(false)
        if (!loaded.current) setError({ message: ACTION_COPY.load_failed, retry: true })
        else if (singleRead) setCheckFailed(true)
      }
    }
    tick()
    return () => { cancelled = true; if (pollTimer) clearTimeout(pollTimer) }
  }, [registrationId, attempt])

  const checkAgain = () => { setChecking(true); setCheckFailed(false); setError(null); setAttempt((n) => n + 1) }

  if (error) {
    const message = typeof error === 'string' ? error : error.message
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center p-6">
        <div className="lp-card-glow rounded-2xl p-8 max-w-sm text-center">
          <AlertCircle size={32} className="mx-auto text-red-400 mb-3" />
          <p className="text-white/70">{message}</p>
          {error.retry && (
            <button type="button" onClick={checkAgain} className="mt-4 text-sm font-semibold underline underline-offset-4 text-white/90 hover:text-white">
              Try again
            </button>
          )}
        </div>
      </div>
    )
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center p-6">
        <Loader2 size={28} className="animate-spin text-white/40" />
      </div>
    )
  }

  const state = pageState(data, polling)
  const isConfirmed = state === 'confirmed'
  const noCheckout = state === 'unconfirmed'
  const copy = (noCheckout ? STATE_COPY.unconfirmed_no_checkout : STATE_COPY[state]) || STATE_COPY.other
  // The pass (QR, facts, calendar) and "What's next" belong to an entry that
  // is confirmed or may still be: not to a cancelled, lapsed or other one.
  const showPass = state === 'confirmed' || state === 'finalising' || state === 'unconfirmed'
  // An ended entry is drawn in a neutral tone; one still waiting, in amber.
  const waiting = state === 'finalising' || state === 'unconfirmed'
  const eventPath = `/event/${slug}`
  const race = data.race || {}
  const team = data.team || {}
  const wave = data.wave
  const members = (team.team_members || []).slice().sort((a, b) =>
    (a.role === 'captain' ? 0 : 1) - (b.role === 'captain' ? 0 : 1)
  )
  // Per-attendee check-in QR URLs, minted server-side once confirmed.
  const membersWithQr = members.filter((m) => m.qr_url)

  // CALENDAR.1 — the server built the links (the .ics route carries the
  // tenant's identity and the studio-zone instant); none when no session.
  const calendar = data.calendar || null

  // A `date` column is a calendar day: written as it is, never re-zoned.
  const dateLabel = race.race_date
    ? formatRecordDay(String(race.race_date).slice(0, 10), null, { weekday: 'short', day: 'numeric', month: 'short' })
    : null
  // EVENTCONFIRM.1 — the kind's own words. Places = the team's size (the
  // roster's length when a size is missing): one place is never a "team".
  const places = Number.isInteger(team.size) && team.size > 0 ? team.size : Math.max(members.length, 1)
  const kindCopy = confirmedCopy(race.kind, { eventName: race.name, teamName: team.name, places })
  const share = isConfirmed && data.share?.url ? data.share : null
  // CALENDAR.1 — the server's safe venue text first (never an anchor label).
  const whereLabel = race.where || race.locations?.address || race.locations?.name

  return (
    <div className="min-h-screen bg-black text-white px-4 pt-16 pb-20">
      <div className="max-w-md mx-auto">
        {/* ── Header ─────────────────────────────────────────────── */}
        <div className="text-center mb-7">
          {isConfirmed ? (
            <div className="w-[60px] h-[60px] mx-auto mb-5 rounded-full grid place-items-center bg-emerald-500/10 border border-emerald-500/30">
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="text-emerald-400">
                <path className="lp-check-path" d="M20 6 9 17l-5-5" />
              </svg>
            </div>
          ) : state === 'finalising' ? (
            <div className="w-[60px] h-[60px] mx-auto mb-5 rounded-full grid place-items-center bg-amber-500/10 border border-amber-500/30 text-amber-400">
              <Loader2 size={28} className="animate-spin" />
            </div>
          ) : (
            <div className={`w-[60px] h-[60px] mx-auto mb-5 rounded-full grid place-items-center border ${waiting ? 'bg-amber-500/10 border-amber-500/30 text-amber-400' : 'bg-white/5 border-white/15 text-white/60'}`}>
              <AlertCircle size={28} />
            </div>
          )}
          <h1 className="text-3xl font-bold uppercase tracking-tight">
            {isConfirmed ? kindCopy.title : copy.title}
          </h1>
          <p className="text-sm text-white/60 mt-2" role={isConfirmed || state === 'finalising' ? undefined : 'status'}>
            {isConfirmed
              ? <>{kindCopy.sentence.before}<strong className="text-white font-semibold">{kindCopy.sentence.strong}</strong>{kindCopy.sentence.after}</>
              : state === 'lapsed' && data.lapsed_message ? data.lapsed_message : copy.body}
          </p>

          {state === 'unconfirmed' && (
            <div className="mt-5 flex flex-col items-center gap-3">
              <button type="button" onClick={checkAgain} disabled={checking} className="inline-flex items-center gap-2 text-sm font-semibold underline underline-offset-4 text-white/90 hover:text-white disabled:opacity-50">
                {checking && <Loader2 size={14} className="animate-spin" />}
                {checking ? ACTION_COPY.checking : ACTION_COPY.check_again}
              </button>
              {checkFailed && <p className="text-xs text-white/60" role="alert">{ACTION_COPY.check_failed}</p>}
              {noCheckout && (
                <a href={eventPath} className="text-sm font-semibold underline underline-offset-4 text-white/90 hover:text-white">
                  {ACTION_COPY.register_again}
                </a>
              )}
            </div>
          )}
          {state === 'lapsed' && (
            <a href={eventPath} className="lp-btn w-full mt-5">
              <span>{ACTION_COPY.register_again}</span>
              <span className="lp-btn-arrow">→</span>
            </a>
          )}
        </div>

        {/* ── Ticket pass ────────────────────────────────────────── */}
        {showPass && (
        <div className="lp-card-glow rounded-2xl overflow-hidden">
          {/* top: event eyebrow + check-in QR */}
          <div className="p-6 pb-5 text-center">
            <p className="text-[11px] uppercase tracking-[0.2em] text-white/45 font-semibold mb-4">
              {race.name}
            </p>
            {membersWithQr.length > 0 ? (
              <>
                <div className={`grid gap-4 ${membersWithQr.length === 1 ? 'grid-cols-1 justify-items-center' : 'grid-cols-2'}`}>
                  {membersWithQr.map((m) => {
                    const dim = membersWithQr.length === 1 ? 150 : 128
                    return (
                      <div key={m.id} className="flex flex-col items-center">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={m.qr_url}
                          alt={`Check-in code for ${m.name}`}
                          width={dim}
                          height={dim}
                          style={{ width: dim, height: dim }}
                          className="rounded-2xl bg-white p-2.5"
                        />
                        <span className="mt-2 text-[12px] text-white/75 inline-flex items-center gap-1">
                          {m.is_member && <BadgeCheck size={12} className="text-emerald-400" />}
                          {m.name}
                          {m.role === 'captain' && (
                            <span className="text-[10px] uppercase tracking-wider text-amber-400 font-semibold">· Captain</span>
                          )}
                        </span>
                      </div>
                    )
                  })}
                </div>
                <p className="mt-4 text-[11px] uppercase tracking-[0.16em] text-white/45">
                  {membersWithQr.length > 1 ? 'Show each attendee’s code at the door' : 'Show at the door to check in'}
                </p>
              </>
            ) : (
              <>
                <div className="mx-auto w-[150px] h-[150px] rounded-2xl bg-white/[0.04] border border-white/12 grid place-items-center">
                  <QrCode size={54} strokeWidth={1.25} className="text-white/25" />
                </div>
                <p className="mt-3 text-[11px] uppercase tracking-[0.16em] text-white/45">
                  {isConfirmed
                    ? 'Your check-in QR is in your confirmation email'
                    : 'Your check-in code appears once payment is confirmed'}
                </p>
              </>
            )}
          </div>

          {/* perforated divider — notches clip against the card's overflow-hidden */}
          <div className="relative h-6">
            <div className="absolute top-1/2 left-4 right-4 -translate-y-1/2 border-t border-dashed border-white/15" />
            <div className="absolute top-1/2 -left-3 -translate-y-1/2 w-6 h-6 rounded-full bg-black" />
            <div className="absolute top-1/2 -right-3 -translate-y-1/2 w-6 h-6 rounded-full bg-black" />
          </div>

          {/* bottom: facts grid + roster + calendar */}
          <div className="p-6 pt-5">
            <dl className="grid grid-cols-2 gap-px bg-white/10 rounded-xl overflow-hidden">
              {dateLabel && (
                <div className="bg-black p-3">
                  <dt className="text-[10px] uppercase tracking-[0.14em] text-white/45 font-semibold">Date</dt>
                  <dd className="text-[15px] font-semibold mt-1">{dateLabel}</dd>
                </div>
              )}
              {wave && (
                <div className="bg-black p-3">
                  <dt className="text-[10px] uppercase tracking-[0.14em] text-white/45 font-semibold">{timeRowLabel(race.kind)}</dt>
                  <dd className="text-[15px] font-semibold mt-1">
                    {wave.label ? `${wave.label} · ` : ''}{(wave.start_time || '').slice(0, 5)}
                  </dd>
                </div>
              )}
              {whereLabel && (
                <div className="bg-black p-3">
                  <dt className="text-[10px] uppercase tracking-[0.14em] text-white/45 font-semibold">Where</dt>
                  <dd className="text-[15px] font-semibold mt-1">{whereLabel}</dd>
                  {race.map_url && (
                    <a href={race.map_url} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-flex items-center gap-1 text-[12px] text-white/70 underline underline-offset-4 hover:text-white">
                      <MapPin size={12} /> {CONFIRMED_EXTRAS_COPY.map}
                    </a>
                  )}
                </div>
              )}
              {kindCopy.fact && (team.size || members.length > 0) && (
                <div className="bg-black p-3">
                  <dt className="text-[10px] uppercase tracking-[0.14em] text-white/45 font-semibold">{kindCopy.fact.label}</dt>
                  <dd className="text-[15px] font-semibold mt-1">{kindCopy.fact.value}</dd>
                </div>
              )}
            </dl>

            {members.length > 0 && membersWithQr.length === 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {members.map((m) => (
                  <span key={m.id} className="inline-flex items-center gap-1.5 text-[13px] px-3 py-1.5 rounded-full bg-white/5 border border-white/12">
                    {m.is_member && (
                      <BadgeCheck size={13} className="text-emerald-400" title={brandName ? `Verified ${brandName} member` : 'Verified member'} />
                    )}
                    <span>{m.name}</span>
                    {m.role === 'captain' && (
                      <span className="text-[10px] uppercase tracking-wider text-amber-400 font-semibold">Captain</span>
                    )}
                  </span>
                ))}
              </div>
            )}

            {calendar && (
              <div className="mt-5">
                <div className="flex items-center justify-center gap-2 text-[12px] text-white/55 mb-2"><Calendar size={14} /> Add to calendar</div>
                <div className="grid grid-cols-2 gap-2">
                  <a href={calendar.ics_url} className="flex items-center justify-center text-[13px] font-semibold py-3 rounded-xl border border-white/18 text-white/90 bg-white/[0.03] hover:bg-white/[0.08] hover:border-white/40 transition-colors">Apple / Outlook</a>
                  <a href={calendar.google_url} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center text-[13px] font-semibold py-3 rounded-xl border border-white/18 text-white/90 bg-white/[0.03] hover:bg-white/[0.08] hover:border-white/40 transition-colors">Google</a>
                </div>
              </div>
            )}

            {share && <ShareRow share={share} />}
          </div>
        </div>
        )}

        {/* The manage link lives in the confirmation email, never here. The
            line shows only when the read says that email was sent. */}
        {isConfirmed && data.email?.sent === true && race.kind !== 'lead_gen' && (
          <p className="mt-4 flex items-start justify-center gap-2 text-[13px] text-white/65 text-center">
            <Mail size={14} className="mt-0.5 shrink-0" />
            <span>{data.email?.manage_link ? CONFIRMED_EXTRAS_COPY.email_with_manage : CONFIRMED_EXTRAS_COPY.email_plain}</span>
          </p>
        )}

        {/* ── What's next ────────────────────────────────────────── */}
        {showPass && (
        <div className="mt-6 p-4 rounded-xl bg-white/[0.03] border border-white/10 text-xs text-white/60 leading-relaxed">
          <strong className="block text-white/90 mb-1 font-semibold">What&apos;s next:</strong>
          {kindCopy.whatsNext}
        </div>
        )}

        <div className="mt-6 text-center">
          <Link href={eventPath} className="text-sm text-white/60 hover:text-white underline underline-offset-4">
            ← Back to {race.name || 'the event'}
          </Link>
        </div>
      </div>
    </div>
  )
}
