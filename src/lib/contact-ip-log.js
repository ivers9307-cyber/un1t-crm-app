// @ts-check
// IPLOG.1 — the contact IP log (public.contact_ip_log, mig 915).
//
// Richard's decision (14 Dec 2026): the address a person used is recorded each
// time they submit a public form or make a payment, and shown on their contact
// page. This module is the ONE writer and the ONE reader of the table.
//
// THE RULES THIS FILE HOLDS
//   - The address comes from getClientIp() (the one reader of the client
//     address, PUBLICFORMS.1). 'unknown', an empty value, anything over 64
//     characters and anything that is not shaped like an address is never
//     stored.
//   - A write is best-effort: recordContactIp never throws and never fails
//     the form or payment it rides on. A failure is logged with ids only.
//   - `detail` is operator copy (a product, offer or event name), never
//     anything a customer typed.
//   - Only a master, or an owner or manager (ADMIN_ROLES) at the row's own
//     studio, is handed rows: ipLogStudiosFor says which studios a viewer may
//     read and loadContactIpLog reads nothing else. The browser string and the
//     source pointer are stored but never handed to a screen.
//   - Rows are kept IP_LOG_RETENTION_DAYS (the purge-contact-ip-log cron).
//
// A new public form or payment adds one recordContactIp call and one line in
// tests/contact-ip-log-wiring-guard.test.js. No agent tool, and nothing in
// mobile/ or shared/, reads this table (the same guard).

import { getClientIp } from '@/lib/rate-limit'
import { ADMIN_ROLES } from '@/lib/schemas'
import { logWarn } from './log'

const LOG = 'contact-ip-log'

/**
 * What a person did, and what the contact page calls it. A label says what the
 * person DID, never how it turned out: a form route records as soon as it knows
 * who sent the form, before it decides (a full class, a used promo code, an
 * entry already made), so a refused attempt is on the log too. Only `purchase`
 * learns an outcome, read from its own purchase row when the card is shown.
 */
export const IP_LOG_ACTIONS = Object.freeze({
  lead_form: 'Submitted a lead form',
  booking: 'Made a booking',
  class_booking: 'Submitted a class booking form',
  event_entry: 'Submitted an event entry form',
  host_list_signup: 'Joined a mailing list',
  promo_claim: 'Submitted a promo claim form',
  trial_help: 'Asked for help with a trial',
  preferences: 'Changed their preferences',
  unsubscribe: 'Unsubscribed',
  host_list_unsubscribe: 'Left a mailing list',
  membership_form: 'Submitted a cancel or pause form',
  fee_appeal: 'Appealed a class fee',
  event_waitlist: 'Joined an event waitlist',
  booking_cancel: 'Cancelled a booking',
  booking_move: 'Moved a booking',
  entry_move: 'Submitted an event entry change',
  purchase: 'Started checkout',
  donation: 'Made a donation',
})

/**
 * The same actions by name (IP_LOG_ACTION.PREFERENCES === 'preferences'), for
 * a file that also writes consent_log: no bare `action:` word is allowed there
 * (src/lib/consent-actions.test.js), so it names its action through this.
 * @type {Readonly<Record<Uppercase<keyof typeof IP_LOG_ACTIONS>, keyof typeof IP_LOG_ACTIONS>>}
 */
export const IP_LOG_ACTION = /** @type {any} */ (Object.freeze(
  Object.fromEntries(Object.keys(IP_LOG_ACTIONS).map((key) => [key.toUpperCase(), key])),
))

/** How long a row is kept (the owner's call, 14 Dec 2026). */
export const IP_LOG_RETENTION_DAYS = 365
/** Rows the contact page shows, newest first. */
export const IP_LOG_CARD_ROWS = 50

const MAX_IP = 64
const MAX_USER_AGENT = 512
const MAX_DETAIL = 200
/** An IPv4 or IPv6 address, loosely: digits, hex letters, dots and colons. */
const ADDRESS_SHAPE = /^[0-9a-fA-F.:]+$/

/** @param {unknown} value @param {number} max @returns {string|null} */
const clean = (value, max) => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, max) : null
}

/**
 * The address and browser a request came from.
 * @param {Request} request
 * @returns {{ ip: string, userAgent: string|null }}
 */
export function requestAddress(request) {
  return { ip: getClientIp(request), userAgent: clean(request.headers.get('user-agent'), MAX_USER_AGENT) }
}

/**
 * @typedef {object} IpLogEntry
 * @property {string|null|undefined} contactId
 * @property {string|null|undefined} locationId
 * @property {string} action                    a key of IP_LOG_ACTIONS
 * @property {string|null|undefined} ip
 * @property {string|null} [userAgent]
 * @property {string|null} [detail]             operator copy only
 * @property {string|null} [sourceType]         'trial_purchase' | 'offer_purchase' | 'donation'
 * @property {string|null} [sourceId]
 */

/**
 * The row for one action, or null when there is nothing safe to store.
 * @param {IpLogEntry} entry
 */
export function ipLogRow({ contactId, locationId, action, ip, userAgent = null, detail = null, sourceType = null, sourceId = null }) {
  if (!contactId || !locationId) return null
  if (!Object.hasOwn(IP_LOG_ACTIONS, action)) return null
  if (typeof ip !== 'string' || !ip || ip === 'unknown' || ip.length > MAX_IP || !ADDRESS_SHAPE.test(ip)) return null
  return {
    contact_id: contactId,
    location_id: locationId,
    action,
    ip_address: ip,
    user_agent: clean(userAgent, MAX_USER_AGENT),
    detail: clean(detail, MAX_DETAIL),
    source_type: sourceType || null,
    source_id: sourceId || null,
  }
}

/**
 * Record the address a person used. Best-effort: never throws.
 * @param {import('@/lib/supabase').Db} db  service-role client
 * @param {IpLogEntry} entry
 * @returns {Promise<boolean>} true when the row is on the log (written now, or
 *   already there for this source)
 */
export async function recordContactIp(db, entry) {
  const row = ipLogRow(entry || /** @type {IpLogEntry} */ ({}))
  if (!row) return false
  const ids = { contactId: row.contact_id, locationId: row.location_id, action: row.action }
  try {
    // A row that names its source (a purchase, a donation) is written once: the
    // table's unique index on (source_type, source_id) and an insert that
    // ignores a duplicate, so a caller that meets the same paid donation on
    // every read of its status adds nothing. A row with no source is always new.
    const { error } = row.source_type && row.source_id
      ? await db.from('contact_ip_log').upsert(row, { onConflict: 'source_type,source_id', ignoreDuplicates: true })
      : await db.from('contact_ip_log').insert(row)
    if (error) {
      logWarn(LOG, 'address not recorded', { ...ids, code: error.code ?? null })
      return false
    }
    return true
  } catch (err) {
    logWarn(LOG, 'address not recorded', { ...ids, errName: /** @type {any} */ (err)?.name ?? null })
    return false
  }
}

/**
 * The studios whose rows a viewer may read: null for every studio (a master),
 * otherwise the studios where they are an owner or manager. An empty list
 * means nothing is read.
 * @param {{ isMaster?: boolean, profileRole?: string|null, rolesByLocation?: Record<string, string>|null }|null|undefined} user
 * @returns {string[]|null}
 */
export function ipLogStudiosFor(user) {
  if (!user) return []
  if (user.isMaster === true || user.profileRole === 'master') return null
  return Object.entries(user.rolesByLocation || {})
    .filter(([, role]) => ADMIN_ROLES.includes(role))
    .map(([locationId]) => locationId)
}

/**
 * Whether a viewer may be shown an address recorded at one studio: a master,
 * or an owner or manager there. The one answer for every screen and file that
 * carries a person's IP address: this log's card and export section, and the
 * consent history's own `consent_log.ip_address`
 * (`/api/contacts/[id]/consent-log`).
 * @param {Parameters<typeof ipLogStudiosFor>[0]} user
 * @param {string|null|undefined} locationId
 * @returns {boolean}
 */
export function mayReadAddressesAt(user, locationId) {
  const studios = ipLogStudiosFor(user)
  return studios === null || (!!locationId && studios.includes(locationId))
}

/**
 * @typedef {object} IpLogCardRow
 * @property {string} id
 * @property {string} created_at
 * @property {string} action
 * @property {string|null} detail
 * @property {string} ip_address
 * @property {string} location_id
 * @property {boolean|null} paid  for a purchase: was its row paid; null when it is not a purchase or could not be read
 */

/**
 * Which of these purchase ids are paid. An id that could not be read is left
 * out, so its row says nothing about payment.
 * @param {string[]} ids
 * @param {(ids: string[]) => PromiseLike<{ data: Array<{ id: string, paid_at: string|null }>|null, error: unknown }>} read
 * @returns {Promise<Map<string, boolean>>}
 */
async function paidById(ids, read) {
  const out = new Map()
  if (ids.length === 0) return out
  try {
    const { data, error } = await read(ids)
    if (error) return out
    for (const r of data || []) out.set(r.id, Boolean(r.paid_at))
  } catch {
    return out
  }
  return out
}

/**
 * A contact's recorded addresses for the contact page, newest first.
 * @param {import('@/lib/supabase').Db} db  service-role client
 * @param {{ contactId: string, studioIds: string[]|null }} args  studioIds from ipLogStudiosFor
 * @returns {Promise<{ rows: IpLogCardRow[], error: boolean }>}
 */
export async function loadContactIpLog(db, { contactId, studioIds }) {
  if (!contactId || (Array.isArray(studioIds) && studioIds.length === 0)) return { rows: [], error: false }
  let stored
  try {
    let query = db.from('contact_ip_log')
      .select('id, created_at, action, detail, ip_address, location_id, source_type, source_id')
      .eq('contact_id', contactId)
    if (Array.isArray(studioIds)) query = query.in('location_id', studioIds)
    const { data, error } = await query
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(IP_LOG_CARD_ROWS)
    if (error) {
      logWarn(LOG, 'addresses unreadable', { contactId, code: error.code ?? null })
      return { rows: [], error: true }
    }
    stored = data || []
  } catch (err) {
    logWarn(LOG, 'addresses unreadable', { contactId, errName: /** @type {any} */ (err)?.name ?? null })
    return { rows: [], error: true }
  }

  /** @param {string} type */
  const sourceIds = (type) => [...new Set(stored.filter((r) => r.source_type === type && r.source_id).map((r) => /** @type {string} */ (r.source_id)))]
  const [trialPaid, offerPaid] = await Promise.all([
    paidById(sourceIds('trial_purchase'), (ids) => db.from('trial_purchases').select('id, paid_at').in('id', ids)),
    paidById(sourceIds('offer_purchase'), (ids) => db.from('offer_purchases').select('id, paid_at').in('id', ids)),
  ])
  const paidOf = { trial_purchase: trialPaid, offer_purchase: offerPaid }

  return {
    error: false,
    rows: stored.map((r) => ({
      id: r.id,
      created_at: r.created_at,
      action: r.action,
      detail: r.detail,
      ip_address: r.ip_address,
      location_id: r.location_id,
      paid: (r.source_id && Object.hasOwn(paidOf, r.source_type || '')
        ? paidOf[/** @type {keyof typeof paidOf} */ (r.source_type)].get(r.source_id)
        : null) ?? null,
    })),
  }
}

/**
 * The contact page's one call: null when this viewer may not see the card at
 * all (nothing is read), otherwise the rows of the studios they may read.
 * @param {import('@/lib/supabase').Db} db  service-role client
 * @param {Parameters<typeof ipLogStudiosFor>[0]} user
 * @param {string} contactId
 * @returns {Promise<{ rows: IpLogCardRow[], error: boolean } | null>}
 */
export async function loadContactIpLogFor(db, user, contactId) {
  const studioIds = ipLogStudiosFor(user)
  if (Array.isArray(studioIds) && studioIds.length === 0) return null
  return loadContactIpLog(db, { contactId, studioIds })
}

/** The most rows one subject-access export carries (the export's own section cap). */
export const IP_LOG_EXPORT_MAX_ROWS = 5000
const EXPORT_PAGE = 1000

/**
 * The IP log section of a subject-access export (src/lib/contact-export.js),
 * the only other reader: the person's own data, so every row kept and the
 * browser string, oldest first. Behind the card's gate (ipLogStudiosFor): a
 * person who may not read the log gets a section that says so, and one who
 * reads only some studios is told how many rows are held at the others.
 * Never throws, and never answers an unreadable log as an empty one.
 * @param {import('@/lib/supabase').Db} db  service-role client
 * @param {Parameters<typeof ipLogStudiosFor>[0]} user  the person exporting
 * @param {string} contactId
 * @returns {Promise<{ withheld: 'owner_or_manager_only' } | { error: 'unavailable' }
 *   | { count: number, truncated: boolean, not_included_other_studios: number|null, rows: object[] }>}
 */
export async function ipLogExportSection(db, user, contactId) {
  const studioIds = ipLogStudiosFor(user)
  if (!contactId || (Array.isArray(studioIds) && studioIds.length === 0)) return { withheld: 'owner_or_manager_only' }
  const unavailable = /** @type {{ error: 'unavailable' }} */ ({ error: 'unavailable' })
  try {
    /** @type {any[]} */
    const stored = []
    let truncated = false
    for (let from = 0; ; from += EXPORT_PAGE) {
      if (stored.length >= IP_LOG_EXPORT_MAX_ROWS) { truncated = true; break }
      let query = db.from('contact_ip_log')
        .select('created_at, action, detail, ip_address, user_agent, location_id')
        .eq('contact_id', contactId)
      if (Array.isArray(studioIds)) query = query.in('location_id', studioIds)
      const { data, error } = await query
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, from + EXPORT_PAGE - 1)
      if (error) {
        logWarn(LOG, 'addresses unreadable for export', { contactId, code: error.code ?? null })
        return unavailable
      }
      stored.push(...(data || []))
      if (!data || data.length < EXPORT_PAGE) break
    }

    // A master reads every studio. Anyone else is told what they were not given.
    /** @type {number|null} */
    let elsewhere = 0
    if (Array.isArray(studioIds)) {
      const { count, error } = await db.from('contact_ip_log')
        .select('id', { count: 'exact', head: true })
        .eq('contact_id', contactId)
        .not('location_id', 'in', `(${studioIds.join(',')})`)
      elsewhere = error || typeof count !== 'number' ? null : count
    }

    const rows = stored.slice(0, IP_LOG_EXPORT_MAX_ROWS).map((r) => ({
      created_at: r.created_at,
      action: r.action,
      what: Object.hasOwn(IP_LOG_ACTIONS, r.action) ? IP_LOG_ACTIONS[/** @type {keyof typeof IP_LOG_ACTIONS} */ (r.action)] : r.action,
      detail: r.detail ?? null,
      ip_address: r.ip_address,
      user_agent: r.user_agent ?? null,
      location_id: r.location_id,
    }))
    return { count: rows.length, truncated, not_included_other_studios: elsewhere, rows }
  } catch (err) {
    logWarn(LOG, 'addresses unreadable for export', { contactId, errName: /** @type {any} */ (err)?.name ?? null })
    return unavailable
  }
}

/**
 * What the contact page calls a row: "Paid: 14 day trial", "Submitted a lead form".
 * @param {{ action: string, detail?: string|null, paid?: boolean|null }} row
 */
export function ipLogLabel(row) {
  const known = Object.hasOwn(IP_LOG_ACTIONS, row.action)
    ? IP_LOG_ACTIONS[/** @type {keyof typeof IP_LOG_ACTIONS} */ (row.action)]
    : row.action
  const what = row.action === 'purchase' && row.paid === true ? 'Paid' : known
  return row.detail ? `${what}: ${row.detail}` : what
}
