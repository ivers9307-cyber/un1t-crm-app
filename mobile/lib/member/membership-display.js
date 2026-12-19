// MEMBER-MEMBERSHIP.1 — the Membership screen's wording and layout decisions,
// kept out of the component so they run under the root vitest (no React
// Native import in this file, on purpose).
//
// In: the answer of GET /api/me/membership (src/lib/member-membership.js on
// the CRM). Out: what the screen draws. Three rules live here:
//
//   1. Unknown is unknown. A read that failed is the sentence in
//      UNREADABLE_TEXT, never "no membership", zero credits or "nothing owed".
//      An answer the screen cannot read at all is the error state, never the
//      empty one.
//   2. A payment notice appears only on a certain yes (`overdue === true`; the
//      string 'unknown' is truthy and must never pass), and Pay now only with
//      an https link.
//   3. Read-only (ruling pulse-scope-no-booking): no wording here offers to
//      reserve, pause, cancel or change anything. The test pins it.

export const UNREADABLE_TEXT = "We couldn't load this just now"

export const EMPTY_TITLE = 'No membership found'
export const EMPTY_TEXT = "We couldn't find a membership on your account. If you've just joined or changed plan, it can take a few minutes to show here."
export const ERROR_TEXT = "We couldn't load your membership just now."
export const FOOTNOTE = 'After a change, details here can take a few minutes to catch up.'
export const PAID_HINT = "If you've just paid, this can take a little while to update."
export const CONTACT_STUDIO = 'Please contact the studio to sort it out.'

// Status in plain words, and how loudly the chip says it: `live` for a
// membership that is running, `attention` for one that needs the member to do
// something, `quiet` for everything else.
const STATUS_META = Object.freeze({
  active: { label: 'Active', tone: 'live' },
  paused: { label: 'Paused', tone: 'quiet' },
  payment_issue: { label: 'Payment issue', tone: 'attention' },
  ending: { label: 'Ending', tone: 'quiet' },
  cancelled: { label: 'Cancelled', tone: 'quiet' },
  ended: { label: 'Ended', tone: 'quiet' },
  starting_soon: { label: 'Starting soon', tone: 'quiet' },
  not_active: { label: 'Not active', tone: 'quiet' },
  credits_only: { label: 'Class credits', tone: 'live' },
})

const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** The chip for a status the screen has a word for; null for unknown or anything new. */
export function statusChip(status) {
  const meta = Object.hasOwn(STATUS_META, status) ? STATUS_META[status] : null
  return meta ? { label: meta.label, tone: meta.tone } : null
}

/** A link Pay now may open: https only. Anything else is no link. */
export function safePayUrl(url) {
  const s = text(url)
  return s && /^https:\/\/[^\s/]+/i.test(s) ? s : null
}

/** "6", "Unlimited", or null when there is no balance to show. */
export function creditsLabel(credits) {
  if (credits === 'unlimited') return 'Unlimited'
  return typeof credits === 'number' && Number.isFinite(credits) && credits >= 0 ? String(credits) : null
}

/**
 * The overdue notice, or null. Shown only when `overdue` is exactly true.
 * `kind: 'pay'` carries the https link for the Pay now button; `kind:
 * 'contact'` is an overdue payment with no link open for it.
 */
export function paymentNotice(payment) {
  if (!payment || payment.overdue !== true) return null
  const amount = text(payment.amount_label)
  const url = safePayUrl(payment.pay_link)
  const owed = amount ? `A payment of ${amount} is overdue.` : 'A payment is overdue.'
  if (url) {
    return {
      kind: 'pay', title: 'Payment overdue', text: owed, hint: PAID_HINT, url,
      buttonTitle: 'Pay now',
      // What a screen reader says for the button: the action, and the amount when known.
      buttonLabel: amount ? `Pay now, ${amount}` : 'Pay now',
    }
  }
  return { kind: 'contact', title: 'Payment overdue', text: `${owed} ${CONTACT_STUDIO}`, hint: PAID_HINT }
}

/** One studio's card. */
export function membershipCard(studio) {
  const s = studio && typeof studio === 'object' ? studio : {}
  const unreadable = Array.isArray(s.unreadable) ? s.unreadable : []
  const key = String(s.location_id ?? s.studio_name ?? 'studio')
  const studioName = text(s.studio_name)
  const chip = statusChip(s.status)
  const plan = text(s.plan)

  // Nothing about this studio's membership could be read.
  if (unreadable.includes('membership') || (!chip && !plan)) {
    return { key, studioName, unknown: true, title: 'Membership', chip: null, rows: [], notice: null }
  }

  const rows = []
  // The plan is known but its status is not: say so in the status's place.
  if (!chip) rows.push({ label: 'Status', value: UNREADABLE_TEXT, unreadable: true })

  const credits = creditsLabel(s.credits)
  if (unreadable.includes('credits')) rows.push({ label: 'Credits left', value: UNREADABLE_TEXT, unreadable: true })
  else if (credits) rows.push({ label: 'Credits left', value: credits })

  const renews = text(s.renews_on)
  const ends = text(s.ends_on)
  const pausedUntil = text(s.paused_until)
  if (renews) rows.push({ label: 'Renews', value: renews })
  if (unreadable.includes('ends_on')) rows.push({ label: 'End date', value: UNREADABLE_TEXT, unreadable: true })
  else if (ends) rows.push({ label: 'Ends', value: ends })
  if (pausedUntil) rows.push({ label: 'Paused until', value: pausedUntil })

  const price = text(s.price_label)
  if (price) rows.push({ label: 'Price', value: price })

  return {
    key,
    studioName,
    unknown: false,
    title: plan || (s.status === 'credits_only' ? 'Class credits' : 'Membership'),
    // A credits-only card is already titled "Class credits": no second copy in a chip.
    chip: !plan && s.status === 'credits_only' ? null : chip,
    rows,
    notice: paymentNotice(s.payment),
  }
}

/**
 * What the screen draws for one fetch result.
 *   { state: 'error', message }                       the answer could not be loaded or read
 *   { state: 'empty' }                                every read succeeded and found nothing
 *   { state: 'list', cards, showStudioNames }         one card per studio
 * A studio's name heads its card only when there is more than one.
 */
export function membershipScreen(res) {
  if (!res || res.success !== true || !Array.isArray(res.data?.studios)) {
    return { state: 'error', message: ERROR_TEXT }
  }
  const cards = res.data.studios.filter((s) => s && typeof s === 'object').map(membershipCard)
  if (cards.length !== res.data.studios.length) return { state: 'error', message: ERROR_TEXT }
  if (cards.length === 0) return { state: 'empty' }
  return { state: 'list', cards, showStudioNames: cards.length > 1 }
}
