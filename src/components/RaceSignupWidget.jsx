'use client'

// RaceSignupWidget — public signup widget for an event of any kind
// (race | workshop | seminar | open_day | masterclass). Lives at
// /event/[slug]. Standalone from BookingWidget (which is for
// Calendly-style slot booking).
//
// The component name + filename keep the "Race" prefix because
// many internal imports reference it; the user-facing UI says
// "Event" / "Booking" depending on kind. A future internal rename
// can rename the file without changing behaviour.
//
// Kind-aware behaviour (mig 122 added the discriminator on
// race_events.kind):
//   - kind='race': Original team-first signup. Team name required,
//     wave picker shown (multiple waves), N−1 member name+email
//     pairs for N>1, "Register team" submit.
//   - kind != 'race': Single time slot (one synthetic wave auto-
//     selected and the picker hidden), no team name (auto-derived
//     from captain name client-side so the underlying team_id FK
//     stays satisfied), N−1 attendee name+email pairs for N>1
//     (per Richard's spec: every seat captures name+email regardless
//     of buy mode — solo, bring-a-friend, group), terminology
//     relabelled ("team member" → "attendee", "Pick wave" hidden,
//     submit "Register" / "Buy N seats").
//
// Same pricing path (mig 084 — member/non-member per-head pricing,
// member-validation, members-only flag, Revolut Race embedded
// checkout) regardless of kind. The /register API handler is
// indifferent to kind.

import { Suspense, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Calendar, Clock, MapPin, AlertCircle, Loader2, Check, BadgeCheck, BadgeEuro, Info } from 'lucide-react'
import { timePickerWaves, initialWaveId, formatTimeChoices } from '@/lib/event-time-slots'
import { resolveWaveWindowMinutes } from '@/lib/wave-window'
import { tierPriceLabel, groupPriceLabel, effectiveNonMemberFee } from '@/lib/pricing-tiers'
import { resolveRegistrationQuestions, validateAnswers } from '@/lib/registration-questions'
import { rememberEventAttribution, readEventAttribution } from '@/lib/event-attribution'
import { eurosToCents, validateEntryAmount } from '@/lib/charity-entry-amount'
import { judgeEntryPhone } from '@/lib/event-entry-phone'
import EventWaitlistForm from './EventWaitlistForm.jsx'
import DonateCard, { CharityRaisedStrip, DonateJumpLink, OrDivider } from './DonateCard.jsx'
import RaffleBuyCard from './RaffleBuyCard.jsx'
import { useTurnstile } from '@/components/useTurnstile'

// Kind-keyed copy. Adding a new kind = one entry. The 'race' entry
// holds the original strings so the operator-visible UX for races
// is byte-identical to before the multi-kind extension.
// TEAMMATE-COPY.1 — teammate inputs are numbered ordinally ("2nd name",
// "3rd name") rather than "Member N": on a page that verifies UN1T
// membership for pricing, "Member" read as a membership claim, and
// teammates may well be non-members. n is the person's position on the
// team (captain = 1), so this only ever sees 2..8.
const ordinal = (n) => `${n}${n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`

// W1.S1b — the members-only copy names the studio's brand (the payload's
// organization_name, HOST-CONSENT.1), never a literal gym; with no brand it
// reads as plain "member".
const memberOf = (brand) => (brand ? `${brand} member` : 'member')
const accountOf = (brand) => (brand ? `${brand} account` : 'member account')

// The register request got no answer the page can read (connection dropped,
// or a gateway page instead of JSON). Whether the entry was made is unknown,
// so the sentence claims nothing about it. Submitting again is safe: no money
// moves at this step, and the server resumes an unpaid entry's open checkout,
// replaces a stale one, or says the team is already registered.
const SUBMIT_NETWORK_ERROR = 'We could not reach the server. Check your connection and try again.'

const KIND_COPY = {
  race: {
    sidebarTimeOne: (t) => `Wave at ${t}`,
    showWavePicker: true,
    showTeamName: true,
    headingTitle: 'Register your team',
    headingSubtitle: "You're registering as the team captain. Add your teammates below.",
    captainSectionLabel: 'You (team captain)',
    membersSectionLabel: 'Your teammates',
    sizeLabel: 'Team size *',
    sizeButtonSuffix: 'person',
    submitFreeLabel: 'Register team',
    submitPaidLabel: (price) => `Register and pay ${price}`,
    closedFull: 'This race is full.',
    closedNotYet: "Registration hasn't opened yet for this race.",
    closedClosed: 'Registration has closed for this race.',
    membersOnlyExtra: (brand) => ` This race is members-only: every team member must be a verified ${memberOf(brand)}.`,
    membersOnlyBlock: (n, brand) =>
      `This is a members-only race. We couldn't verify membership for ${n} team member(s). Make sure everyone uses the email on their ${accountOf(brand)}.`,
  },
  workshop: {
    sidebarTimeOne: (t) => `Starts at ${t}`,
    showWavePicker: false,
    showTeamName: false,
    headingTitle: 'Book your spot',
    headingSubtitle: "Add anyone joining you below — every spot captures a name and email.",
    captainSectionLabel: 'Your details',
    membersSectionLabel: 'Other attendees',
    sizeLabel: 'How many spots? *',
    sizeButtonSuffix: 'spot',
    submitFreeLabel: 'Book spot',
    submitPaidLabel: (price) => `Book and pay ${price}`,
    closedFull: 'This workshop is full.',
    closedNotYet: "Bookings haven't opened yet for this workshop.",
    closedClosed: 'Bookings have closed for this workshop.',
    membersOnlyExtra: (brand) => ` This workshop is members-only: every attendee must be a verified ${memberOf(brand)}.`,
    membersOnlyBlock: (n, brand) =>
      `This is a members-only workshop. We couldn't verify membership for ${n} attendee(s). Make sure everyone uses the email on their ${accountOf(brand)}.`,
  },
  seminar: {
    sidebarTimeOne: (t) => `Starts at ${t}`,
    showWavePicker: false,
    showTeamName: false,
    headingTitle: 'Book your spot',
    headingSubtitle: "Add anyone joining you below — every spot captures a name and email.",
    captainSectionLabel: 'Your details',
    membersSectionLabel: 'Other attendees',
    sizeLabel: 'How many spots? *',
    sizeButtonSuffix: 'spot',
    submitFreeLabel: 'Book spot',
    submitPaidLabel: (price) => `Book and pay ${price}`,
    closedFull: 'This seminar is full.',
    closedNotYet: "Bookings haven't opened yet for this seminar.",
    closedClosed: 'Bookings have closed for this seminar.',
    membersOnlyExtra: (brand) => ` This seminar is members-only: every attendee must be a verified ${memberOf(brand)}.`,
    membersOnlyBlock: (n, brand) =>
      `This is a members-only seminar. We couldn't verify membership for ${n} attendee(s). Make sure everyone uses the email on their ${accountOf(brand)}.`,
  },
  open_day: {
    sidebarTimeOne: (t) => `Starts at ${t}`,
    showWavePicker: false,
    showTeamName: false,
    headingTitle: 'Reserve your spot',
    headingSubtitle: "Add anyone joining you below — every spot captures a name and email.",
    captainSectionLabel: 'Your details',
    membersSectionLabel: 'Other attendees',
    sizeLabel: 'How many spots? *',
    sizeButtonSuffix: 'spot',
    submitFreeLabel: 'Reserve spot',
    submitPaidLabel: (price) => `Reserve and pay ${price}`,
    closedFull: 'This open day is full.',
    closedNotYet: "Reservations haven't opened yet for this open day.",
    closedClosed: 'Reservations have closed for this open day.',
    membersOnlyExtra: (brand) => ` This open day is members-only: every attendee must be a verified ${memberOf(brand)}.`,
    membersOnlyBlock: (n, brand) =>
      `This is a members-only open day. We couldn't verify membership for ${n} attendee(s). Make sure everyone uses the email on their ${accountOf(brand)}.`,
  },
  masterclass: {
    sidebarTimeOne: (t) => `Starts at ${t}`,
    showWavePicker: false,
    showTeamName: false,
    headingTitle: 'Book your spot',
    headingSubtitle: "Add anyone joining you below — every spot captures a name and email.",
    captainSectionLabel: 'Your details',
    membersSectionLabel: 'Other attendees',
    sizeLabel: 'How many spots? *',
    sizeButtonSuffix: 'spot',
    submitFreeLabel: 'Book spot',
    submitPaidLabel: (price) => `Book and pay ${price}`,
    closedFull: 'This masterclass is full.',
    closedNotYet: "Bookings haven't opened yet for this masterclass.",
    closedClosed: 'Bookings have closed for this masterclass.',
    membersOnlyExtra: (brand) => ` This masterclass is members-only: every attendee must be a verified ${memberOf(brand)}.`,
    membersOnlyBlock: (n, brand) =>
      `This is a members-only masterclass. We couldn't verify membership for ${n} attendee(s). Make sure everyone uses the email on their ${accountOf(brand)}.`,
  },
  // Lead Gen — a pure name/email/phone capture form. No team, no wave,
  // no pricing. The size selector hides itself (allowed_team_sizes is
  // [1]); team-name + wave picker are off; isLeadGen tells the submit
  // handler to skip the wave requirement.
  lead_gen: {
    sidebarTimeOne: () => '',
    showWavePicker: false,
    showTeamName: false,
    isLeadGen: true,
    headingTitle: 'Sign up',
    headingSubtitle: "Pop your details in below and we'll be in touch.",
    captainSectionLabel: 'Your details',
    membersSectionLabel: '',
    sizeLabel: '',
    sizeButtonSuffix: '',
    submitFreeLabel: 'Sign up',
    submitPaidLabel: () => 'Sign up',
    closedFull: 'This form is closed.',
    closedNotYet: "This form isn't open yet.",
    closedClosed: 'This form is closed.',
    membersOnlyExtra: () => '',
    membersOnlyBlock: () => '',
  },
}

const copyFor = (k) => KIND_COPY[k] || KIND_COPY.race

// EVENTFORM.1 — room under the page for the mobile sticky action bar: its own
// height (7rem covers the bar) plus the phone's home-indicator inset, which
// the bar adds to its own padding. Without the inset the bar covered the last
// of the form (the bot check, the submit button) on a phone with one.
const STICKY_BAR_CLEARANCE = 'pb-[calc(7rem+env(safe-area-inset-bottom))]'

// EVENTFEE.1 — the booking fee a hosted event's checkout adds per ticket. The
// same words for every kind; "Entry" and "Booking fee" match the payment step.
const BOOKING_FEE_COPY = {
  inline: (fee) => ` + ${fee} booking fee`,
  row: (fee) => `Plus a ${fee} booking fee per ticket on a paid booking`,
  entryLabel: 'Entry',
  feeLabel: (seats, fee) => (seats > 1 ? `Booking fee (${seats} × ${fee})` : 'Booking fee'),
}

// EVENTFORM.1 — the buyer fields' words. The fields keep their placeholder
// look; `label` is what a screen reader (and the browser's autofill) is told.
// Phone is required or optional by the event's own setting (phone_required).
const FIELD_COPY = {
  teamName: 'Team name',
  name: { label: 'Your name', placeholder: 'Your name *' },
  email: { label: 'Your email', placeholder: 'Your email *' },
  phone: {
    label: (required) => (required ? 'Your phone' : 'Your phone (optional)'),
    placeholder: (required) => (required ? 'Your phone *' : 'Your phone (optional)'),
  },
  // n = the person's place on the roster (the registrant is 1).
  memberName: (kind, n) => (kind === 'race' ? `${ordinal(n)} name` : `Attendee ${n} name`),
  memberEmail: (kind, n) => (kind === 'race' ? `${ordinal(n)} email` : `Attendee ${n} email`),
}

// EVENTFORM.1 — the promo code's Apply button. The server's own sentences
// (a refusal, a spent budget) are shown as sent; these are the page's.
const PROMO_COPY = {
  label: 'Promo code',
  placeholder: 'Have a code? Enter it here',
  apply: 'Apply',
  checking: 'Checking…',
  discountLabel: 'Promo code',
  applied: (off, total) => `Code applied: ${off} off. ${total}`,
  newTotal: (total) => `New total ${total}.`,
  nothingToPay: 'Nothing to pay.',
  refused: "This code can't be used for this booking",
  // A live unpaid booking was resumed: the register route hands back its
  // payment as it was first priced, before it reads any code. A lapsed unpaid
  // booking is cleared and re-priced on the next attempt (ENTRYPOLICY.1), so
  // "book again once it has lapsed" is true.
  resumedTitle: 'You already have an unpaid booking for this event',
  resumedBody: 'It is still at its original price: the promo code was not applied to it. You can pay for it now, or leave it unpaid until it lapses and then book again with the code.',
  resumedContinue: 'Continue to payment',
  unreachable: 'We could not check that code just now. You can still book: the code is checked again when you do.',
}

// CHARITY.8 — a redirect checkout returns to /event/<slug>?donation=<id>
// (and &cancelled=1 when abandoned). useSearchParams needs a Suspense
// boundary for the static shell, so it is read here, under the widget's
// <Suspense>, and handed to the card.
function DonateCardFromUrl(props) {
  const params = useSearchParams()
  return (
    <DonateCard
      {...props}
      resumeDonationId={params?.get('donation') || null}
      resumeCancelled={params?.get('cancelled') === '1'}
    />
  )
}

// RAFFLE.3 — the online raffle card, resumed from ?raffle_order=<id> after a
// redirect checkout (read under the widget's <Suspense>, like the donate card).
function RaffleBuyCardFromUrl(props) {
  const params = useSearchParams()
  return <RaffleBuyCard {...props} resumeOrderId={params?.get('raffle_order') || null} />
}

// QUESTIONS.1 — one registration question: text, a select of options, or a
// yes/no pair. Labelled for the screen reader and the tests; the error sits
// under the field with the same key the server answers with.
function QuestionField({ q, fieldKey, value, onChange, error, inputCls, errCls }) {
  const id = `rq-${fieldKey}`
  const label = `${q.label}${q.required ? ' *' : ''}`
  return (
    <div>
      {q.type === 'yes_no' ? (
        <fieldset>
          <legend className="text-[12px] text-white/70 mb-1">{label}</legend>
          <div className="flex items-center gap-4 text-sm text-white/85">
            <label className="inline-flex items-center gap-1.5">
              <input type="radio" name={id} checked={value === true} onChange={() => onChange(true)} /> Yes
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input type="radio" name={id} checked={value === false} onChange={() => onChange(false)} /> No
            </label>
          </div>
        </fieldset>
      ) : (
        <>
          <label htmlFor={id} className="block text-[12px] text-white/70 mb-1">{label}</label>
          {q.type === 'choice' ? (
            <select id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} className={inputCls(!!error)}>
              <option value="">Choose…</option>
              {(q.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          ) : (
            <input id={id} type="text" maxLength={500} value={value ?? ''} onChange={(e) => onChange(e.target.value)} className={inputCls(!!error)} />
          )}
        </>
      )}
      {error && <p className={errCls}>{error}</p>}
    </div>
  )
}

export default function RaceSignupWidget({ slug, embedded = false }) {
  // EVENTFORM.1 — inline: the check sits in the form above the submit button,
  // never in the corner the mobile sticky bar covers.
  const { headers: turnstileHeaders, attachSlot: attachTurnstileSlot } = useTurnstile({ inline: true })
  // When embedded in a cross-site iframe, post-submit navigation must
  // break OUT of the iframe (otherwise the confirmation / payment page
  // renders trapped inside the embed). go() targets the top window when
  // embedded, else uses the in-app router.
  const go = (url) => {
    // Embedded in a cross-site iframe: break OUT to the top window so
    // the confirmation / payment page isn't trapped inside the host's
    // frame. Use window.open(_top) rather than assigning location (the
    // latter trips the react-hooks immutability lint).
    if (embedded && typeof window !== 'undefined') {
      try { window.open(url, '_top'); return } catch { /* fall through */ }
    }
    router.push(url)
  }
  const router = useRouter()
  const [race, setRace] = useState(null)
  const [loadError, setLoadError] = useState(null)

  // Form state
  const [teamName, setTeamName] = useState('')
  const [teamSize, setTeamSize] = useState(1)
  // QUESTIONS.1 — answers keyed by question id: entry once, people by roster index.
  const [answers, setAnswers] = useState({ entry: {}, people: [] })
  // FINDTEAM.4 — a solo entrant who wants staff to place them in a team.
  // Picking it forces teamSize 1, picking a size clears it. FINDTEAMDEFAULT.1 —
  // it is the selected option on load when the event offers it (set in the
  // load effect below), so the form opens short: no team name, no teammates.
  const [findTeam, setFindTeam] = useState(false)
  const [waveId, setWaveId] = useState('')
  const [members, setMembers] = useState([])
  const [captainName, setCaptainName] = useState('')
  const [captainEmail, setCaptainEmail] = useState('')
  const [captainPhone, setCaptainPhone] = useState('')
  // CONSENT.4 — soft opt-in for marketing comms. Defaulted to true;
  // applies to the captain (the only contact we collect a phone for
  // and the registrant of record). Per CONSENT.2, ClassPass contacts
  // are excluded server-side regardless.
  const [marketingConsent, setMarketingConsent] = useState(true)

  // Member-validation cache. Key = lower email; value =
  //   { state: 'idle'|'checking'|'verified'|'not_member'|'error', first_name?, applicable }
  // 'error' = the check itself failed (blip / rate limit) — retryable,
  // never a rate verdict.
  const [memberChecks, setMemberChecks] = useState({})
  const checkTimers = useRef({})

  const [submitting, setSubmitting] = useState(false)
  // One request at a time: a ref, because two submits (the form's button and
  // the mobile sticky bar's) can land before `submitting` re-renders.
  const submitInFlight = useRef(false)
  const [submitError, setSubmitError] = useState(null)
  // The error slot sits above the form's own button; a submit from the mobile
  // sticky bar can leave it off screen, so it is scrolled into view when set.
  const submitErrorRef = useRef(null)
  useEffect(() => {
    if (submitError) submitErrorRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  }, [submitError])
  const [fieldErrors, setFieldErrors] = useState({})

  // EVENTS-PROMO.1 — optional discount code. Validated + applied
  // server-side at /register, which stays the judge. `promoError` surfaces a
  // 400 invalid_promo_code inline so the customer can fix + retry.
  // EVENTFORM.1 — Apply asks the read-only promo-check route what the code
  // would take off and keeps the answer with the booking it was given for
  // (`key`): a different code, seat count, email or entry amount is a
  // different booking, so the answer stops counting without being cleared.
  const [promoCode, setPromoCode] = useState('')
  const [promoError, setPromoError] = useState(null)
  const [promoApplied, setPromoApplied] = useState(null)
  const [promoChecking, setPromoChecking] = useState(false)
  // The payment of a resumed unpaid booking the buyer has not been sent to
  // yet, because they had a code in the field that is not on it.
  const [resumedPaymentId, setResumedPaymentId] = useState(null)
  // CHARITYENTRY.1 — the per-person amount typed on a choose-your-amount
  // charity day. null = untouched, so the box shows the suggested amount.
  const [entryAmountText, setEntryAmountText] = useState(null)

  // EVENT-WAITLIST.1 — a waitlist offer link opens this page with ?wl=<token>.
  // Kept in state and sent as waitlist_token on register, so the waitlist row
  // is marked claimed once the booking exists. It holds no place: the register
  // route's capacity gate decides, first come first served.
  const [waitlistToken, setWaitlistToken] = useState(null)
  useEffect(() => {
    try {
      const wl = new URLSearchParams(window.location.search).get('wl')
      if (wl) setWaitlistToken(wl)
    } catch { /* no URL to read: no token */ }
  }, [])

  // HOSTSTATS.1 — remember the tab's first touch, then tell the server this
  // page was viewed (once per mount; the server dedupes per session per
  // day). Best-effort: a tab with no usable storage has no session id and
  // sends nothing; a failed beacon is never surfaced.
  useEffect(() => {
    rememberEventAttribution()
    const a = readEventAttribution()
    if (!a?.session_id) return
    try {
      fetch(`/api/public/events/${slug}/view`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: a.session_id, attribution: a }),
        keepalive: true,
      }).catch(() => {})
    } catch { /* telemetry only */ }
  }, [slug])

  // Initial load
  useEffect(() => {
    fetch(`/api/public/events/${slug}`)
      .then(r => r.json())
      .then(j => {
        if (!j.success) {
          setLoadError(j.error || 'Event not found')
          return
        }
        setRace(j.data)
        const sizes = j.data.allowed_team_sizes || [1]
        const initial = [...sizes].sort((a, b) => a - b)[0]
        // FINDTEAMDEFAULT.1 — same test as findTeamEnabled further down.
        // Auto-select only when exactly one time has space; with two
        // open times (races or EVENT-MULTITIME.1 classes) the customer
        // chooses. A single-time event is still auto-selected.
        const initialWave = initialWaveId(j.data.waves)
        // FINDTEAMWAVE.1 — a time closed to solos opens on the team sizes.
        const initialClosed = (j.data.waves || []).some((w) => w.id === initialWave && w.solo_closed)
        if ((j.data.kind || 'race') === 'race' && j.data.find_team?.enabled && !initialClosed) {
          setFindTeam(true)
          setTeamSize(1)
        } else {
          setTeamSize(initial)
        }
        if (initialWave) setWaveId(initialWave)
      })
      .catch(e => setLoadError(e.message || 'Network error'))
  }, [slug])

  // Reshape members array when team_size changes.
  useEffect(() => {
    const memberCount = Math.max(0, teamSize - 1)
    setMembers((prev) => {
      const next = []
      for (let i = 0; i < memberCount; i++) {
        next.push(prev[i] || { name: '', email: '' })
      }
      return next
    })
  }, [teamSize])

  function validateEmail(s) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)
  }

  // Debounced member check for one email. The key in memberChecks is
  // the lowercased email; the underlying API endpoint is rate-limited
  // (60/min) but we still debounce to avoid hammering it on keystroke.
  function scheduleMemberCheck(rawEmail) {
    const email = (rawEmail || '').trim().toLowerCase()
    if (!email || !validateEmail(email)) return
    if (!race?.member_pricing_enabled && !race?.members_only) return
    // 'error' stays retryable (MEMRATE.1): a transient failure — network
    // blip, rate limit — is not a verdict, and caching it as one froze
    // "Non-member rate" on a verified member for the page's lifetime.
    const existing = memberChecks[email]
    if (existing && existing.state !== 'idle' && existing.state !== 'error') return
    if (checkTimers.current[email]) clearTimeout(checkTimers.current[email])
    checkTimers.current[email] = setTimeout(async () => {
      setMemberChecks((prev) => ({ ...prev, [email]: { state: 'checking', applicable: true } }))
      try {
        const r = await fetch(`/api/public/events/${slug}/check-member`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        })
        const j = await r.json()
        if (j?.success && j.data?.applicable) {
          setMemberChecks((prev) => ({
            ...prev,
            [email]: {
              state: j.data.is_member ? 'verified' : 'not_member',
              first_name: j.data.first_name || null,
              races_finished_count: j.data.races_finished_count ?? null,
              repeat_racer: !!j.data.repeat_racer,
              applicable: true,
            },
          }))
        } else if (j?.success && j.data && j.data.applicable === false) {
          // A real server answer: member pricing doesn't apply here.
          setMemberChecks((prev) => ({
            ...prev,
            [email]: { state: 'not_member', applicable: false },
          }))
        } else {
          // Rate-limited or malformed — retryable, not a verdict.
          setMemberChecks((prev) => ({
            ...prev,
            [email]: { state: 'error', applicable: true },
          }))
        }
      } catch {
        setMemberChecks((prev) => ({
          ...prev,
          [email]: { state: 'error', applicable: true },
        }))
      }
    }, 500)
  }

  const liveRoster = [
    { name: captainName, email: captainEmail.toLowerCase().trim() },
    ...members.map((m) => ({ name: m.name, email: (m.email || '').toLowerCase().trim() })),
  ]

  function isVerifiedMember(email) {
    if (!email) return false
    return memberChecks[email]?.state === 'verified'
  }
  // One member, one head, as the server counts it (validateTeamRoster): a
  // member's email earns the member rate, and a members-only place, for the
  // first person on the roster who gives it. A repeat of it is a non-member.
  const memberHead = liveRoster.map((m, i) =>
    isVerifiedMember(m.email) && liveRoster.findIndex((o) => o.email === m.email) === i)

  // Live pricing preview. Mirrors computeTeamPricing on the server.
  // CHARITYENTRY.1 — on a choose-your-amount charity day the typed amount is
  // everyone's per-person price (no member rate, no tiers), as on the server.
  const entryAmount = race?.charity?.entry_amount?.enabled ? race.charity.entry_amount : null
  const entryAmountShown = entryAmountText ?? (entryAmount ? String(entryAmount.suggested_cents / 100) : '')
  const chosenEntryCents = entryAmount ? eurosToCents(entryAmountShown) : null
  const amountPending = !!entryAmount && chosenEntryCents == null
  const memberPricing = !entryAmount && !!race?.member_pricing_enabled
  const memberFeeCents = Number.isFinite(race?.member_fee_cents) ? race.member_fee_cents : null
  // TIERS.1 — the per-person non-member fee for THIS headcount: the group
  // price once the party is big enough, else the current tier, else base.
  const tierPricing = !entryAmount && race?.pricing && (race.pricing.current || race.pricing.group || race.pricing.next) ? race.pricing : null
  const baseNonMemberFee = Number.isFinite(race?.non_member_fee_cents) ? race.non_member_fee_cents : null
  const nonMemberFeeCents = entryAmount
    ? chosenEntryCents
    : tierPricing ? effectiveNonMemberFee(tierPricing, liveRoster.length) : baseNonMemberFee
  const currency = race?.payment_currency || 'EUR'

  let memberCount = 0, nonMemberCount = 0
  for (let i = 0; i < liveRoster.length; i++) {
    if (memberPricing && memberHead[i]) memberCount += 1
    else nonMemberCount += 1
  }
  const memberSubtotal = memberPricing && memberFeeCents != null ? memberFeeCents * memberCount : 0
  const nonMemberSubtotal = nonMemberFeeCents != null ? nonMemberFeeCents * nonMemberCount : 0
  const totalCents = memberSubtotal + nonMemberSubtotal
  // EVENTFEE.1 — a hosted event's checkout adds a flat fee per ticket to a
  // paid order (every seat, a member's free one included) and none to a free
  // one. `payableCents` is what the payment step will charge, before any promo
  // code: a code is only judged on submit, so the page cannot preview it.
  const feePerTicketCents = Number(race?.booking_fee_cents_per_ticket) > 0 ? Number(race.booking_fee_cents_per_ticket) : 0
  const bookingFeeCents = totalCents > 0 ? feePerTicketCents * (memberCount + nonMemberCount) : 0
  const payableCents = totalCents + bookingFeeCents

  // MEMRATE.1 — the preview must not state a rate the server hasn't
  // confirmed. An email's rate is confirmed once its check has answered
  // ('verified' or 'not_member'); while the captain's email is empty,
  // mid-typing, mid-check, or errored, the total shows a placeholder
  // instead of silently assuming non-member. Teammate emails are
  // optional, so only a TYPED teammate email holds the total — a blank
  // one prices as non-member exactly like the server will.
  const rateConfirmed = (email) =>
    ['verified', 'not_member'].includes(memberChecks[email]?.state)
  const ratePending = memberPricing && (
    !(validateEmail(liveRoster[0].email) && rateConfirmed(liveRoster[0].email)) ||
    liveRoster.slice(1).some((m) => m.email && !(validateEmail(m.email) && rateConfirmed(m.email)))
  )
  const anyCheckInFlight = Object.values(memberChecks).some((c) => c?.state === 'checking')

  const fmtMoney = (cents) => {
    if (!Number.isFinite(cents)) return ''
    const major = (cents / 100).toFixed(2)
    if (currency === 'EUR') return `€${major}`
    if (currency === 'GBP') return `£${major}`
    return `${major} ${currency}`
  }

  const kind = race?.kind || 'race'
  const copy = copyFor(kind)
  // CALENDAR.1 — the chosen session's calendar links (one session: always).
  const calendarWaveId = (race?.waves || []).length === 1 ? race.waves[0].id : waveId
  const calendarLinks = (calendarWaveId && race?.calendar?.by_wave?.[calendarWaveId]) || null
  // QUESTIONS.1 — the event's questions (public copy); answers travel with the body.
  const questions = resolveRegistrationQuestions(race)
  const entryQuestions = questions.filter((q) => q.per !== 'person')
  const personQuestions = questions.filter((q) => q.per === 'person')
  const setEntryAnswer = (id, value) => setAnswers((prev) => ({ ...prev, entry: { ...prev.entry, [id]: value } }))
  const setPersonAnswer = (i, id, value) => setAnswers((prev) => {
    const people = [...prev.people]
    people[i] = { ...(people[i] || {}), [id]: value }
    return { ...prev, people }
  })
  const isLeadGen = kind === 'lead_gen'
  // FINDTEAM.4 — offered on races only; the server already omits the block elsewhere.
  const findTeamEnabled = kind === 'race' && !!race?.find_team?.enabled
  // EVENTFORM.1 — the event's own setting; only an explicit false is optional.
  const phoneRequired = race?.phone_required !== false

  // EVENTFORM.1 — the booking a promo answer was given for. The answer counts
  // only while every part of this still reads the same.
  const promoKey = JSON.stringify([
    promoCode.trim().toUpperCase(), findTeam, teamSize, liveRoster.map((m) => m.email), chosenEntryCents,
  ])
  const promo = promoApplied && promoApplied.key === promoKey ? promoApplied : null

  // One guard for the Apply button and for Enter in the field.
  const canApply = !!promoCode.trim() && !promoChecking && !amountPending

  async function applyPromo() {
    const code = promoCode.trim()
    if (!canApply) return
    const key = promoKey
    setPromoError(null)
    setPromoApplied(null)
    setPromoChecking(true)
    let res
    let json
    try {
      res = await fetch(`/api/public/events/${slug}/promo-check`, {
        method: 'POST',
        // Its own bot-check token: one is single use, and the submit asks for
        // the next (useTurnstile resets the widget each time one is taken).
        headers: { 'Content-Type': 'application/json', ...(await turnstileHeaders()) },
        body: JSON.stringify({
          promo_code: code,
          ...(findTeam ? { find_team: true } : { team_size: teamSize }),
          emails: liveRoster.map((m) => (validateEmail(m.email) ? m.email : null)),
          ...(entryAmount && chosenEntryCents ? { entry_amount_cents: chosenEntryCents } : {}),
        }),
      })
      json = await res.json()
    } catch {
      setPromoError(PROMO_COPY.unreachable)
      return
    } finally {
      setPromoChecking(false)
    }
    if (res.ok && json?.success && json.data?.applies) {
      setPromoApplied({ key, ...json.data })
      return
    }
    // A judged "no" carries the server's one sentence; a spent budget its own.
    if (res.ok && json?.success) setPromoError(json.data?.message || PROMO_COPY.refused)
    else if (res.status === 429 && json?.error) setPromoError(json.error)
    else setPromoError(PROMO_COPY.unreachable)
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setSubmitError(null)
    setFieldErrors({})
    setPromoError(null)
    setResumedPaymentId(null)

    const errors = {}
    // Team name required only for races. Non-race kinds synthesise
    // a server-bound team_name from the captain so the team_id FK
    // stays satisfied.
    if (copy.showTeamName && !findTeam && !teamName.trim()) errors.team_name = 'Team name is required'
    if (!copy.isLeadGen && !waveId) errors.wave_id = copy.showWavePicker ? 'Pick a wave' : (race?.waves?.length || 0) > 1 ? 'Pick a time' : 'No time slot available'
    if (!captainName.trim()) errors.captain_name = 'Your name is required'
    if (!validateEmail(captainEmail)) errors.captain_email = 'Valid email required'
    // EVENTFORM.1 — the rule the server holds: required or not by the event's
    // setting, and a number that is given must look like one either way.
    const judgedPhone = judgeEntryPhone(captainPhone, { required: phoneRequired })
    if (!judgedPhone.ok) errors.captain_phone = judgedPhone.error
    members.forEach((m, i) => {
      if (!m.name.trim()) errors[`member_${i}_name`] = 'Name required'
      if (m.email && !validateEmail(m.email)) errors[`member_${i}_email`] = 'Invalid email'
    })
    // QUESTIONS.1 — the same check the server runs, so a missing required
    // answer is caught here with the same field key and wording.
    const answerCheck = validateAnswers(questions, answers, { peopleCount: liveRoster.length })
    if (!answerCheck.ok) for (const issue of answerCheck.issues) errors[issue.path] = issue.message

    if (race?.members_only) {
      const unverified = liveRoster.filter((m, i) => !memberHead[i])
      if (unverified.length > 0) {
        setSubmitError(copy.membersOnlyBlock(unverified.length, race?.organization_name || ''))
        return
      }
    }

    // CHARITYENTRY.1 — the same floor and ceiling the server holds.
    if (entryAmount) {
      const judged = validateEntryAmount(entryAmount, chosenEntryCents, fmtMoney)
      if (!judged.ok) errors.entry_amount = judged.error
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors)
      return
    }

    // Synthesised team_name for non-race kinds. The team_id FK on
    // race_registrations still needs a non-null value; we make it
    // human-readable so operator views ("teams" tab on the operator
    // event detail page) show something meaningful: the captain's
    // name plus a "(+N)" suffix if it's a group buy.
    const outboundTeamName = copy.showTeamName
      ? teamName.trim()
      : (teamSize > 1
          ? `${captainName.trim()} (+${teamSize - 1})`
          : captainName.trim())

    if (submitInFlight.current) return
    submitInFlight.current = true
    setSubmitting(true)
    // A dropped connection, or an answer that is not JSON (a gateway's 502
    // page), must never leave the buttons on "Submitting…": the request is
    // wrapped, the flag is always cleared, and the customer can try again.
    let res
    let json
    try {
      res = await fetch(`/api/public/events/${slug}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await turnstileHeaders()) },
        body: JSON.stringify({
          // FINDTEAM.4 — a solo entry sends find_team and no team_name, team_size
          // or members: the server forces size 1 and names the team itself.
          ...(findTeam
            ? { find_team: true }
            : { team_name: outboundTeamName, team_size: teamSize }),
          ...(waveId ? { wave_id: waveId } : {}),
          captain_name: captainName.trim(),
          captain_email: captainEmail.trim().toLowerCase(),
          ...(captainPhone.trim() ? { captain_phone: captainPhone.trim() } : {}),
          ...(findTeam ? {} : {
            members: members.map((m) => ({
              name: m.name.trim(),
              email: m.email.trim() || null,
            })),
          }),
          source: 'race_signup_widget',
          // HOSTSTATS.1 — where this tab came from (null when nothing was kept).
          attribution: readEventAttribution(),
          marketing_consent: marketingConsent,
          ...(questions.length > 0 ? { answers: { entry: answers.entry, people: liveRoster.map((_, i) => answers.people[i] || {}) } } : {}),
          ...(promoCode.trim() ? { promo_code: promoCode.trim() } : {}),
          ...(entryAmount && chosenEntryCents ? { entry_amount_cents: chosenEntryCents } : {}),
          ...(waitlistToken ? { waitlist_token: waitlistToken } : {}),
        }),
      })
      json = await res.json()
    } catch {
      setSubmitError(SUBMIT_NETWORK_ERROR)
      return
    } finally {
      submitInFlight.current = false
      setSubmitting(false)
    }

    if (!res.ok || !json || json.success === false) {
      json = json || {}
      // A rejected promo code is recoverable — surface it next to the
      // promo field so the customer can fix it + retry, not as a generic
      // registration failure.
      if (res.status === 400 && json.code === 'invalid_promo_code') {
        // The preview no longer stands: the total, the breakdown and both
        // buttons go back to the price without it.
        setPromoApplied(null)
        setPromoError(json.error || 'That code isn’t valid.')
        return
      }
      // QUESTIONS.1 — the server's answer issues land on their fields.
      if (res.status === 400 && (json.code === 'invalid_answers' || json.code === 'invalid_entry_amount' || json.code === 'invalid_phone') && Array.isArray(json.issues)) {
        setFieldErrors(Object.fromEntries(json.issues.map((i) => [i.path, i.message])))
        return
      }
      setSubmitError(json.error || `Registration failed (${res.status})`)
      return
    }

    const payment = json.data?.payment
    // A resumed unpaid booking carries no code. With one in the field, say so
    // instead of landing the buyer on the old price without a word.
    if (payment?.resumed && payment.id && promoCode.trim()) {
      setPromoApplied(null)
      setResumedPaymentId(payment.id)
      return
    }
    if (payment?.free) {
      go(`/event/${slug}/confirmed?registration=${json.data.registration_id}`)
    } else if (payment?.id) {
      go(`/event-pay/${payment.id}`)
    } else {
      go(`/event/${slug}/confirmed?registration=${json.data.registration_id}`)
    }
  }

  if (loadError) {
    return (
      <div className="min-h-[60vh] w-full flex flex-col items-center justify-center text-center px-5 py-20">
        <AlertCircle size={36} className="mb-3 text-red-400" />
        <p className="text-white/70">{loadError}</p>
      </div>
    )
  }
  if (!race) {
    return (
      <div className="min-h-[60vh] w-full flex items-center justify-center py-20">
        <Loader2 size={28} className="animate-spin text-white/40" />
      </div>
    )
  }

  const location = race.locations || null
  // Host events store the real, free-text venue on the race row; their
  // location_id points at a hidden internal anchor ("<host> (host events)",
  // null address). Prefer the venue fields when set so the public surfaces
  // show where the event actually is. UN1T events have no venue_name, so
  // these fall through to the location's own name/address unchanged.
  //
  // EVENT-COPY.1 — the `|| location?.name` fallback is SAFE only because
  // /api/public/events/[slug] already resolved `venue_name` and blanked the
  // name+address of an ops-only anchor row before serving it. This is a client
  // component: it cannot tell an anchor from a gym, so it must not try. If you
  // ever feed this widget from another endpoint, sanitise there the same way.
  const venueName = race.venue_name || location?.name || null
  const venueAddress = race.venue_address || location?.address || null
  const closedReasons = {
    not_yet_open: copy.closedNotYet,
    closed: copy.closedClosed,
    full: copy.closedFull,
  }
  const isClosed = race.registration_state !== 'open'
  const closeMsg = closedReasons[race.registration_state]
  const showMemberNotice = !!(race.member_pricing_enabled || race.members_only)
  const showPricingCard = !!(entryAmount || memberPricing || nonMemberFeeCents != null)
  const wavesArr = Array.isArray(race.waves) ? race.waves : []
  // WAVEWIN.1 — for races the picker only offers the immediately-
  // available window (earlier sold-out waves stay, greyed; later waves
  // release as the window slides). WAVEWIN.2 — its length is the event's
  // own setting, 90 minutes unless the operator chose another.
  // EVENT-MULTITIME.1 —
  // other kinds show every time once there's more than one; [] = no
  // picker. Every operator surface still sees the full schedule.
  // HOSTSERIES.1 — a hosted event (host_name set) lists every session plainly.
  // FINDTEAMWAVE.1 — the chosen start time takes teams only.
  const soloClosedHere = findTeamEnabled && wavesArr.some((w) => w.id === waveId && w.solo_closed)
  const pickWave = (w) => {
    setWaveId(w.id)
    if (findTeam && w.solo_closed) {
      setFindTeam(false)
      setTeamSize([...(race.allowed_team_sizes || [1])].sort((a, b) => a - b)[0])
    }
  }
  const pickerWaves = timePickerWaves(kind, wavesArr, { hosted: !!race.host_name, windowMinutes: resolveWaveWindowMinutes(race) })

  // ── Render-only derived values (no behaviour change) ──────────────
  // Human label for the event kind, used in the hero eyebrow.
  const KIND_LABELS = {
    race: 'Race',
    workshop: 'Workshop',
    seminar: 'Seminar',
    open_day: 'Open day',
    masterclass: 'Masterclass',
    lead_gen: 'Sign up',
  }
  const kindLabel = KIND_LABELS[kind] || 'Event'

  // Status pill — derived ONLY from registration_state + per-wave
  // is_full booleans. Never exposes raw capacity / counts.
  const regState = race.registration_state
  let pillLabel = 'Registration open'
  let pillLive = false
  if (regState === 'full') pillLabel = 'Sold out'
  else if (regState === 'closed') pillLabel = 'Registration closed'
  else if (regState === 'not_yet_open') pillLabel = 'Opens soon'
  else {
    pillLive = true
    pillLabel = wavesArr.some((w) => w.is_full) ? 'Filling fast' : 'Registration open'
  }

  // Hero eyebrow parts — lead_gen stays minimal (no date implication).
  const heroDateStr = (!isLeadGen && race.race_date)
    ? new Date(race.race_date).toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short' })
    : null
  const eyebrowParts = [kindLabel, heroDateStr, venueName].filter(Boolean)

  // Poster background (monochrome gradient copied from the approved
  // mockup's .hero-media .bg) — the graceful fallback when no hero
  // photo is set.
  const heroBg =
    'radial-gradient(120% 90% at 78% 6%, rgba(255,255,255,.16), rgba(255,255,255,0) 46%),' +
    'radial-gradient(90% 80% at 12% 100%, rgba(255,255,255,.10), rgba(255,255,255,0) 40%),' +
    'linear-gradient(180deg,#141414 0%,#0a0a0a 55%,#000 100%)'

  // Optional hero photo. When race.hero_image_url is a non-empty string
  // we show it whole at the top with the title below it (EVENTHERO.1);
  // otherwise we fall back to the generated monochrome poster gradient
  // above, with the title on it.
  const heroImageUrl =
    typeof race.hero_image_url === 'string' && race.hero_image_url.trim()
      ? race.hero_image_url.trim()
      : null
  const hasHeroImage = !!heroImageUrl

  // Optional per-event accent. Only accept a strict #rrggbb value so a
  // bad/injected string can never leak into an inline style. Used to
  // subtly tint the "live" status pill; the default (no accent) leaves
  // the pill exactly as before.
  const accentHex =
    typeof race.accent_hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(race.accent_hex.trim())
      ? race.accent_hex.trim()
      : null
  const livePillStyle =
    pillLive && accentHex
      ? { backgroundColor: `${accentHex}1a`, borderColor: `${accentHex}55`, color: accentHex }
      : undefined
  const liveDotStyle = pillLive && accentHex ? { backgroundColor: accentHex } : undefined

  // Dynamic submit label — identical logic to the pre-reskin button;
  // shared by the desktop submit and the mobile sticky action bar.
  // EVENTFORM.1 — with a code applied the figures are the promo-check route's
  // own (entry less the discount, the fee on a paid order, none when the
  // total reaches zero); without one, the page's as before.
  const shownEntryCents = promo ? promo.entry_cents : totalCents
  const shownFeeCents = promo ? promo.booking_fee_cents : bookingFeeCents
  const shownPayableCents = promo ? promo.payable_cents : payableCents
  const somethingToPay = promo ? promo.payable_cents > 0 : totalCents > 0
  const submitLabel = submitting
    ? 'Submitting…'
    : somethingToPay && !ratePending && !amountPending
      ? copy.submitPaidLabel(fmtMoney(shownPayableCents))
      : copy.submitFreeLabel

  const liveTotalLabel = ratePending || amountPending ? '—' : somethingToPay ? fmtMoney(shownPayableCents) : 'Free'
  // EVENTFEE.1 — the fee named beside the price: inline on the plain
  // "per person" line, its own row under the member, tier and entry-amount lines.
  const feeNoteInline = feePerTicketCents > 0 && !entryAmount && !tierPricing && !memberPricing && nonMemberFeeCents > 0
  const feeNoteRow = feePerTicketCents > 0 && !feeNoteInline
    && !!(entryAmount || tierPricing || (memberPricing && memberFeeCents > 0) || nonMemberFeeCents > 0)

  // Dark input / label / error class recipes (design-system tokens).
  const inputCls = (invalid) =>
    `w-full bg-white/5 border rounded-xl px-3.5 py-3 text-[15px] text-white placeholder-white/35 focus:outline-none focus:bg-white/10 transition-colors ${invalid ? 'border-red-400/70 focus:border-red-400' : 'border-white/15 focus:border-white/45'}`
  const labelCls = 'block text-[11px] font-semibold uppercase tracking-[0.14em] text-white/55 mb-2'
  const errCls = 'text-[11px] text-red-400 mt-1'
  const sectionEyebrow = 'text-[11px] font-semibold uppercase tracking-[0.2em] text-white/45 mb-3'

  // Stable per-slug form id so the fixed mobile action bar (rendered
  // outside the <form>) can submit it via the `form` attribute.
  const formId = `event-signup-form-${slug}`
  // EVENTFORM.1 — a field's id, its error's id, and the two attributes that
  // tie an error to its field for a screen reader.
  const fid = (key) => `${formId}-${key}`
  const errProps = (key) => (fieldErrors[key]
    ? { 'aria-invalid': true, 'aria-describedby': `${fid(key)}-error` }
    : {})
  const fieldError = (key) => (fieldErrors[key]
    ? <p id={`${fid(key)}-error`} className={errCls}>{fieldErrors[key]}</p>
    : null)

  // CHARITY.8 — donations on: the side-by-side page. Never in the embed.
  const charityOn = !embedded && !!race.charity?.enabled
  // CHARITYSIGNUPOFF.1 — donations + raffle only: no sign-up card anywhere
  // (the register route refuses entries too).
  const signupOff = !!race.charity?.enabled && race.charity?.signup_off === true
  // After a paid donation, re-read the event so the strip's total moves; only
  // the charity block is taken, so the signup form's state is left alone.
  const refreshCharity = () => {
    fetch(`/api/public/events/${slug}`, { cache: 'no-store' })
      .then(r => r.json())
      .then(j => { if (j?.success && j.data) setRace(prev => (prev ? { ...prev, charity: j.data.charity } : prev)) })
      .catch(() => { /* the strip just keeps its old total */ })
  }

  // CHARITY.8 — the event story/details/pricing and the signup card, as
  // values: the two-column page and the donations-on page arrange the same
  // elements differently.
  const eventDetails = (
    <div className="min-w-0">
      {race.description && (
        <p className="text-[15px] md:text-base text-white/70 whitespace-pre-line leading-relaxed">
          {race.description}
        </p>
      )}

      {/* date / time / location rows */}
      {(!isLeadGen || wavesArr.length > 0 || venueAddress) && (
        <div className={`${race.description ? 'mt-8' : ''} rounded-2xl border border-white/10 bg-white/[0.03] p-5 space-y-3.5 text-sm text-white/70`}>
          {!isLeadGen && race.race_date && (
            <div className="flex items-center gap-3">
              <Calendar size={16} className="text-white/40 shrink-0" />
              <span className="text-white/85">
                {new Date(race.race_date).toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              </span>
            </div>
          )}
          {/* Multi-wave events don't list every start time here (26
              generated waves made this a wall of numbers) — the wave
              picker in the form is the time surface. A single-wave
              event (workshops etc.) still shows its start time. */}
          {(wavesArr.length === 1 || (!copy.showWavePicker && !isLeadGen && wavesArr.length > 1)) && (
            <div className="flex items-start gap-3">
              <Clock size={16} className="text-white/40 mt-0.5 shrink-0" />
              <span>{copy.sidebarTimeOne(formatTimeChoices(wavesArr))}</span>
            </div>
          )}
          {/* CALENDAR.1 — add the chosen session to a calendar (the one
              session of a single-time event; the picked one otherwise). */}
          {calendarLinks && (
            <div className="flex items-start gap-3">
              <Calendar size={16} className="text-white/40 mt-0.5 shrink-0" />
              <span>
                Add to calendar: <a href={calendarLinks.ics_url} className="underline underline-offset-2 text-white/85 hover:text-white">Apple / Outlook</a>
                {' · '}<a href={calendarLinks.google_url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 text-white/85 hover:text-white">Google</a>
              </span>
            </div>
          )}
          {/* Per-person price at a glance; the Total card below still
              carries the live, membership-confirmed sum.
              EVENT-PRICEBOX.1 — with member pricing on, BOTH rates show,
              and a null member fee reads "free" (it used to fall through
              to "€25.00 per person", so members thought they'd pay). */}
          {/* TIERS.1 — with tiers the row reads "Early bird €25.00 (limited),
              then €35.00"; the group price gets its own row. Member pricing
              keeps its two-rate copy (tiers replace the non-member fee only). */}
          {entryAmount ? (
            <div className="flex items-start gap-3">
              <BadgeEuro size={16} className="text-white/40 mt-0.5 shrink-0" />
              <span>Choose your entry amount: {fmtMoney(entryAmount.suggested_cents)} suggested per person{entryAmount.min_cents < entryAmount.suggested_cents ? `, from ${fmtMoney(entryAmount.min_cents)}` : ''}</span>
            </div>
          ) : tierPricing && !memberPricing ? (
            <>
              <div className="flex items-start gap-3">
                <BadgeEuro size={16} className="text-white/40 mt-0.5 shrink-0" />
                <span>{tierPriceLabel(tierPricing, { zone: race.locations?.timezone })}</span>
              </div>
              {groupPriceLabel(tierPricing) && (
                <div className="flex items-start gap-3">
                  <Info size={16} className="text-white/40 mt-0.5 shrink-0" />
                  <span>{groupPriceLabel(tierPricing)}</span>
                </div>
              )}
            </>
          ) : (memberPricing && memberFeeCents != null) || nonMemberFeeCents != null ? (
            <div className="flex items-start gap-3">
              <BadgeEuro size={16} className="text-white/40 mt-0.5 shrink-0" />
              <span>
                {memberPricing && nonMemberFeeCents != null
                  ? `Members ${memberFeeCents != null ? fmtMoney(memberFeeCents) : 'free'} · Non-members ${fmtMoney(nonMemberFeeCents)}`
                  : `${fmtMoney(nonMemberFeeCents ?? memberFeeCents)} per person${feeNoteInline ? BOOKING_FEE_COPY.inline(fmtMoney(feePerTicketCents)) : ''}`}
              </span>
            </div>
          ) : null}
          {feeNoteRow && (
            <div className="flex items-start gap-3">
              <Info size={16} className="text-white/40 mt-0.5 shrink-0" />
              <span>{BOOKING_FEE_COPY.row(fmtMoney(feePerTicketCents))}</span>
            </div>
          )}
          {/* EVENT-PRICEBOX.1 — the member-rate reminder beside the price
              (the form's notice repeats it). Same copy source as that notice. */}
          {memberPricing && (
            <div className="flex items-start gap-3">
              <Info size={16} className="text-white/40 mt-0.5 shrink-0" />
              <span>{race.organization_name ? `${race.organization_name} members` : 'Members'}: sign up with the email on your {accountOf(race.organization_name)} to get the member rate.</span>
            </div>
          )}
          {venueAddress && (
            <div className="flex items-start gap-3">
              <MapPin size={16} className="text-white/40 mt-0.5 shrink-0" />
              <span>{venueAddress}</span>
            </div>
          )}
        </div>
      )}

      {/* Pricing summary — same logic as before, kind-agnostic. */}
      {showPricingCard && (
        <div className="mt-5 rounded-2xl border border-white/10 bg-white/[0.03] p-5">
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/45 mb-2">Total</div>
          <div className="text-3xl font-bold text-white">
            {liveTotalLabel}
          </div>
          {ratePending && (
            <div className="text-[12px] text-white/55 mt-3">
              {anyCheckInFlight
                ? 'Checking member rate…'
                : 'Add your email to confirm your rate.'}
            </div>
          )}
          {!ratePending && memberPricing && (memberCount > 0 || nonMemberCount > 0) && (
            <div className="text-[12px] text-white/55 mt-3 space-y-1">
              {memberCount > 0 && (
                <div>{memberCount} × member {memberFeeCents != null ? fmtMoney(memberFeeCents) : 'free'}</div>
              )}
              {nonMemberCount > 0 && (
                <div>{nonMemberCount} × non-member {nonMemberFeeCents != null ? fmtMoney(nonMemberFeeCents) : 'free'}</div>
              )}
            </div>
          )}
          {/* EVENTFEE.1 — what the total is made of, as the payment step itemises it. */}
          {/* EVENTFORM.1 — an applied code is its own line between the two. */}
          {!ratePending && !amountPending && (shownFeeCents > 0 || promo) && (
            <div className="text-[12px] text-white/55 mt-3 space-y-1">
              <div className="flex items-baseline justify-between gap-3">
                <span>{BOOKING_FEE_COPY.entryLabel}</span>
                <span className="tabular-nums">{fmtMoney(shownEntryCents)}</span>
              </div>
              {promo && (
                <div className="flex items-baseline justify-between gap-3">
                  <span>{PROMO_COPY.discountLabel}</span>
                  <span className="tabular-nums">−{fmtMoney(promo.discount_cents)}</span>
                </div>
              )}
              {shownFeeCents > 0 && (
                <div className="flex items-baseline justify-between gap-3">
                  <span>{BOOKING_FEE_COPY.feeLabel(memberCount + nonMemberCount, fmtMoney(feePerTicketCents))}</span>
                  <span className="tabular-nums">{fmtMoney(shownFeeCents)}</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )

  // RIGHT — registration form
  const signupCard = (
    <div className="lp-card-glow rounded-2xl p-6 md:sticky md:top-6">
      <h2 className="text-lg font-semibold text-white">{copy.headingTitle}</h2>
      <p className="text-[13px] text-white/55 mt-1 mb-5">
        {copy.headingSubtitle}
      </p>

      {showMemberNotice && (
        <div className="mb-4 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-start gap-2">
          <Info size={14} className="mt-0.5 shrink-0 text-amber-300" />
          <span>
            <strong className="text-amber-200">{race.organization_name ? `${race.organization_name} members:` : 'Members:'}</strong> use the email on your {accountOf(race.organization_name)} so member pricing applies. We&apos;ll match each entrant&apos;s email against active member records.
            {race.members_only && copy.membersOnlyExtra(race.organization_name || '')}
          </span>
        </div>
      )}

      {isClosed && (
        <div className="mb-4 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-sm flex items-start gap-2">
          <AlertCircle size={14} className="mt-0.5 shrink-0" /> {closeMsg}
        </div>
      )}

      {/* EVENT-WAITLIST.1 — sold out (and only then): join the waitlist.
          Never shows how many are waiting, nor any capacity. */}
      {regState === 'full' && (
        <EventWaitlistForm
          slug={slug}
          allowedTeamSizes={race.allowed_team_sizes}
          sizeLabel={String(copy.sizeLabel || 'Group size').replace(/\s*\*$/, '')}
          hostName={race.host_name || null}
          organizationName={race.organization_name || null}
        />
      )}

      {/* EVENT-WAITLIST.1 — arrived from a waitlist offer and it is open. */}
      {waitlistToken && !isClosed && (
        <div className="mb-4 p-3 rounded-xl bg-white/5 border border-white/20 text-white/85 text-sm flex items-start gap-2" role="status">
          <Check size={14} className="mt-0.5 shrink-0" /> A spot opened up. Book now; first come, first served.
        </div>
      )}

      <form id={formId} onSubmit={handleSubmit} className="space-y-4">
        <fieldset disabled={isClosed} className="space-y-4">
          {/* Wave / time picker. Races always; other kinds only when
              the event has 2+ times (EVENT-MULTITIME.1) — a single
              time is auto-selected and shown in the details block. */}
          {pickerWaves.length > 0 && (
            <div role="group" aria-labelledby={fid('wave-label')} aria-describedby={fieldErrors.wave_id ? `${fid('wave_id')}-error` : undefined}>
              <span id={fid('wave-label')} className={labelCls}>{copy.showWavePicker ? 'Pick your wave *' : 'Choose your time *'}</span>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-3 gap-2">
                {pickerWaves.map((w) => {
                  const full = !!w.is_full
                  const selected = waveId === w.id
                  const time = (w.start_time || '').slice(0, 5)
                  return (
                    <button
                      key={w.id}
                      type="button"
                      disabled={full}
                      onClick={() => pickWave(w)}
                      aria-pressed={selected}
                      title={w.label ? `${time} — ${w.label}${full ? ' (sold out)' : ''}` : full ? `${time} (sold out)` : time}
                      className={`px-2 py-2.5 rounded-xl border text-center transition-colors ${
                        selected
                          ? 'border-white bg-white/10 text-white'
                          : full
                            ? 'border-white/10 bg-white/[0.03] text-white/40 line-through cursor-not-allowed'
                            : 'border-white/15 bg-white/5 text-white hover:border-white/40'
                      }`}
                    >
                      <div className="text-sm font-semibold leading-tight tabular-nums">{time}</div>
                      {w.label && (
                        <div className={`text-[10px] truncate leading-tight mt-0.5 ${selected ? 'text-white/70' : 'text-white/50'}`}>
                          {w.label}
                        </div>
                      )}
                      {full && !w.label && (
                        <div className="text-[10px] leading-tight mt-0.5">Sold out</div>
                      )}
                    </button>
                  )
                })}
              </div>
              {pickerWaves.length < wavesArr.length && (
                <p className="text-[11px] text-white/45 mt-1.5">
                  More start times are released as these waves fill.
                </p>
              )}
              {fieldError('wave_id')}
            </div>
          )}

          {/* Team name — race-only. Non-race kinds synthesise a
              team_name from the captain + group size on submit. */}
          {copy.showTeamName && !findTeam && (
            <div>
              <label htmlFor={fid('team_name')} className={labelCls}>{FIELD_COPY.teamName} *</label>
              <input
                id={fid('team_name')}
                name="team-name"
                type="text"
                required
                autoComplete="off"
                autoCapitalize="words"
                enterKeyHint="next"
                value={teamName}
                onChange={e => setTeamName(e.target.value)}
                placeholder="The Iron Dogs"
                className={inputCls(!!fieldErrors.team_name)}
                {...errProps('team_name')}
              />
              {fieldError('team_name')}
            </div>
          )}

          {((race.allowed_team_sizes || []).length > 1 || findTeamEnabled) && (
            <div role="group" aria-labelledby={fid('size-label')}>
              <span id={fid('size-label')} className={labelCls}>{copy.sizeLabel}</span>
              <div className="flex flex-wrap gap-2">
                {findTeamEnabled && (
                  <button
                    type="button"
                    disabled={soloClosedHere}
                    onClick={() => { setFindTeam(true); setTeamSize(1) }}
                    className={`text-sm px-4 py-2.5 rounded-xl border font-semibold transition-colors ${
                      findTeam
                        ? 'border-white bg-white text-black'
                        : soloClosedHere
                          ? 'border-white/10 bg-white/[0.03] text-white/40 line-through cursor-not-allowed'
                          : 'border-white/15 bg-white/5 text-white/70 hover:border-white/40'
                    }`}
                  >
                    {race.find_team.label}
                  </button>
                )}
                {[...(race.allowed_team_sizes || [])].sort((a, b) => a - b).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => { setTeamSize(s); setFindTeam(false) }}
                    className={`text-sm px-4 py-2.5 rounded-xl border font-semibold transition-colors ${
                      !findTeam && teamSize === s
                        ? 'border-white bg-white text-black'
                        : 'border-white/15 bg-white/5 text-white/70 hover:border-white/40'
                    }`}
                  >
                    {s}-{s === 1 || !copy.sizeButtonSuffix
                      ? copy.sizeButtonSuffix
                      : copy.sizeButtonSuffix === 'person' ? 'people' : `${copy.sizeButtonSuffix}s`}
                  </button>
                ))}
              </div>
              {findTeam && race.find_team.blurb && (
                <p className="text-[11px] text-white/60 mt-1.5">{race.find_team.blurb}</p>
              )}
              {soloClosedHere && race.find_team.closed_note && (
                <p className="text-[11px] text-white/60 mt-1.5">{race.find_team.closed_note}</p>
              )}
            </div>
          )}

          <div className="pt-4 border-t border-white/10">
            <div className={sectionEyebrow}>{copy.captainSectionLabel}</div>
            <div className="space-y-2.5">
              {/* EVENTFORM.1 — the buyer's own details: labelled for a screen
                  reader (the placeholder stays the visible prompt) and named
                  for the browser's autofill and the phone's keyboard. */}
              <label htmlFor={fid('captain_name')} className="sr-only">{FIELD_COPY.name.label}</label>
              <input
                id={fid('captain_name')}
                name="name"
                type="text"
                required
                autoComplete="name"
                autoCapitalize="words"
                enterKeyHint="next"
                placeholder={FIELD_COPY.name.placeholder}
                value={captainName}
                onChange={e => setCaptainName(e.target.value)}
                className={inputCls(!!fieldErrors.captain_name)}
                {...errProps('captain_name')}
              />
              {fieldError('captain_name')}
              <div>
                <label htmlFor={fid('captain_email')} className="sr-only">{FIELD_COPY.email.label}</label>
                <input
                  id={fid('captain_email')}
                  name="email"
                  type="email"
                  inputMode="email"
                  required
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="next"
                  placeholder={FIELD_COPY.email.placeholder}
                  value={captainEmail}
                  onChange={e => {
                    setCaptainEmail(e.target.value)
                    scheduleMemberCheck(e.target.value)
                  }}
                  onBlur={() => scheduleMemberCheck(captainEmail)}
                  className={inputCls(!!fieldErrors.captain_email)}
                  {...errProps('captain_email')}
                />
                <MemberStatusBadge
                  email={captainEmail}
                  checks={memberChecks}
                  memberFeeCents={memberFeeCents}
                  nonMemberFeeCents={nonMemberFeeCents}
                  memberPricing={memberPricing}
                  fmt={fmtMoney}
                  onRetry={() => scheduleMemberCheck(captainEmail)}
                  brand={race.organization_name || ''}
                />
                {fieldError('captain_email')}
              </div>
              <div>
                {/* EVENTFORM.1 — required or optional by the event's setting. */}
                <label htmlFor={fid('captain_phone')} className="sr-only">{FIELD_COPY.phone.label(phoneRequired)}</label>
                <input
                  id={fid('captain_phone')}
                  name="tel"
                  type="tel"
                  inputMode="tel"
                  required={phoneRequired}
                  autoComplete="tel"
                  enterKeyHint="next"
                  placeholder={FIELD_COPY.phone.placeholder(phoneRequired)}
                  value={captainPhone}
                  onChange={e => setCaptainPhone(e.target.value)}
                  className={inputCls(!!fieldErrors.captain_phone)}
                  {...errProps('captain_phone')}
                />
                {fieldError('captain_phone')}
                {/* QUESTIONS.1 — the captain's person questions, then the entry questions. */}
                {personQuestions.map((q) => (
                  <QuestionField key={q.id} q={q} fieldKey={`member_0_${q.id}`} value={answers.people[0]?.[q.id]} onChange={(v) => setPersonAnswer(0, q.id, v)} error={fieldErrors[`member_0_${q.id}`]} inputCls={inputCls} errCls={errCls} />
                ))}
                {entryQuestions.map((q) => (
                  <QuestionField key={q.id} q={q} fieldKey={`q_${q.id}`} value={answers.entry[q.id]} onChange={(v) => setEntryAnswer(q.id, v)} error={fieldErrors[`q_${q.id}`]} inputCls={inputCls} errCls={errCls} />
                ))}
              </div>
            </div>
          </div>

          {members.length > 0 && (
            <div className="pt-4 border-t border-white/10">
              <div className={sectionEyebrow}>{copy.membersSectionLabel}</div>
              <div className="space-y-4">
                {members.map((m, i) => (
                  <div key={i} className="space-y-1.5">
                    <div className="grid grid-cols-2 gap-2">
                      {/* EVENTFORM.1 — someone else's details: autofill is off,
                          or the browser writes the buyer's own name and email
                          into every row. */}
                      <div>
                        <label htmlFor={fid(`member_${i}_name`)} className="sr-only">{FIELD_COPY.memberName(kind, i + 2)}</label>
                        <input
                          id={fid(`member_${i}_name`)}
                          name={`person-${i + 2}-label`}
                          type="text"
                          required
                          autoComplete="off"
                          autoCapitalize="words"
                          enterKeyHint="next"
                          placeholder={`${FIELD_COPY.memberName(kind, i + 2)} *`}
                          value={m.name}
                          onChange={e => setMembers(prev => prev.map((x, j) => j === i ? { ...x, name: e.target.value } : x))}
                          className={inputCls(!!fieldErrors[`member_${i}_name`])}
                          {...errProps(`member_${i}_name`)}
                        />
                        {fieldError(`member_${i}_name`)}
                      </div>
                      <div>
                        <label htmlFor={fid(`member_${i}_email`)} className="sr-only">{FIELD_COPY.memberEmail(kind, i + 2)}</label>
                        <input
                          id={fid(`member_${i}_email`)}
                          name={`person-${i + 2}-contact`}
                          type="email"
                          inputMode="email"
                          autoComplete="off"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          enterKeyHint="next"
                          placeholder={FIELD_COPY.memberEmail(kind, i + 2)}
                          value={m.email}
                          onChange={e => {
                            const next = e.target.value
                            setMembers(prev => prev.map((x, j) => j === i ? { ...x, email: next } : x))
                            scheduleMemberCheck(next)
                          }}
                          onBlur={() => scheduleMemberCheck(m.email)}
                          className={inputCls(!!fieldErrors[`member_${i}_email`])}
                          {...errProps(`member_${i}_email`)}
                        />
                        {fieldError(`member_${i}_email`)}
                      </div>
                    </div>
                    <MemberStatusBadge
                      email={m.email}
                      repeat={!memberHead[i + 1]}
                      checks={memberChecks}
                      memberFeeCents={memberFeeCents}
                      nonMemberFeeCents={nonMemberFeeCents}
                      memberPricing={memberPricing}
                      fmt={fmtMoney}
                      onRetry={() => scheduleMemberCheck(m.email)}
                      brand={race.organization_name || ''}
                    />
                    {/* QUESTIONS.1 — this person's questions (roster index i + 1: the captain is 0). */}
                    {personQuestions.map((q) => (
                      <QuestionField key={q.id} q={q} fieldKey={`member_${i + 1}_${q.id}`} value={answers.people[i + 1]?.[q.id]} onChange={(v) => setPersonAnswer(i + 1, q.id, v)} error={fieldErrors[`member_${i + 1}_${q.id}`]} inputCls={inputCls} errCls={errCls} />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* CHARITYENTRY.1 — the entrant's own per-person amount. */}
          {entryAmount && (
            <div className="pt-4 border-t border-white/10">
              <label htmlFor="entry-amount" className={labelCls}>Your entry amount, per person</label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[15px] text-white/55 pointer-events-none">{currency === 'GBP' ? '£' : '€'}</span>
                <input
                  id="entry-amount"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={entryAmountShown}
                  onChange={e => {
                    setEntryAmountText(e.target.value)
                    if (fieldErrors.entry_amount) setFieldErrors(prev => ({ ...prev, entry_amount: undefined }))
                  }}
                  aria-invalid={!!fieldErrors.entry_amount}
                  aria-describedby={fieldErrors.entry_amount ? `${fid('entry_amount')}-error` : undefined}
                  className={`${inputCls(!!fieldErrors.entry_amount)} pl-8`}
                />
              </div>
              <p className="text-[11px] text-white/45 mt-1">
                Pay what you like, from {fmtMoney(entryAmount.min_cents)}.
              </p>
              {fieldError('entry_amount')}
            </div>
          )}

          {/* EVENTS-PROMO.1 — optional discount code. Only shown on
              paid events (nothing to discount otherwise).
              EVENTFORM.1 — Apply previews the discount (the read-only
              promo-check route); the code is still sent on submit and
              the register route judges it, so a code it then refuses
              comes back as a 400 and is surfaced inline here. Enter in
              the field applies the code instead of submitting the form. */}
          {showPricingCard && (
            <div className="pt-4 border-t border-white/10">
              <label htmlFor={fid('promo_code')} className={labelCls}>{PROMO_COPY.label}</label>
              <div className="flex items-stretch gap-2">
                <input
                  id={fid('promo_code')}
                  name="promo-code"
                  type="text"
                  value={promoCode}
                  onChange={e => { setPromoCode(e.target.value); if (promoError) setPromoError(null) }}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (canApply) applyPromo() } }}
                  placeholder={PROMO_COPY.placeholder}
                  autoCapitalize="characters"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="done"
                  aria-invalid={promoError ? true : undefined}
                  aria-describedby={promoError ? `${fid('promo_code')}-error` : promo ? `${fid('promo_code')}-applied` : undefined}
                  className={`${inputCls(!!promoError)} min-w-0 flex-1`}
                />
                <button
                  type="button"
                  onClick={applyPromo}
                  disabled={!canApply}
                  className="shrink-0 rounded-xl border border-white/15 bg-white/5 px-4 text-sm font-semibold text-white hover:border-white/40 transition-colors disabled:opacity-50 disabled:pointer-events-none"
                >
                  {promoChecking ? PROMO_COPY.checking : PROMO_COPY.apply}
                </button>
              </div>
              {promoError && <p id={`${fid('promo_code')}-error`} role="alert" className={errCls}>{promoError}</p>}
              {promo && !promoError && (
                <p id={`${fid('promo_code')}-applied`} role="status" className="text-[12px] text-emerald-300 mt-1.5 inline-flex items-center gap-1.5">
                  <Check size={12} className="shrink-0" />
                  {PROMO_COPY.applied(fmtMoney(promo.discount_cents), promo.payable_cents > 0 ? PROMO_COPY.newTotal(fmtMoney(promo.payable_cents)) : PROMO_COPY.nothingToPay)}
                </p>
              )}
            </div>
          )}

          {/* CONSENT.4 — soft opt-in for marketing comms.
              Defaulted on; the registration is the legitimate-
              interest service relationship that qualifies under
              PECR / GDPR soft opt-in. Operator-side helper
              excludes ClassPass contacts regardless.
              HOST-CONSENT.1 — hosted events name both lists. */}
          <div>
          <label className="flex items-start gap-2.5 text-[12px] text-white/55 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={marketingConsent}
              onChange={(e) => setMarketingConsent(e.target.checked)}
              className="mt-0.5 shrink-0 accent-white"
            />
            <span>
              {race.host_name ? (
                <>
                  Yes, send me emails from {race.host_name} about their events, and promotional updates from {race.organization_name || 'the studio'} via email, SMS or WhatsApp. You can leave either list at any time. Event-related notifications are sent regardless.
                </>
              ) : (
                <>
                  {race.organization_name
                    ? `Yes, send me ${race.organization_name} promotional updates and offers via email, SMS or WhatsApp.`
                    : 'Yes, send me promotional updates and offers via email, SMS or WhatsApp.'}
                  {' '}You can unsubscribe at any time. Event-related notifications are sent regardless.
                </>
              )}
            </span>
          </label>

          {/* EVENTFORM.1 — the bot check's place: in the flow, above the
              submit button, so the mobile sticky bar never covers it. It
              shares the consent line's item of the stack, so while it is
              empty it adds no gap; the box brings its own top margin when
              Cloudflare asks for a tick (useTurnstile). */}
          <div ref={attachTurnstileSlot} data-turnstile-slot="" />
          </div>

          {resumedPaymentId && (
            <div data-testid="resumed-notice" role="alert" className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-100 text-sm">
              <p className="font-semibold">{PROMO_COPY.resumedTitle}</p>
              <p className="mt-1 text-amber-100/85">{PROMO_COPY.resumedBody}</p>
              <button
                type="button"
                onClick={() => go(`/event-pay/${resumedPaymentId}`)}
                className="mt-3 rounded-xl border border-amber-300/40 bg-amber-300/10 px-4 py-2 text-sm font-semibold text-amber-50 hover:border-amber-300/70 transition-colors"
              >
                {PROMO_COPY.resumedContinue}
              </button>
            </div>
          )}

          {submitError && (
            <div ref={submitErrorRef} role="alert" className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-sm flex items-start gap-2">
              <AlertCircle size={14} className="mt-0.5 shrink-0" /> {submitError}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || isClosed}
            className="lp-btn w-full mt-1 disabled:opacity-50 disabled:pointer-events-none"
          >
            {submitting && <Loader2 size={16} className="animate-spin" />}
            <span>{submitLabel}</span>
            {!submitting && <span className="lp-btn-arrow">→</span>}
          </button>
        </fieldset>
      </form>
    </div>
  )

  // The hero's pill, date line and title: below the photo when there is
  // one, on the poster artwork when there is not (EVENTHERO.1).
  const heroText = (
    <>
      <div>
        <span
          style={livePillStyle}
          className={`inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] px-3 py-1.5 rounded-full border ${pillLive ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-white/10 border-white/15 text-white/80'}`}
        >
          {pillLive && (
            <span style={liveDotStyle} className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_0_4px_rgba(34,197,94,0.18)]" />
          )}
          {pillLabel}
        </span>
      </div>
      {eyebrowParts.length > 0 && (
        <p className="mt-5 text-[11px] uppercase tracking-[0.2em] text-white/45">
          {eyebrowParts.join(' · ')}
        </p>
      )}
      <h1 className="mt-3 font-bold tracking-tight text-5xl md:text-7xl leading-[1.02] text-white">
        {race.name}
      </h1>
    </>
  )

  return (
    <div className="relative w-full">
      {/* ── HERO — full page only; the paste-anywhere iframe embed uses a
             compact header ──────────────────────────────────────────
             EVENTHERO.1 — with a hero photo the banner is the photo alone
             (cover, slow ken-burns zoom, as before) and the pill, date line
             and title sit BELOW it: operators upload posters with their own
             logos and words, and the text, the outlined name watermark and
             the dark scrim laid over them hid the artwork on desktop and
             covered it on phones. Only a short fade into the page is left on
             the photo. With no photo the monochrome poster look stays, text
             on the artwork. */}
      {!embedded && hasHeroImage && (
      <section className="relative">
        <div className="relative min-h-[36svh] md:min-h-[58svh] overflow-hidden">
          <div
            className="absolute inset-[-4%] lp-kenburns"
            style={{
              backgroundImage: `url(${JSON.stringify(heroImageUrl)})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
            }}
          />
          {/* soft fade from the photo into the page */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-16 md:h-24 bg-gradient-to-t from-black to-transparent" />
        </div>
        <div className="max-w-6xl mx-auto w-full px-5 pt-6 md:pt-8 lp-hero-stagger">
          {heroText}
        </div>
      </section>
      )}
      {!embedded && !hasHeroImage && (
      <section className="relative min-h-[44svh] md:min-h-[58svh] flex items-end overflow-hidden lp-grain">
        {/* monochrome poster gradient + grid-lines, slow ken-burns zoom */}
        <div className="absolute inset-0 overflow-hidden">
          <div className="absolute inset-[-4%] lp-kenburns" style={{ background: heroBg }} />
          <div
            className="absolute inset-0 opacity-50"
            style={{
              backgroundImage: 'linear-gradient(90deg,rgba(255,255,255,.04) 1px,transparent 1px)',
              backgroundSize: '56px 100%',
              maskImage: 'linear-gradient(180deg,transparent,#000 40%,transparent)',
              WebkitMaskImage: 'linear-gradient(180deg,transparent,#000 40%,transparent)',
            }}
          />
        </div>
        {/* huge outlined watermark of the event name */}
        <div
          aria-hidden="true"
          className="lp-outline absolute z-[1] select-none uppercase"
          style={{ fontSize: '26vw', lineHeight: 0.8, fontWeight: 800, letterSpacing: '-0.03em', whiteSpace: 'nowrap', left: '-2vw', bottom: '-2vw' }}
        >
          {race.name}
        </div>
        {/* legibility scrim */}
        <div className="absolute inset-0 z-[2] bg-gradient-to-t from-black via-black/60 to-black/20" />

        {/* hero content */}
        <div className="relative z-10 max-w-6xl mx-auto w-full px-5 pb-12 lp-hero-stagger">
          {heroText}
        </div>
      </section>
      )}

      {/* ── BODY ─────────────────────────────────────────────────── */}
      {/* CHARITY.8 — donations on (full page only): the raised-so-far
          strip, the donate and signup cards side by side with an OR between
          them, then the event story full width below. Otherwise the
          two-column page (or the embed) exactly as before. */}
      {charityOn ? (
        <div className={`max-w-6xl mx-auto px-5 ${STICKY_BAR_CLEARANCE} pt-10`}>
          <CharityRaisedStrip charity={race.charity} currency={race.payment_currency || 'EUR'} brand={race.organization_name || ''} />
          {/* CHARITY.13 — items-start so the donate card hugs its content instead of
              stretching to the taller signup card; the OR rule still spans the row. */}
          {signupOff ? (
            // CHARITYSIGNUPOFF.1 — donate and raffle side by side. On a phone they
            // stack raffle first (flex-col-reverse); the DOM order, and so the
            // desktop row (donate left, raffle right), is unchanged.
            <div className="flex flex-col-reverse gap-6 md:grid md:gap-5 md:items-start md:grid-cols-2">
              <Suspense fallback={null}>
                <DonateCardFromUrl
                  slug={slug}
                  charity={race.charity}
                  currency={race.payment_currency || 'EUR'}
                  brand={race.organization_name || ''}
                  onRaised={refreshCharity}
                />
              </Suspense>
              {race.raffle ? (
                <Suspense fallback={null}>
                  <RaffleBuyCardFromUrl slug={slug} raffle={race.raffle} />
                </Suspense>
              ) : null}
            </div>
          ) : (
          <>
          <DonateJumpLink charity={race.charity} brand={race.organization_name || ''} />
          {/* EVENTMOBILE.1 — on a phone the cards stack, and the signup (what
              most visitors came for) goes first: flex-col-reverse shows signup,
              OR, donate. The DOM order (and so the desktop row) is unchanged. */}
          <div className="flex flex-col-reverse gap-6 md:grid md:gap-5 md:grid-cols-[1fr_auto_1fr] md:items-start">
            <Suspense fallback={null}>
              <DonateCardFromUrl
                slug={slug}
                charity={race.charity}
                currency={race.payment_currency || 'EUR'}
                brand={race.organization_name || ''}
                onRaised={refreshCharity}
              />
            </Suspense>
            <OrDivider />
            {signupCard}
          </div>
          {/* RAFFLE.3 — online raffle tickets, only when the raffle sells online. */}
          {race.raffle ? (
            <div className="mt-6 md:max-w-xl">
              <Suspense fallback={null}>
                <RaffleBuyCardFromUrl slug={slug} raffle={race.raffle} />
              </Suspense>
            </div>
          ) : null}
          </>
          )}
          {/* CHARITY.13 — the operator's video beside the summary when set. */}
          {race.charity?.video?.provider ? (
            <div className="mt-12 grid gap-8 md:grid-cols-2 md:items-start">
              {eventDetails}
              <div className={`overflow-hidden rounded-2xl border border-white/10 bg-black ${
                race.charity.video.provider === 'file'
                  // CHARITY.15 — an uploaded file keeps its own shape (a phone-shot
                  // portrait clip or a landscape one) instead of being cropped to
                  // fill a 16:9 box; capped at 70% of the viewport height and
                  // centred, so a portrait clip sits beside the summary.
                  ? 'flex justify-center'
                  : race.charity.video.provider === 'instagram' ? 'min-h-[600px]' : 'aspect-video'
              }`}>
                {race.charity.video.provider === 'file' ? (
                  // CHARITY.14 — an uploaded file plays in a plain player, tap to
                  // play, with the hero image as its poster.
                  <video
                    src={race.charity.video.src}
                    poster={race.charity.video.poster || undefined}
                    controls
                    playsInline
                    preload="metadata"
                    className="block w-auto max-w-full h-auto max-h-[70vh] object-contain"
                  />
                ) : (
                  <iframe
                    src={race.charity.video.embedUrl}
                    title={`${race.name} video`}
                    className="w-full h-full"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                    loading="lazy"
                  />
                )}
              </div>
            </div>
          ) : (
            <div className="mt-12 max-w-3xl">{eventDetails}</div>
          )}
        </div>
      ) : (
      <div className={embedded
        ? 'max-w-xl mx-auto px-4 py-6'
        : `max-w-6xl mx-auto px-5 ${STICKY_BAR_CLEARANCE} pt-10 grid gap-10 md:grid-cols-[1fr_420px] md:items-start`}>
        {/* Compact event header — embed only (the hero is hidden there) */}
        {embedded && (
          <div className="mb-5">
            <span
              style={livePillStyle}
              className={`inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] px-3 py-1.5 rounded-full border ${pillLive ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-white/10 border-white/15 text-white/80'}`}
            >
              {pillLive && <span style={liveDotStyle} className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />}
              {pillLabel}
            </span>
            <h1 className="mt-3 font-bold tracking-tight text-2xl leading-tight text-white">{race.name}</h1>
            {eyebrowParts.length > 0 && (
              <p className="mt-1.5 text-[11px] uppercase tracking-[0.2em] text-white/45">{eyebrowParts.join(' · ')}</p>
            )}
          </div>
        )}
        {/* LEFT — event story + details + pricing (full page only) */}
        {!embedded && eventDetails}

        {signupOff ? (
          <div className="rounded-2xl border border-white/10 bg-white/5 p-6 text-[15px] text-white/80">
            Sign-up is not open for this event.{' '}
            <a href={`/event/${slug}`} target="_top" className="underline text-white">Donate or buy raffle tickets on the event page</a>.
          </div>
        ) : signupCard}
      </div>
      )}

      {/* ── MOBILE STICKY ACTION BAR (full page only) ─────────────── */}
      {!isClosed && !embedded && !signupOff && (
        <div className="md:hidden fixed inset-x-0 bottom-0 z-40 flex items-center justify-between gap-3 px-4 py-3 bg-black/85 backdrop-blur border-t border-white/10" style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }}>
          <div className="shrink-0">
            <div className="text-lg font-bold text-white tabular-nums leading-none">{liveTotalLabel}</div>
          </div>
          <button
            type="submit"
            form={formId}
            disabled={submitting}
            // EVENTMOBILE.1 — min-w-0 lets the label truncate instead of pushing
            // the button off the right edge; the tighter padding and type (inline,
            // since .lp-btn's own rules outrank a utility) keep the whole label
            // on a 375px phone.
            className="lp-btn flex-1 min-w-0 disabled:opacity-50 disabled:pointer-events-none"
            style={{ paddingLeft: '0.75rem', paddingRight: '0.75rem', fontSize: '0.875rem', gap: '0.4rem' }}
          >
            {submitting && <Loader2 size={16} className="animate-spin" />}
            <span className="truncate">{submitLabel}</span>
            {!submitting && <span className="lp-btn-arrow">→</span>}
          </button>
        </div>
      )}
    </div>
  )
}

// Per-email status pill rendered under each email input. Quiet when
// member pricing is off (no signal to give); renders the verified
// badge or a muted "non-member rate" line otherwise.
function MemberStatusBadge({ email, checks, memberFeeCents, nonMemberFeeCents, memberPricing, fmt, onRetry, brand = '', repeat = false }) {
  if (!memberPricing) return null
  const e = (email || '').trim().toLowerCase()
  if (!e) return null
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return null
  const c = checks[e]
  if (!c) return null
  // `repeat`: a member's email that an earlier person on the roster already
  // gave. The member rate counts once, so this row is at the non-member rate.
  if (c.state === 'verified' && repeat) {
    const fee = nonMemberFeeCents != null ? fmt(nonMemberFeeCents) : 'free'
    return (
      <p className="text-[11px] text-white/50 inline-flex items-center gap-1.5 mt-1.5">
        <Check size={11} /> Member rate already used above · non-member rate · {fee}
      </p>
    )
  }
  if (c.state === 'checking') {
    return (
      <p className="text-[11px] text-white/50 inline-flex items-center gap-1.5 mt-1.5">
        <Loader2 size={11} className="animate-spin" /> Checking membership…
      </p>
    )
  }
  if (c.state === 'verified') {
    const fee = memberFeeCents != null ? fmt(memberFeeCents) : 'free'
    const count = Number.isFinite(c.races_finished_count) ? c.races_finished_count : null
    // Same underlying data as before (first_name + races-finished
    // count); the boxed treatment splits it into a title + subtitle.
    const title = c.first_name
      ? (count === 0 ? `Welcome, ${c.first_name}` : `Welcome back, ${c.first_name}`)
      : (brand ? `${brand} member` : 'Member')
    let subtitle = 'Verified member'
    if (count != null && count >= 2) {
      subtitle = `Verified member · ${count} race${count === 1 ? '' : 's'} finished`
    } else if (count === 0) {
      subtitle = 'Verified member · first race?'
    }
    return (
      <div className="mt-2 flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-3">
        <div className="w-8 h-8 flex-none rounded-full bg-emerald-500/20 grid place-items-center">
          <BadgeCheck size={16} className="text-emerald-400" />
        </div>
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-white truncate">{title}</div>
          <div className="text-[12px] text-white/60 truncate">{subtitle}</div>
        </div>
        <div className="ml-auto text-right shrink-0">
          <div className="text-[14px] font-bold text-emerald-400">{fee}</div>
          <div className="text-[11px] text-white/45">member rate</div>
        </div>
      </div>
    )
  }
  if (c.state === 'not_member') {
    const fee = nonMemberFeeCents != null ? fmt(nonMemberFeeCents) : 'free'
    return (
      <p className="text-[11px] text-white/50 inline-flex items-center gap-1.5 mt-1.5">
        <Check size={11} /> Non-member rate · {fee}
      </p>
    )
  }
  if (c.state === 'error') {
    // Retryable (MEMRATE.1) — a failed check is not a verdict, so it
    // never claims a rate; blur retries too, this button is the
    // explicit path.
    return (
      <p className="text-[11px] text-white/50 inline-flex items-center gap-1.5 mt-1.5">
        <AlertCircle size={11} /> Couldn&apos;t check membership.
        <button
          type="button"
          onClick={onRetry}
          className="underline underline-offset-2 text-white/70 hover:text-white"
        >
          Try again
        </button>
      </p>
    )
  }
  return null
}
