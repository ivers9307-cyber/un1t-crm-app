// MEMBER-MEMBERSHIP.1 — what the member app's Membership screen shows: the
// plan a member holds at each of their studios, its status, the credits left,
// the renewal or end date, and whether a payment is overdue (with the pay link
// the studio's own reminder run already holds, when there is one).
//
// READ-ONLY. Ruling `pulse-scope-no-booking`: the member app never books,
// pauses or cancels, so nothing here writes and nothing here names an action
// except the one link out to pay.
//
// ONE READER WITH MIA. Every fact comes from the function Mia's
// get_my_membership and get_my_payment_reminder tools answer from, so the app
// and the WhatsApp agent cannot tell a member two different things:
//   which studios     readMemberStudioFacts + classifyMemberStudios (member-studios.js)
//   Glofox            formatMembership, pickBestMembershipContact, loadPaymentReminder (account-tools.js)
//   un1t.online       loadUn1tMembership, readPaymentReminder (un1t-tools.js)
// A change to what a member is told belongs in those functions, not here.
//
// UNKNOWN IS UNKNOWN. A fact that could not be read is never "no membership",
// zero credits or "nothing owed":
//   - the person group, the studios or the un1t.online mirror unreadable: the
//     whole answer is `{ ok: false }` and the route answers an error;
//   - one studio's membership unreadable: that studio is listed with
//     `status: 'unknown'` and `unreadable: ['membership']`;
//   - one fact unreadable (credits, the end date): it is null AND named in
//     `unreadable`;
//   - `payment.overdue` is true, false or 'unknown', and a pay link appears
//     only when the overdue answer is a certain yes.
// The list is empty only when every read succeeded.
//
// WHAT IS LEFT OFF, on purpose (a shorter truthful screen beats a fuller one
// that guesses). At a Glofox studio:
//   - renewal date: contacts.glofox_membership_expiry is membership.expiry_date,
//     which is a renewal for a rolling plan, a pack's expiry for a class pack
//     and an end for a plan that is stopping; the stored row cannot say which,
//     and the nightly list sync does not refresh it;
//   - price: the stored price is the billed price or, failing that, the
//     catalogue price, with no way to tell a promotion from the standing rate
//     (Mia hands a price question to the team for the same reason);
//   - paused until: glofox_membership_resume_at is inferred from a webhook's
//     billing cycle, with a fallback to the next payment date;
//   - credits: contacts.trial_credits_remaining is the balance at the last
//     credits read that succeeded (a failed read keeps the old number), and
//     Mia never states it to a member. A true figure needs a live Glofox read.
// The one Glofox date shown is the contract end (glofox_plan_purchases, mig
// 911), and only in its "Glofox gave a date" state: a null contract_end_seen_at
// is unknown, and a seen row with no date is "no end date", so both show nothing.
//
// Nothing a caller passes chooses whose data is read: `contactId` is the
// signed-in member's own row (withMemberAuth), and every read below is keyed by
// ids found from it. The answer carries no platform id, no contact id and
// nothing of a linked row beyond the membership itself.

import { logWarn } from '@/lib/log'
import { dayStrIn, getLocationZone } from '@/lib/location-time'
import { MEMBER_STATUSES } from '@/lib/person-accounts'
import { classifyMemberStudios, readMemberStudioFacts } from '@/lib/agent/member-studios'
import { formatMembership, loadPaymentReminder, pickBestMembershipContact } from '@/lib/agent/account-tools'
import { dateLabel, loadUn1tMembership, readPaymentReminder } from '@/lib/agent/un1t-tools'

const LOG_MODULE = 'member-membership'

/** Every status an entry can carry. `unknown` is a read that failed or a state nobody has read. */
export const MEMBERSHIP_STATUSES = Object.freeze([
  'active', 'paused', 'payment_issue', 'ending', 'cancelled', 'ended',
  'starting_soon', 'not_active', 'credits_only', 'unknown',
])

// Glofox's membership.status (lowercased by the sync) in this screen's words.
// `locked` is how Glofox says a member is behind on payment. A state that is
// not listed is unknown, never a guess.
const GLOFOX_STATE_STATUS = Object.freeze({
  active: 'active',
  paused: 'paused',
  locked: 'payment_issue',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  expired: 'ended',
  future: 'starting_soon',
  inactive: 'not_active',
})

// A membership that is running: the only kind whose contract end is shown.
const GLOFOX_RUNNING = Object.freeze(['active', 'paused', 'payment_issue'])

const GLOFOX_DETAIL_COLUMNS = 'id, glofox_member_id, glofox_membership_state, glofox_account_active, glofox_membership_plan, glofox_membership_plan_full, glofox_user_membership_id'

const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** A link the phone may open: https and parseable, or nothing. Pure. */
export function httpsLink(v) {
  const s = text(v)
  if (!s || !s.startsWith('https://')) return null
  try {
    return new URL(s).protocol === 'https:' ? s : null
  } catch {
    return null
  }
}

/**
 * Does this contact row hold a membership at its Glofox studio? A member or a
 * class pack holder in any state (paused, locked and cancelled included), or a
 * trial with credits: the two kinds of row pickBestMembershipContact prefers.
 * A lead, a ClassPass customer and a past trialist do not: their
 * glofox_membership_state can read 'active' and means nothing. Pure.
 */
export function holdsGlofoxMembership(row) {
  if (!row) return false
  if (MEMBER_STATUSES.includes(row.glofox_membership_status)) return true
  return row.glofox_membership_status === 'trial' && Number(row.trial_credits_remaining) > 0
}

/** formatMembership's answer as one of MEMBERSHIP_STATUSES. Pure. */
export function glofoxStatusOf(formatted) {
  if (!formatted?.found) return 'unknown'
  if (formatted.raw_state) return GLOFOX_STATE_STATUS[formatted.raw_state] || 'unknown'
  if (formatted.account_active === true) return 'active'
  if (formatted.account_active === false) return 'not_active'
  return 'unknown'
}

const noPayment = (overdue = 'unknown') => ({ overdue, amount_label: null, pay_link: null })

function entry(studio, over = {}) {
  return {
    location_id: studio.locationId,
    studio_name: text(studio.name),
    status: 'unknown',
    plan: null,
    price_label: null,
    renews_on: null,
    ends_on: null,
    paused_until: null,
    credits: null,
    unreadable: [],
    payment: noPayment(),
    ...over,
  }
}

const unreadableEntry = (studio) => entry(studio, { unreadable: ['membership'] })

// ── Glofox ──────────────────────────────────────────────────────────

/**
 * The date Glofox says this running membership ends, in the studio's zone.
 * `{ label }` is a date to show or null (unknown, "no end date", or a date
 * already past: none of them is shown); `{ unreadable: true }` is a failed read.
 */
async function glofoxContractEnd(db, { locationId, detail, zone, nowMs }) {
  const instanceId = text(detail.glofox_user_membership_id)
  if (!instanceId) return { label: null }
  const { data, error } = await db.from('glofox_plan_purchases')
    .select('glofox_member_id, user_membership_id, contract_end_at, contract_end_seen_at')
    .eq('location_id', locationId)
    .eq('user_membership_id', instanceId)
    .maybeSingle()
  if (error) return { unreadable: true }
  // Unseen is unknown; seen with no date is "no end date". Neither is a date.
  if (!data?.contract_end_seen_at || !data.contract_end_at) return { label: null }
  // The instance must be this member's own.
  if (data.glofox_member_id && detail.glofox_member_id && data.glofox_member_id !== detail.glofox_member_id) return { label: null }
  const endMs = Date.parse(data.contract_end_at)
  if (!Number.isFinite(endMs)) return { label: null }
  if (dayStrIn(endMs, zone) < dayStrIn(nowMs, zone)) return { label: null }
  return { label: dateLabel(data.contract_end_at, zone) }
}

/**
 * Overdue or not at a Glofox studio. `locked` is Glofox's own "behind on
 * payment" and is always a yes. Beyond that the answer is the reminder run's
 * live check (loadPaymentReminder), and the amount and the pay link are shown
 * only when Glofox still lists that run's invoice as overdue. A run of another
 * platform says nothing about this studio.
 */
async function glofoxPayment(db, { anchorId, locationId, locked }) {
  const unknown = noPayment(locked ? true : 'unknown')
  let loaded
  try {
    loaded = await loadPaymentReminder(db, { verifiedId: anchorId, locationId })
  } catch (err) {
    logWarn(LOG_MODULE, 'payment reminder read threw', { locationId, errClass: err?.name ?? null })
    return unknown
  }
  const result = loaded?.result
  if (!result || result.error || loaded.platform) return unknown
  if (result.still_overdue === true) {
    return { overdue: true, amount_label: text(result.amount), pay_link: httpsLink(result.pay_link) }
  }
  // The run's invoice is settled; a locked membership is still behind on something.
  if (result.still_overdue === false) return noPayment(locked)
  return unknown
}

async function glofoxEntry(db, { studio, contacts, anchorId, zone, nowMs }) {
  const here = new Set(studio.contactIds || [])
  const rows = contacts.filter((c) => here.has(c?.id) && holdsGlofoxMembership(c))
  if (!rows.length) return null
  const best = pickBestMembershipContact(rows)

  const { data: detail, error } = await db.from('contacts')
    .select(GLOFOX_DETAIL_COLUMNS)
    .eq('id', best.id)
    .maybeSingle()
  if (error || !detail) {
    logWarn(LOG_MODULE, 'glofox membership read failed', { locationId: studio.locationId, missing: !error })
    return unreadableEntry(studio)
  }

  const formatted = formatMembership(detail)
  const status = glofoxStatusOf(formatted)
  const unreadable = []
  let endsOn = null
  if (GLOFOX_RUNNING.includes(status)) {
    const end = await glofoxContractEnd(db, { locationId: studio.locationId, detail, zone, nowMs })
    if (end.unreadable) unreadable.push('ends_on')
    else endsOn = end.label
  }
  const payment = await glofoxPayment(db, {
    anchorId, locationId: studio.locationId, locked: formatted.raw_state === 'locked',
  })
  return entry(studio, { status, plan: text(formatted.plan), ends_on: endsOn, unreadable, payment })
}

// ── un1t.online ─────────────────────────────────────────────────────

/**
 * Overdue or not at a un1t.online studio: the mirror's own answer
 * (readPaymentReminder), with a subscription that is itself past due always a
 * yes. The amount and the pay link are shown only on a certain yes.
 */
async function un1tPayment(db, studio, zone, status) {
  const pastDue = status === 'payment_issue'
  const unknown = noPayment(pastDue ? true : 'unknown')
  let reminder
  try {
    reminder = await readPaymentReminder(db, studio, zone)
  } catch (err) {
    logWarn(LOG_MODULE, 'payment reminder read threw', { locationId: studio.locationId, errClass: err?.name ?? null })
    return unknown
  }
  if (reminder?.still_overdue === true) {
    return { overdue: true, amount_label: text(reminder.amount_label), pay_link: httpsLink(reminder.pay_link) }
  }
  if (reminder?.still_overdue === false) return noPayment(pastDue)
  return unknown
}

async function un1tEntry(db, { studio, zone, nowMs }) {
  // A studio the person has no un1t.online account at has nothing to show.
  if (!studio.un1tUserId) return null
  const loaded = await loadUn1tMembership(db, studio, zone, { nowMs })
  if (!loaded.ok) return unreadableEntry(studio)
  const shaped = loaded.shaped
  const unreadable = loaded.creditsUnreadable ? ['credits'] : []

  let status = shaped.status
  if (status === 'none') {
    // No live subscription. Credits on their own are still something held.
    const holdsCredits = shaped.credits === 'unlimited' || (typeof shaped.credits === 'number' && shaped.credits > 0)
    if (!holdsCredits) return null
    status = 'credits_only'
  }
  if (!MEMBERSHIP_STATUSES.includes(status)) status = 'unknown'

  return entry(studio, {
    status,
    plan: text(shaped.plan),
    price_label: text(shaped.price_label),
    renews_on: text(shaped.renews_on),
    ends_on: text(shaped.ends_on),
    paused_until: text(shaped.paused_until),
    credits: shaped.credits === 'unlimited' || typeof shaped.credits === 'number' ? shaped.credits : null,
    unreadable,
    payment: await un1tPayment(db, studio, zone, status),
  })
}

// ── the screen's answer ─────────────────────────────────────────────

async function studioEntry(db, { studio, contacts, anchorId, nowMs }) {
  if (studio.providerKey !== 'glofox' && studio.providerKey !== 'un1t_online') return null
  try {
    // The studio's own zone, never a default: a failed read is this studio unknown.
    const zone = await getLocationZone(db, studio.locationId)
    return studio.providerKey === 'glofox'
      ? await glofoxEntry(db, { studio, contacts, anchorId, zone, nowMs })
      : await un1tEntry(db, { studio, zone, nowMs })
  } catch (err) {
    logWarn(LOG_MODULE, 'studio read threw', { locationId: studio.locationId, provider: studio.providerKey, errClass: err?.name ?? null })
    return unreadableEntry(studio)
  }
}

const failed = (reason) => ({ ok: false, reason })

/**
 * The member's membership at every studio they hold one at.
 *
 * @param {object} db service-role client
 * @param {string} contactId the signed-in member's own contacts row
 * @param {{ nowMs?: number }} [opts]
 * @returns {Promise<{ ok: false, reason: string } | { ok: true, studios: object[] }>}
 *   `ok: false` is "could not be read", never "no membership". Each studio is
 *   `{ location_id, studio_name, status, plan, price_label, renews_on, ends_on,
 *   paused_until, credits, unreadable, payment: { overdue, amount_label, pay_link } }`:
 *   `status` one of MEMBERSHIP_STATUSES; dates already written in the studio's
 *   zone; `credits` a number, 'unlimited' or null (not shown); `unreadable`
 *   names what could not be read ('membership', 'credits', 'ends_on');
 *   `payment.overdue` true, false or 'unknown'; `pay_link` an https link or null.
 */
export async function loadMemberMembership(db, contactId, { nowMs = Date.now() } = {}) {
  if (!db || !contactId) return failed('no_contact')
  try {
    const { data: anchor, error } = await db.from('contacts')
      .select('id, location_id, organization_id')
      .eq('id', contactId)
      .maybeSingle()
    if (error) throw error
    // The route resolved this row a moment ago: not finding it is a failed read.
    if (!anchor) return failed('contact_unreadable')

    let organizationId = anchor.organization_id || null
    if (!organizationId && anchor.location_id) {
      const { data: home, error: homeError } = await db.from('locations')
        .select('id, organization_id')
        .eq('id', anchor.location_id)
        .maybeSingle()
      if (homeError) throw homeError
      organizationId = home?.organization_id || null
    }

    const facts = await readMemberStudioFacts(db, {
      anchorContactId: anchor.id,
      organizationId,
      extraLocationId: anchor.location_id || undefined,
    })
    if (!facts) return failed('group_unreadable')

    const studios = classifyMemberStudios({
      contacts: facts.contacts,
      un1tClients: facts.un1tClients,
      un1tSubscriptions: facts.un1tSubscriptions,
      locations: facts.candidates,
      studioRowsByContact: facts.studioRowsByContact,
    })
    const built = await Promise.all(studios.map((studio) =>
      studioEntry(db, { studio, contacts: facts.contacts, anchorId: anchor.id, nowMs })))

    // The member's home studio first, then by name: the same order on every open.
    const home = anchor.location_id
    const entries = built.filter(Boolean).sort((a, b) =>
      Number(b.location_id === home) - Number(a.location_id === home)
      || String(a.studio_name || '').localeCompare(String(b.studio_name || ''))
      || String(a.location_id).localeCompare(String(b.location_id)))
    return { ok: true, studios: entries }
  } catch (err) {
    logWarn(LOG_MODULE, 'membership read failed', { errClass: err?.name ?? null, message: err?.message ?? null })
    return failed('read_failed')
  }
}
