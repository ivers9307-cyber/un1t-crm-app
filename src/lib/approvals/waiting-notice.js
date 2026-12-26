// APPROVALPUSH.1 — anything waiting on /approvals tells somebody (Richard,
// 26 Dec 2026: "anything that requires an approval should also notify").
//
// Most approval types push from the code that creates them. Four did not:
// contractor invoices, over-budget rosters and Hyrox drafts told nobody, and a
// promo claim that needs a hand only emailed ops_alert_emails, an address that
// can be dead without anyone knowing. This sweep covers those four from the
// rows themselves, so every path that files one is covered.
//
//   - once per person per item (push_event_sends, `approval_waiting:<type>:<id>`);
//     a send that broke releases its claim and the next tick tries again;
//   - only inside staff push hours on the studio's own clock
//     (staff-push-hours.js); an item filed at night rings at 07:00;
//   - only items from the last three days: well inside the ledger's 30-day
//     retention, and switching this on does not ring for an old backlog;
//   - uncategorised, so only the push master switch silences it;
//   - never names a customer: it shows on a lock screen.
//
// A new approvals provider must be added to one of the three maps below:
// waiting-notice.test.js fails until it is.

import { sendPushToRolesAtLocationOnce } from '@/lib/push-dedup'
import { pushOutcome } from '@/lib/push-outcome'
import { getLocationZones, DEFAULT_TZ } from '@/lib/location-time'
import { inStaffPushHours } from '@/lib/staff-push-hours'
import { ADMIN_ROLES, MANAGER_ROLES } from '@/lib/schemas'
import { logError, logWarn } from '@/lib/log'

export const WAITING_LOOKBACK_MS = 3 * 24 * 60 * 60_000
const ROW_LIMIT = 200
const OWNER_ROLES = Object.freeze(['master', 'owner'])

/** Provider key → the rows this sweep rings for, and who can decide them. */
export const SWEPT_APPROVALS = Object.freeze({
  contractor_invoices: {
    read: (db) => db.from('contractor_invoices').select('id, location_id, created_at').eq('status', 'submitted'),
    roles: OWNER_ROLES,
    title: 'Approval needed: contractor invoice',
    body: 'A contractor invoice is waiting for you to approve or decline it.',
  },
  rosters: {
    read: (db) => db.from('rosters').select('id, location_id, created_at').eq('status', 'draft'),
    roles: OWNER_ROLES,
    title: 'Approval needed: over-budget roster',
    body: 'A roster over the contractor budget is waiting for your approval before it can be published.',
  },
  hyrox_sessions: {
    read: (db) => db.from('hyrox_sessions').select('id, location_id, created_at, block_id, week_no').eq('status', 'draft'),
    // A week is generated several sessions at a time: one push for the week.
    itemKey: (row) => `${row.block_id}:${row.week_no}`,
    roles: MANAGER_ROLES,
    title: 'Approval needed: Hyrox sessions',
    body: 'New Hyrox sessions need a review before they can go on the studio TV.',
  },
  corp_promo_claims: {
    read: (db) => db.from('corp_promo_claims').select('id, location_id, created_at').eq('status', 'help_requested'),
    roles: ADMIN_ROLES,
    title: 'Promo claim needs a hand',
    body: 'A promo\'s free classes could not be added automatically. Open Approvals, Corporate promos, in the CRM on the web.',
  },
})

/** Provider key → the file that pushes when the item is made. */
export const NOTIFIED_AT_SOURCE = Object.freeze({
  fte_expenses: 'src/app/api/expenses/[id]/submit/route.js',
  issues: 'src/app/api/issues/route.js',
  agent_requests: 'src/lib/agent/approval-notify.js',
  time_off: 'src/lib/time-off-request.js',
  time_off_cancellations: 'src/lib/time-off-request.js',
  shift_swaps: 'src/app/api/schedule/swaps/[id]/route.js',
  offer_purchases: 'src/lib/sale-offers.js',
  trial_purchases: 'src/lib/trial-purchase-processor.js',
})

/** Provider key → why it is deliberately quiet. */
export const NOT_NOTIFIED = Object.freeze({
  invoices_queue: 'The bookkeeper\'s work list: a row per supplier email, filed after any approval was given.',
})

async function noticesFor(db, type, spec, sinceIso) {
  const { data, error } = await spec.read(db)
    .gte('created_at', sinceIso)
    .order('created_at', { ascending: true })
    .limit(ROW_LIMIT)
  if (error) throw error
  const byKey = new Map()
  for (const row of data || []) {
    if (!row.location_id) continue
    const key = `approval_waiting:${type}:${spec.itemKey ? spec.itemKey(row) : row.id}`
    if (!byKey.has(key)) byKey.set(key, { key, type, spec, locationId: row.location_id })
  }
  return [...byKey.values()]
}

/**
 * Ring for every swept approval nobody has been told about. Never throws.
 * @returns {Promise<{ alerted: number, failed: number, unread: string[] }>}
 *   `unread`: what could not be read this tick (approval types, or 'zones').
 */
export async function sendApprovalWaitingNotices(db, { nowMs = Date.now() } = {}) {
  const out = { alerted: 0, failed: 0, unread: [] }
  const sinceIso = new Date(nowMs - WAITING_LOOKBACK_MS).toISOString()
  const notices = []
  for (const [type, spec] of Object.entries(SWEPT_APPROVALS)) {
    try {
      notices.push(...await noticesFor(db, type, spec, sinceIso))
    } catch (err) {
      out.unread.push(type)
      logError('approval-notice', 'queue unreadable; retried next tick', { type, err: err?.message || String(err) })
    }
  }
  if (!notices.length) return out

  // A guessed zone could ring a studio in its night: send nothing this tick.
  let zones
  try {
    zones = await getLocationZones(db, notices.map((n) => n.locationId), { nowMs })
  } catch (err) {
    out.unread.push('zones')
    logError('approval-notice', 'studio zones unreadable; retried next tick', { err: err?.message || String(err) })
    return out
  }

  for (const n of notices) {
    if (!inStaffPushHours(nowMs, zones.get(n.locationId) ?? DEFAULT_TZ)) continue
    let result = null
    try {
      result = await sendPushToRolesAtLocationOnce(db, n.key, n.locationId, n.spec.roles, {
        title: n.spec.title,
        body: n.spec.body,
        // The type installed phones already open Approvals for.
        data: { type: 'agent_request' },
      }, { locationScoped: true })
    } catch (err) {
      logWarn('approval-notice', 'push threw; retried next tick', { key: n.key, err: err?.message || String(err) })
    }
    const outcome = pushOutcome(result)
    if (outcome === 'delivered') out.alerted++
    else if (outcome === 'failed') out.failed++
  }
  return out
}
