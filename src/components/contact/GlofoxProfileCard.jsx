// GLOFOX2.9 — consolidated Glofox Profile card. Single rich panel
// absorbing every Glofox-synced field — status, credits, LTV,
// tenure, engagement, last payment, upcoming + recent bookings,
// DOB, Glofox ID. Always rendered (every CRM contact should also
// exist in Glofox under the bidirectional-sync model — when not
// yet linked, shows an empty state with a hint instead of being
// hidden).
//
// Operator gets a one-glance view of the member's whole Glofox
// relationship without scrolling between cards.
//
// CC.1 — moved verbatim from /contacts/[id]/page.js (it was a
// file-local function there) so the command-centre layout can compose
// it; shared format helpers now come from ./format.

import { Card, Tag } from '@/components/ui'
import CreateInGlofoxButton, {
  CreateInGlofoxResultScope,
  CreateInGlofoxResultSlot,
} from '@/components/CreateInGlofoxButton'
import { relativeTime, formatMoney, formatDate } from './format'
import { formatRecordTime } from '@/lib/record-time'
import { SUBHEAD } from './profile-ui'

const GLOFOX_STATUS_META = {
  cold:           { label: 'Cold',                  tone: 'neutral' },
  tour:           { label: 'Tour booked',           tone: 'apricot' },
  no_sale_tour:   { label: 'No sale (tour)',        tone: 'apricot' },
  trial:          { label: 'Trial',                 tone: 'plum' },
  no_sale_trial:  { label: 'No sale (trial)',       tone: 'apricot' },
  member:         { label: 'Member',                tone: 'mint' },
  credit_member:  { label: 'Credit Member',         tone: 'mint' },
  classpass_payg: { label: 'ClassPass PAYG',        tone: 'plum' },
  ex_member:      { label: 'Ex-member',             tone: 'neutral' },
  lead:           { label: 'Lead',                  tone: 'neutral' },
}

// GLOFOX-PLAN-BLOCK (Stage 1b) -- LIVE membership lifecycle state
// (membership.status), distinct from the operator-facing lead_status
// above. The "real member vs Glofox member" signal: Glofox keeps
// lead_status='member' even when the subscription has lapsed or been
// frozen for non-payment, so the live state is how the operator spots
// a misclassification. Glofox 'locked' = frozen on a failed payment.
const GLOFOX_STATE_META = {
  active: { label: 'Active',   tone: 'mint' },
  paused: { label: 'Paused',   tone: 'apricot' },
  locked: { label: 'Overdue',  tone: 'rose' },
  // GLOFOX-CLASSIFY.2 — 'future' = a Glofox membership/trial that hasn't
  // started yet. For a trial this means the account exists but the first
  // class is unbooked (the trial only "starts" on first booking); for a
  // paid membership it's a genuine upcoming start date. Surfaced so the
  // operator can tell an unstarted signup from a live member.
  future: { label: 'Upcoming', tone: 'plum' },
}

function formatTenure(joinedAtIso) {
  if (!joinedAtIso) return null
  const ms = Date.now() - new Date(joinedAtIso).getTime()
  if (!Number.isFinite(ms) || ms < 0) return null
  const days = Math.floor(ms / 86_400_000)
  if (days < 30) return `Joined ${days} day${days === 1 ? '' : 's'} ago`
  const months = Math.floor(days / 30.44)
  if (months < 12) return `Joined ${months} month${months === 1 ? '' : 's'} ago`
  const years = Math.floor(months / 12)
  const remMonths = months % 12
  return `Joined ${years}y${remMonths ? ` ${remMonths}mo` : ''} ago`
}

// Glofox membership.type → human label.
const MEMBERSHIP_TYPE_LABEL = {
  time: 'Subscription',
  num_classes: 'Class pack',
  payg: 'Pay as you go',
}

// Title-case a Glofox slug-ish value ("direct_debit" → "Direct debit").
function humanise(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  const s = value.trim().replace(/[_-]+/g, ' ').toLowerCase()
  return s.charAt(0).toUpperCase() + s.slice(1)
}

// Normalise one Glofox sign-up answer into { q, a }. The payload
// shape varies between forms, so handle the common key spellings
// defensively and drop anything we can't render as plain text.
function normaliseAnswer(raw) {
  if (!raw || typeof raw !== 'object') return null
  const q = raw.question ?? raw.label ?? raw.name ?? raw.title ?? null
  let a = raw.answer ?? raw.value ?? raw.response ?? raw.text ?? null
  if (Array.isArray(a)) a = a.join(', ')
  if (a != null && typeof a === 'object') return null
  if (a == null || String(a).trim() === '') return null
  return { q: q ? String(q) : null, a: String(a).trim() }
}

// CARDLENS.1 — `mode` is glofoxCardMode() (src/lib/contact-platforms.js),
// decided by the page from the studio's membership source. 'hidden' renders
// nothing; omitted, the card behaves as before (linked or pushable).
// CONTACTDATES.1 — `timezone` is the Glofox studio's zone (the contact's home
// studio, or the studio of the membership card it sits in) and `viewerZone` the
// viewer's active studio: a server component, so its dates and booking times
// are written on the studio's clock, never the server's UTC, and a booking time
// names the zone only for a viewer in another zone (TZ.16).
export default function GlofoxProfileCard({ contact, mode, timezone = null, viewerZone = null }) {
  if (mode === 'hidden') return null
  const linked = Boolean(contact.glofox_member_id)
  const statusMeta = GLOFOX_STATUS_META[contact.glofox_membership_status] || null
  const stateMeta = GLOFOX_STATE_META[contact.glofox_membership_state] || null
  // GLOFOX-REACTIVE (mig 428) — pause window. resume_date is captured
  // only from the Glofox service webhook. A past resume date means the
  // pause has lapsed (sync will flip state back to active), so we stop
  // showing "resumes …" once it's in the past.
  const isPaused = contact.glofox_membership_state === 'paused'
  const resumeDate = isPaused ? formatDate(contact.glofox_membership_resume_at, timezone) : null
  const resumeFuture = isPaused && contact.glofox_membership_resume_at
    ? new Date(contact.glofox_membership_resume_at).getTime() > Date.now()
    : false
  const pausedSince = isPaused ? formatDate(contact.glofox_membership_paused_at, timezone) : null
  const tenure = formatTenure(contact.joined_at)
  const lastAttended = relativeTime(contact.last_attended_at)
  const lastPayment = relativeTime(contact.last_payment_at)
  const ltv = Number.isFinite(contact.lifetime_value_cents) && contact.lifetime_value_cents > 0
    ? formatMoney(contact.lifetime_value_cents, contact.lifetime_currency)
    : null
  const credits = contact.trial_credits_remaining

  // GLOFOX-PROFILE (mig 196) — wider profile data captured by the
  // nightly attendance refresh: billing detail, renewal cliff,
  // payment + sign-up attributes.
  const price = Number.isFinite(contact.glofox_membership_price_cents) && contact.glofox_membership_price_cents > 0
    ? formatMoney(contact.glofox_membership_price_cents, contact.lifetime_currency)
    : null
  const interval = contact.glofox_billing_interval || null
  const membershipType = MEMBERSHIP_TYPE_LABEL[contact.glofox_membership_type]
    || humanise(contact.glofox_membership_type)
  const paymentMethod = humanise(contact.glofox_payment_method)
  const source = humanise(contact.glofox_source)
  const expiryDate = formatDate(contact.glofox_membership_expiry, timezone)
  const expiryRel = relativeTime(contact.glofox_membership_expiry)
  const expiryPast = contact.glofox_membership_expiry
    ? new Date(contact.glofox_membership_expiry).getTime() < Date.now()
    : false
  // Price + cadence onto one line: "€120 / 6 months · Subscription".
  const billingLine = [
    price && interval ? `${price} / ${interval}` : price || (interval ? `Billed every ${interval}` : null),
    membershipType,
  ].filter(Boolean).join(' · ')
  const answers = Array.isArray(contact.glofox_signup_answers)
    ? contact.glofox_signup_answers.map(normaliseAnswer).filter(Boolean)
    : []

  // PASSCODEREAD.1 — the scope and slot sit ABOVE the linked switch: the
  // refresh after a desk create links the contact and unmounts the button,
  // and the one-time password it showed must stay until it is dismissed.
  return (
    <CreateInGlofoxResultScope>
    <Card
      title="Glofox membership"
      actions={linked ? (
        <span className="text-xs text-un1t-subtle">
          Synced {contact.glofox_synced_at ? relativeTime(contact.glofox_synced_at) : 'never'}
        </span>
      ) : null}
    >
      <div className="space-y-3">

      <CreateInGlofoxResultSlot />

      {!linked && (
        <div className="space-y-2">
          <div className="text-sm text-un1t-subtle">
            <p className="font-medium text-un1t-text">Not yet linked to Glofox.</p>
            <p className="mt-1">Push this contact to Glofox: we&apos;ll search by email first, and create + attach the trial if they don&apos;t exist yet.</p>
          </div>
          <CreateInGlofoxButton contact={contact} />
        </div>
      )}

      {linked && (
        <>
          {/* Status row — badge + headline numbers */}
          <div className="flex items-center gap-2 flex-wrap">
            {statusMeta ? (
              <Tag tone={statusMeta.tone}>{statusMeta.label}</Tag>
            ) : (
              <Tag>{contact.glofox_membership_status || 'Unknown'}</Tag>
            )}
            {stateMeta && (
              <Tag tone={stateMeta.tone}>{stateMeta.label}{resumeFuture ? ` · resumes ${resumeDate}` : ''}</Tag>
            )}
            {credits != null && (
              <span className="text-sm text-un1t-subtle">{credits} credit{credits === 1 ? '' : 's'}</span>
            )}
            {ltv && (
              <span className="text-sm text-un1t-subtle">· {ltv} LTV</span>
            )}
          </div>

          {/* Current membership plan (CHURN-PREP.2). GLOFOX-PLANNAME.1 —
              clean canonical name as the headline; the full Glofox catalog
              name (promo/discount context) as a subtitle when it differs. */}
          {contact.glofox_membership_plan && (
            <div>
              <p className="text-sm font-medium text-un1t-text">{contact.glofox_membership_plan}</p>
              {contact.glofox_membership_plan_full
                && contact.glofox_membership_plan_full !== contact.glofox_membership_plan && (
                <p className="text-sm text-un1t-subtle">{contact.glofox_membership_plan_full}</p>
              )}
              {contact.membership_description && (
                <p className="mt-1 whitespace-pre-line text-sm text-un1t-subtle">{contact.membership_description}</p>
              )}
            </div>
          )}

          {/* Billing + renewal (GLOFOX-PROFILE) */}
          {billingLine && (
            <p className="text-sm text-un1t-subtle">{billingLine}</p>
          )}
          {expiryDate && (
            <p className={`text-sm ${expiryPast ? 'text-un1t-danger' : 'text-un1t-subtle'}`}>
              {expiryPast ? 'Expired' : 'Renews'} {expiryDate}
              {expiryRel && <span className="text-un1t-subtle"> · {expiryRel}</span>}
            </p>
          )}
          {/* GLOFOX-REACTIVE — pause window detail (backward-looking
              "since"; the state badge above carries "resumes", CARDLENS.3). */}
          {isPaused && pausedSince && (
            <p className="text-sm text-tone-apricot-ink">
              Paused since {pausedSince}
            </p>
          )}

          {/* Tenure + engagement strip */}
          <div className="space-y-1 text-sm text-un1t-subtle">
            {tenure && <p>{tenure}</p>}
            {lastAttended && <p>Last attended {lastAttended}</p>}
            {Number(contact.total_attended_30d) > 0 && (
              <p>
                {contact.total_attended_30d} attended in last 30d
                {Number(contact.total_noshow_30d) > 0 && (
                  <span className="text-tone-apricot-ink"> · {contact.total_noshow_30d} no-show{contact.total_noshow_30d === 1 ? '' : 's'}</span>
                )}
              </p>
            )}
            {lastPayment && contact.lifetime_transaction_count > 0 && (
              <p>Last paid {lastPayment} · {contact.lifetime_transaction_count} payment{contact.lifetime_transaction_count === 1 ? '' : 's'} total</p>
            )}
          </div>

          {/* Bookings sub-section */}
          {Array.isArray(contact.recent_bookings) && contact.recent_bookings.length > 0 && (
            <BookingsSubsection bookings={contact.recent_bookings} timezone={timezone} viewerZone={viewerZone} />
          )}

          {/* Sign-up answers (GLOFOX-PROFILE) — goals, referral
              source etc. captured on the Glofox join form. */}
          {answers.length > 0 && (
            <div className="border-t border-un1t-border pt-3">
              <p className={`${SUBHEAD} mb-1.5`}>Sign-up answers</p>
              <div className="space-y-1">
                {answers.map((ans, i) => (
                  <p key={i} className="text-sm leading-snug">
                    {ans.q && <span className="text-un1t-subtle">{ans.q}: </span>}
                    <span className="text-un1t-text">{ans.a}</span>
                  </p>
                ))}
              </div>
            </div>
          )}

          {/* Reference info — profile attributes + identifiers */}
          <div className="space-y-1 border-t border-un1t-border pt-3 text-sm text-un1t-subtle">
            {contact.dob && <p>DOB: {contact.dob}</p>}
            {contact.gender && <p>Gender: {humanise(contact.gender)}</p>}
            {contact.emergency_contact && <p>Emergency contact: {contact.emergency_contact}</p>}
            {paymentMethod && <p>Payment method: {paymentMethod}</p>}
            {source && <p>Source: {source}</p>}
            {(contact.glofox_roaming_enabled === true || contact.glofox_account_active === false) && (
              <p>
                {contact.glofox_roaming_enabled === true && (
                  <span>Roaming enabled</span>
                )}
                {contact.glofox_roaming_enabled === true && contact.glofox_account_active === false && ' · '}
                {contact.glofox_account_active === false && (
                  <span className="text-un1t-danger">Account inactive</span>
                )}
              </p>
            )}
            <p className="truncate font-mono text-xs">ID: {contact.glofox_member_id}</p>
          </div>
        </>
      )}
      </div>
    </Card>
    </CreateInGlofoxResultScope>
  )
}

function BookingsSubsection({ bookings, timezone, viewerZone }) {
  const nowSec = Math.floor(Date.now() / 1000)
  const upcoming = bookings.filter(b => Number(b.time_start) > nowSec)
                           .sort((a, b) => Number(a.time_start) - Number(b.time_start))
  const past = bookings.filter(b => Number(b.time_start) <= nowSec)
                       .sort((a, b) => Number(b.time_start) - Number(a.time_start))
  if (upcoming.length === 0 && past.length === 0) return null
  return (
    <div className="space-y-3 border-t border-un1t-border pt-3">
      {upcoming.length > 0 && (
        <div>
          <p className={`${SUBHEAD} mb-1.5`}>Upcoming</p>
          <div className="space-y-2">
            {upcoming.map(b => <BookingRow key={b.glofox_id || b.time_start} b={b} when="future" timezone={timezone} viewerZone={viewerZone} />)}
          </div>
        </div>
      )}
      {past.length > 0 && (
        <div>
          <p className={`${SUBHEAD} mb-1.5`}>Recent</p>
          <div className="space-y-2">
            {past.map(b => <BookingRow key={b.glofox_id || b.time_start} b={b} when="past" timezone={timezone} viewerZone={viewerZone} />)}
          </div>
        </div>
      )}
    </div>
  )
}

const BOOKING_TIME = Object.freeze({ weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function BookingRow({ b, when, timezone, viewerZone }) {
  const status = String(b.status || '').toUpperCase()
  const isCancelled = status === 'CANCELED' || status === 'CANCELLED'
  let badge = null
  if (isCancelled) {
    badge = { label: 'Cancelled', tone: 'neutral' }
  } else if (status === 'WAITING') {
    badge = { label: 'Waitlist', tone: 'plum' }
  } else if (when === 'past' && status === 'BOOKED') {
    badge = b.attended === true
      ? { label: 'Attended', tone: 'mint' }
      : { label: 'No-show',  tone: 'apricot' }
  } else if (when === 'future' && status === 'BOOKED') {
    badge = { label: 'Booked', tone: 'mint' }
  }
  const ts = Number(b.time_start) ? new Date(Number(b.time_start) * 1000) : null
  const dateStr = ts
    ? formatRecordTime(ts, timezone, BOOKING_TIME, 'en-IE', viewerZone)
    : ''
  return (
    <div className="flex items-start justify-between text-sm gap-2">
      <div className="min-w-0 flex-1">
        <p className={`font-medium truncate ${isCancelled ? 'text-un1t-subtle line-through' : 'text-un1t-text'}`}>
          {b.event_name || b.model_name || '—'}
        </p>
        <p className="text-sm text-un1t-subtle">{dateStr}</p>
      </div>
      {badge && (
        <Tag tone={badge.tone} className="shrink-0">{badge.label}</Tag>
      )}
    </div>
  )
}
