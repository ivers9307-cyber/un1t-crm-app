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
//   - the items nobody has been told about first, 200 a tick per type
//     (noticesFor, PUSHTEXT.1): an open item somebody has heard about never
//     takes the place of a new one;
//   - uncategorised, so only the push master switch silences it;
//   - never names a customer: it shows on a lock screen.
//
// PUSHTEXT.1 — a fifth joined them: the unpaid trial help request. It did push
// from the code that files it, with the name the person had typed, at any
// hour; the form takes no payment and any text, so a stranger could write on
// the owners' phones at night. Its push is this sweep's now, for the reasons in
// the list above. A paid trial that stopped still pushes from the processor,
// at once and at any hour.
//
// It runs as an arm of the agent-followups job, every fifteen minutes: while
// that job is down no swept item rings, and its heartbeat is what says so.
//
// A new approvals provider must be added to one of the three maps below:
// waiting-notice.test.js fails until it is. An approval that anyone can file
// without paying or signing in belongs in SWEPT_APPROVALS, never at its source.

import { sendPushToRolesAtLocationOnce } from '@/lib/push-dedup'
import { pushOutcome } from '@/lib/push-outcome'
import { getLocationZones, DEFAULT_TZ } from '@/lib/location-time'
import { inStaffPushHours } from '@/lib/staff-push-hours'
import { ADMIN_ROLES, MANAGER_ROLES } from '@/lib/schemas'
import { logError, logWarn } from '@/lib/log'

export const WAITING_LOOKBACK_MS = 3 * 24 * 60 * 60_000
const ROW_LIMIT = 200 // items rung for, per type and tick
const SCAN_PAGE = 200 // open rows read at a time
export const SCAN_MAX_ROWS = 5_000 // how far one tick reads past rows already announced
const LEDGER_CHUNK = 60 // event keys asked about at a time: they travel in the URL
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
  // PUSHTEXT.1 — only the "Needs a call" cards: a help request from the /trial
  // page, or a buyer un1t.online would not give an account or a checkout.
  // Nobody was charged. The list's other cards (a paid trial that stopped) are
  // in NOTIFIED_AT_SOURCE below as well: the processor pushes for those.
  trial_purchases: {
    read: (db) => db.from('trial_purchases').select('id, location_id, created_at, contact_id').eq('status', 'help_requested'),
    roles: ADMIN_ROLES,
    title: 'Trial help request',
    body: 'Someone could not buy a trial on the website, or asked for help with one. Nobody was charged. Open Approvals, Paid trials, in the CRM on the web.',
    // A tap opens the person's contact, the place a call is made from: the
    // phone's own Approvals screen does not list these cards. `sale_new` is the
    // type installed phones already open on a contact.
    data: (row) => (row.contact_id ? { type: 'sale_new', contact_id: row.contact_id } : null),
  },
})

/**
 * Provider key → the file that pushes when the item is made.
 * `trial_purchases` is here for its paid stops and in SWEPT_APPROVALS for its
 * unpaid help requests; no other key may be in two maps (the test says so).
 */
export const NOTIFIED_AT_SOURCE = Object.freeze({
  fte_expenses: 'src/app/api/expenses/[id]/submit/route.js',
  issues: 'src/app/api/issues/route.js',
  agent_requests: 'src/lib/agent/approval-notify.js',
  time_off: 'src/lib/time-off-request.js',
  time_off_cancellations: 'src/lib/time-off-request.js',
  location_excuses: 'src/lib/location-excuses.js',
  shift_swaps: 'src/app/api/schedule/swaps/[id]/route.js',
  offer_purchases: 'src/lib/sale-offers.js',
  trial_purchases: 'src/lib/trial-purchase-processor.js',
})

/** Provider key → why it is deliberately quiet. */
export const NOT_NOTIFIED = Object.freeze({
  invoices_queue: 'The bookkeeper\'s work list: a row per supplier email, filed after any approval was given.',
})

/**
 * Which of these items the push ledger already holds a push for, to anybody.
 * Never throws: an unread ledger means "not announced yet", and the once-only
 * sender's own claim still stops a second push.
 */
async function announcedKeys(db, keys) {
  const announced = new Set()
  for (let i = 0; i < keys.length; i += LEDGER_CHUNK) {
    const { data, error } = await db.from('push_event_sends').select('event_key').in('event_key', keys.slice(i, i + LEDGER_CHUNK))
    if (error) {
      logWarn('approval-notice', 'push ledger unreadable; items treated as not announced yet', { err: error.message || String(error) })
      continue
    }
    for (const row of data || []) announced.add(row.event_key)
  }
  return announced
}

/**
 * The items of one type to ring for on this tick: at most ROW_LIMIT, the ones
 * NOBODY has been told about first (oldest first), then the rest.
 *
 * PUSHTEXT.1 — this was the 200 oldest open rows, announced or not. Two of the
 * swept types are filed from a public page (a promo claim, a trial help
 * request) and stay open until a person closes them, so 200 of them left open
 * would have kept every newer item, at every studio, out of the sweep for the
 * three days it looks back. Now a row somebody has heard about never takes the
 * place of one nobody has: the push ledger says which is which. An announced
 * row is still handed on while there is room, so a manager added since gets
 * theirs. One tick reads `scanMaxRows` rows of a type at most, so a public
 * page can never make the job's work unbounded.
 */
async function noticesFor(db, type, spec, sinceIso, scanMaxRows) {
  const fresh = new Map()
  const told = new Map()
  for (let from = 0; from < scanMaxRows && fresh.size < ROW_LIMIT; from += SCAN_PAGE) {
    const { data, error } = await spec.read(db)
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + SCAN_PAGE - 1)
    if (error) throw error
    const page = new Map()
    for (const row of data || []) {
      if (!row.location_id) continue
      const key = `approval_waiting:${type}:${spec.itemKey ? spec.itemKey(row) : row.id}`
      if (fresh.has(key) || told.has(key) || page.has(key)) continue
      page.set(key, { key, type, spec, locationId: row.location_id, data: spec.data?.(row) || null })
    }
    const announced = page.size ? await announcedKeys(db, [...page.keys()]) : new Set()
    for (const [key, notice] of page) (announced.has(key) ? told : fresh).set(key, notice)
    if ((data || []).length < SCAN_PAGE) break
  }
  return [...fresh.values(), ...told.values()].slice(0, ROW_LIMIT)
}

/**
 * Ring for every swept approval nobody has been told about. Never throws.
 * @returns {Promise<{ alerted: number, failed: number, unread: string[] }>}
 *   `unread`: what could not be read this tick (approval types, or 'zones').
 */
export async function sendApprovalWaitingNotices(db, { nowMs = Date.now(), scanMaxRows = SCAN_MAX_ROWS } = {}) {
  const out = { alerted: 0, failed: 0, unread: [] }
  const sinceIso = new Date(nowMs - WAITING_LOOKBACK_MS).toISOString()
  const notices = []
  for (const [type, spec] of Object.entries(SWEPT_APPROVALS)) {
    try {
      notices.push(...await noticesFor(db, type, spec, sinceIso, scanMaxRows))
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
        list: { title: n.spec.title, body: n.spec.body }, // fixed words, safe to keep
        // The type installed phones already open Approvals for, unless the
        // type says where its own tap goes.
        data: n.data || { type: 'agent_request' },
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
