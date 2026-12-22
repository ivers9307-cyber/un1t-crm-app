// What a returning booker's earlier entry at an event is worth, and how a dead
// one is cleared. Moved here from the public register route
// (/api/public/events/[slug]/register) so the staff walk-up
// (src/lib/walk-up-entry.js) asks the SAME question the public form asks when
// the same person books again: there is one resume rule, not two.
//
// The rule that matters most: an entry is deleted only when it is KNOWN to be
// dead. A payment row that could not be read (`unknown`) and a provider that
// could not be reached (trusted as live) never lead to a delete: the
// customer's checkout may be open.

import { entryEverPaid, releasePromoForDeletedEntry } from '@/lib/promo-codes'
import { refreshRacePaymentFromProvider } from '@/lib/race-payments'
import { pendingLapsed } from '@/lib/entry-policy'
import { logWarn } from '@/lib/log'

/**
 * The true, current state of an existing registration before a re-book
 * decides what to do with it. For a pending booking the payment is refreshed
 * from the provider so a DEAD checkout session is never resumed: a Stripe
 * Checkout Session expires (~24h) and a Revolut order can lapse, after which
 * our row still reads 'pending' but the buyer's link no longer works. The
 * refresh flips a lapsed session to abandoned/cancelled (or catches a
 * just-completed one) inline.
 *
 * ENTRYPOLICY.1 — a pending entry older than the event's unpaid_hold_hours
 * is LAPSED (pendingLapsed): the provider is still asked, so a payment that
 * completed meanwhile confirms it, but a checkout that is merely still open
 * is never resumed; the row reads as stale and is cleared like a dead one.
 *
 * `unknown: true` — the entry's payment row could not be READ. Nothing is
 * known about its checkout, so the caller must neither resume nor clear it:
 * it answers "try again" and deletes nothing. (A payment row that is simply
 * not there, with no read error, is not unknown: that entry is stale.)
 * @param {{ nowMs?: number }} [opts]  the caller's own clock, when it has one
 * @returns {Promise<{ regStatus: string, livePaymentId: string|null, unknown: boolean }>}
 */
export async function resolveRebookState(db, reg, race, { nowMs = Date.now() } = {}) {
  let regStatus = reg.status
  let livePaymentId = null
  const lapsed = pendingLapsed(reg, nowMs, race || null)
  if (lapsed) regStatus = 'lapsed'
  if (reg.status === 'pending_payment' && reg.active_payment_id) {
    const { data: pay, error: payErr } = await db
      .from('race_payments')
      .select('id, status, payment_provider, payment_provider_ref, connected_account_id')
      .eq('id', reg.active_payment_id)
      .maybeSingle()
    if (payErr) {
      logWarn('race-register', 'rebook: the entry\'s payment could not be read; nothing is resumed or cleared', { registrationId: reg.id, err: payErr })
      return { regStatus, livePaymentId: null, unknown: true }
    }
    if (pay) {
      let refreshed = pay
      if (pay.status === 'pending') {
        try {
          refreshed = (await refreshRacePaymentFromProvider(db, pay)) || pay
        } catch {
          // Provider unreachable — trust the DB view (treat as live).
          refreshed = pay
        }
      }
      if (refreshed.status === 'pending') {
        if (!lapsed) livePaymentId = refreshed.id   // session still live → resume it (never a lapsed one)
      } else if (refreshed.status === 'completed') {
        regStatus = 'confirmed'                // paid in the meantime
      }
      // failed / abandoned / expired → livePaymentId null → re-register
    }
  }
  return { regStatus, livePaymentId, unknown: false }
}

/**
 * FINDTEAM.9 — have solo entrants been placed into this entry? A team entry
 * that solos were placed into is as final as a confirmed one whatever its own
 * status reads: their rows point at it and their payments ride on it, so it is
 * never stale-deleted. An unreadable count is an `error`, and the caller
 * refuses: a delete on a guess could strand a placement.
 * @returns {Promise<{ error: object|null, placed: boolean }>}
 */
export async function entryHasPlacedSolos(db, registrationId) {
  const { count, error } = await db
    .from('race_registrations')
    .select('id', { count: 'exact', head: true })
    .eq('placed_into_registration_id', registrationId)
  if (error) return { error, placed: false }
  return { error: null, placed: (count || 0) > 0 }
}

/**
 * EVENTSEQ.1 — clear a stale entry a rebook found, and give back the promo use
 * of one that was never paid for. Order matters: the paid check first (while
 * the entry's payments are still there, and only when the row names a code),
 * then the delete, asking for the row it removed, then the use of THAT row
 * (releasePromoForDeletedEntry). A delete that fails removes nothing and gives
 * nothing back; a use that could not be given back is logged and the rebook
 * goes on.
 * @param {object} row  the stale registration as read (id, status, promo_code_id)
 * @param {(q:object)=>object} [scope]  extra filters on the delete
 * @returns {Promise<{error: object|null, cleared?: boolean}>}  `cleared` is false
 *   when the delete matched no row (the entry changed or went in the meantime)
 */
export async function clearStaleEntry(db, row, scope = (q) => q) {
  const paid = row.promo_code_id ? await entryEverPaid(db, row.id) : undefined
  const { data: gone, error } = await scope(db.from('race_registrations').delete().eq('id', row.id))
    .select('id, promo_code_id')
  if (error) return { error }
  const goneRow = Array.isArray(gone) ? gone[0] : gone
  try {
    const released = await releasePromoForDeletedEntry(db, goneRow, { statusBefore: row.status, paid })
    if (!released.ok) logWarn('race-register', 'promo use not given back for an unpaid entry cleared by a rebook', { registrationId: row.id, promo_code_id: released.codeId, err: released.error })
  } catch (e) {
    logWarn('race-register', 'promo use not given back for an unpaid entry cleared by a rebook', { registrationId: row.id, err: e })
  }
  return { error: null, cleared: !!goneRow }
}
