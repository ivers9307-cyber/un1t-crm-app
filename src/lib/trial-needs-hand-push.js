// TRIALHAND.1 — "a paid trial is waiting on a person": one push to the
// studio's owners and managers.
//
// The money is in (payment_status 'paid') and the plan is not on the account
// (status 'needs_review'): Glofox refused it, gave no clear answer, or the
// account could not be chosen safely. The alert email still goes to the
// organisation's ops addresses the moment it happens
// (alertTrialPurchaseStaff); this is the nudge on the phone, so the buyer is
// not left waiting on an inbox nobody is reading.
//
// ONE sender: this sweep, an arm of the 2-minute cron
// /api/cron/process-trial-purchases. Nothing pushes at the moment of refusal,
// because that moment can be the middle of the night:
//   - it is a staff push nobody asked for, so it is sent only inside staff
//     push hours at the studio's own clock (src/lib/staff-push-hours.js); a
//     purchase that stops at night is told at 07:00 by a later tick;
//   - once per purchase: the claim in push_event_sends (keyed
//     `trial_needs_hand:<purchase id>`) is the memory, so a retry that Glofox
//     refuses again does not ring twice. The sweep reads that record before
//     it sends, and a record it cannot read HOLDS the tick: the sender fails
//     open when it cannot write its claim (it sends without one), which is
//     right for a single event and would be a push every two minutes from a
//     sweep. Holding costs a delay the next tick ends; the email has gone;
//   - a purchase that stopped more than a day ago is left to the Approvals tab
//     and the email: the window bounds the work and stops an old row ringing
//     on the day this ships;
//   - it rides AGENT_HANDOFF_PUSH_CATEGORY, the "customer needs a person"
//     category (notify_agent_handoff), never a chat category;
//   - owners and managers only, judged at the purchase's studio, as the sale
//     push is. The Paid trials tab is web only, so the words say where to go.
//
// A help request (nobody paid) is not this: it has its own card and email.
// Never throws: a failed read is `ok: false` and the next tick tries again.
// The cron stamps the arm's own heartbeat row ('trial-needs-hand-push', mig
// 931) only on `ok`, so an arm that cannot read for 12 minutes pages.

import { sendPushToRolesAtLocationOnce } from './push-dedup'
import { inStaffPushHours, resolveStaffTimeZone } from './staff-push-hours'
import { AGENT_HANDOFF_PUSH_CATEGORY } from './agent/core'
import { formatTrialPrice } from './paid-trial'
import { pushOutcome } from './push-outcome'
import { logError, logWarn } from './log'

export const TRIAL_NEEDS_HAND_ROLES = Object.freeze(['owner', 'manager'])
export const TRIAL_NEEDS_HAND_WINDOW_MS = 24 * 3_600_000
const BATCH = 50
const COLS = 'id, location_id, contact_id, first_name, customer_name, product_name, amount_cents, currency, updated_at'

export function trialNeedsHandKey(purchaseId) {
  return `trial_needs_hand:${purchaseId}`
}

const oneLine = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')

/** The push itself. The buyer by first name only, as the sale push names them. */
export function buildTrialNeedsHandPayload({ productName, amountCents, currency, buyerFirstName, locationName, contactId }) {
  const studio = oneLine(locationName)
  const who = oneLine(buyerFirstName) || 'A buyer'
  const what = oneLine(productName) || 'a trial'
  const data = { type: 'trial_needs_hand' }
  if (contactId) data.contact_id = contactId
  return {
    title: `Paid trial needs a person${studio ? ` · ${studio}` : ''}`,
    body: `${who} paid ${formatTrialPrice(amountCents, currency || 'EUR')} for ${what} but it is not on their account. Open Approvals on the web, then Paid trials.`,
    category: AGENT_HANDOFF_PUSH_CATEGORY,
    data,
  }
}

const firstNameOf = (row) => oneLine(row.first_name) || oneLine(row.customer_name).split(' ')[0] || ''

/**
 * Push for every paid purchase that stopped for a person in the last day and
 * has not been told about yet.
 * @returns {Promise<{ ok: boolean, checked: number, sent: number, quiet: number, already: number, failed: number, undelivered: number }>}
 *   ok: false when the purchases, the record of earlier sends or the studios
 *   could not be read (nothing is sent on such a tick);
 *   quiet: held for staff push hours; already: told on an earlier tick;
 *   undelivered: nobody at the studio could be reached (not a failure).
 */
export async function sweepTrialNeedsHandPushes(db, { nowMs = Date.now(), send = sendPushToRolesAtLocationOnce } = {}) {
  const stats = { ok: true, checked: 0, sent: 0, quiet: 0, already: 0, failed: 0, undelivered: 0 }
  const since = new Date(nowMs - TRIAL_NEEDS_HAND_WINDOW_MS).toISOString()
  const { data: rows, error } = await db.from('trial_purchases').select(COLS)
    .eq('status', 'needs_review').eq('payment_status', 'paid').gte('updated_at', since)
    .order('updated_at', { ascending: true }).limit(BATCH)
  if (error) {
    logError('trial-needs-hand-push', 'purchases unreadable; nobody told on this tick', { code: error?.code ?? null })
    return { ...stats, ok: false }
  }
  stats.checked = (rows || []).length
  if (!stats.checked) return stats

  // Who has been told already. A record that cannot be read holds the tick
  // (see the header): never a send this sweep could not remember.
  const told = new Set()
  const { data: claims, error: claimsErr } = await db.from('push_event_sends').select('event_key').in('event_key', rows.map((r) => trialNeedsHandKey(r.id)))
  if (claimsErr) {
    logError('trial-needs-hand-push', 'earlier sends unreadable; nothing sent on this tick', { code: claimsErr?.code ?? null })
    return { ...stats, ok: false }
  }
  for (const c of claims || []) told.add(c.event_key)
  const waiting = rows.filter((r) => !told.has(trialNeedsHandKey(r.id)))
  stats.already = rows.length - waiting.length
  if (!waiting.length) return stats

  // The studio's name and clock. Without them the hours cannot be judged.
  const { data: locs, error: locErr } = await db.from('locations').select('id, name, timezone').in('id', [...new Set(waiting.map((r) => r.location_id))])
  if (locErr) {
    logError('trial-needs-hand-push', 'studios unreadable; nothing sent on this tick', { code: locErr?.code ?? null })
    return { ...stats, ok: false }
  }
  const locById = new Map((locs || []).map((l) => [l.id, l]))
  const warned = new Set()

  for (const row of waiting) {
    const loc = locById.get(row.location_id) || null
    const tz = loc?.timezone ?? null
    if (resolveStaffTimeZone(tz).warn && !warned.has(row.location_id)) {
      warned.add(row.location_id)
      logWarn('trial-needs-hand-push', 'studio timezone invalid; using the default clock', { locationId: row.location_id })
    }
    if (!inStaffPushHours(nowMs, tz)) { stats.quiet++; continue }
    try {
      const res = await send(db, trialNeedsHandKey(row.id), row.location_id, TRIAL_NEEDS_HAND_ROLES, buildTrialNeedsHandPayload({
        productName: row.product_name, amountCents: row.amount_cents, currency: row.currency,
        buyerFirstName: firstNameOf(row), locationName: loc?.name, contactId: row.contact_id,
      }), { locationScoped: true })
      // One reading of a push result for the whole estate (push-outcome.js):
      // a failed send released its claim, so the next tick tries again.
      const outcome = pushOutcome(res)
      if (outcome === 'delivered') stats.sent++
      else if (outcome === 'failed') stats.failed++
      else stats.undelivered++
    } catch (e) {
      stats.failed++
      logError('trial-needs-hand-push', 'push threw', { purchaseId: row.id, errName: e?.name ?? null })
    }
  }
  return stats
}
