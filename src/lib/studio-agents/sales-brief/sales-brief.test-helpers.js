// MCPAGENT.3 — fixtures the sales brief's tests share: one organisation with a
// Glofox studio and a un1t.online studio, on the schema-checked fake database.
// Every row builder fills only what the readers select.

import { createFakeDb } from '../../../../tests/helpers/fake-db.js'

export const id = (n) => `0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d${String(n).padStart(4, '0')}`
export const ORG = id(1)
/** The Glofox studio. */
export const GLO = id(2)
/** The un1t.online studio. */
export const UNI = id(3)
/** A studio of the same organisation with no membership platform connected. */
export const NONE = id(4)
export const ZONE = 'Europe/Dublin'
/** The studios' local day under test: summer time, UTC+1. */
export const TODAY = '2031-07-15'
/** 07:00 in Dublin on TODAY. */
export const NOW_MS = Date.UTC(2031, 6, 15, 6, 0, 0)
export const PAID_TRIAL_PRODUCT = 'p-paid-trial'
export const FREE_TRIAL_PRODUCT = 'p-free-trial'
export const PACK_PRODUCT = 'p-pack'

/** An instant `days` days from NOW_MS (negative: before), at `hourUtc`. */
export const at = (days = 0, hourUtc = 6) => new Date(Date.UTC(2031, 6, 15 + days, hourUtc, 0, 0)).toISOString()

export const studios = () => [
  { id: GLO, name: 'Glofox Studio', organization_id: ORG, membership_source: 'glofox', timezone: ZONE, settings: {} },
  {
    id: UNI, name: 'Online Studio', organization_id: ORG, membership_source: 'un1t_online', timezone: ZONE,
    settings: { pipelines: { paid_trial: { un1t_product_ids: [PAID_TRIAL_PRODUCT] } } },
  },
]
export const studioOf = (locationId) => {
  const row = studios().find((s) => s.id === locationId)
  return { id: row.id, name: row.name, organization_id: row.organization_id, timezone: row.timezone }
}

let seq = 1000
const next = () => id(seq++)

/** A class on TODAY at `hourUtc`. `eventId` is the platform's event id as class_occurrences stores it. */
export const occurrence = (locationId, occId, eventId, name, hourUtc, over = {}) => ({
  id: occId, location_id: locationId, glofox_event_id: eventId, name, starts_at: at(0, hourUtc), cancelled_at: null,
  source_platform: eventId.startsWith('un1t:') ? 'un1t_online' : 'glofox', ...over,
})

/** A class_bookings row. `source` (un1t.online only) is the booking's own source. */
export const booking = (locationId, eventId, contactId, over = {}) => {
  const un1t = eventId.startsWith('un1t:')
  const { source = 'direct', ...rest } = over
  return {
    id: next(), location_id: locationId, glofox_event_id: eventId, glofox_booking_id: `${un1t ? 'un1t:' : ''}b${seq}`,
    contact_id: contactId, member_name: 'x', class_name: 'Class', starts_at: at(0, 6), status: 'BOOKED', attended: false,
    source_platform: un1t ? 'un1t_online' : 'glofox', raw: un1t ? { un1t: { source } } : {}, ...rest,
  }
}

export const contact = (contactId, name, over = {}) => ({ id: contactId, name, location_id: GLO, ...over })

/** The relationship row at a studio, with the membership facts the un1t.online sync writes. */
export const studioRow = (contactId, locationId, over = {}) => ({
  contact_id: contactId, location_id: locationId, organization_id: ORG, kind: 'customer', status: 'active', source: 'test',
  membership_status: null, ...over,
})

export const un1tClient = (contactId, userId, over = {}) => ({
  id: next(), location_id: UNI, un1t_user_id: userId, contact_id: contactId, credit_balance: 0, credit_unlimited: false,
  last_attended_at: null, ...over,
})

export const un1tTx = (contactId, userId, productId, over = {}) => ({
  id: next(), location_id: UNI, un1t_id: `t${seq}`, un1t_user_id: userId, contact_id: contactId, product_id: productId,
  type: 'one_time', product_type: 'pack', amount_cents: 0, refunded: false, remote_created_at: at(-5), ...over,
})

export const un1tBooking = (contactId, userId, eventId, over = {}) => ({
  id: next(), location_id: UNI, un1t_id: `ub${seq}`, un1t_user_id: userId, contact_id: contactId, event_id: eventId,
  status: 'booked', source: 'direct', credit_charged: true, external_member_ref: null, remote_created_at: at(-1), ...over,
})

/** A un1t.online subscription as the mirror holds it; `synced_at` decides whether the latest pull saw it. */
export const un1tSub = (contactId, userId, over = {}) => ({
  id: next(), location_id: UNI, un1t_id: `s${seq}`, un1t_user_id: userId, contact_id: contactId, status: 'active',
  paused_at: null, synced_at: at(0), ...over,
})

/** The row of the studio with no membership platform: pass `locations: [...studios(), noPlatformStudio()]`. */
export const noPlatformStudio = (over = {}) => ({
  id: NONE, name: 'Bare Studio', organization_id: ORG, membership_source: 'none', timezone: ZONE, settings: {}, ...over,
})

export const un1tProducts = () => [
  { id: next(), location_id: UNI, un1t_id: FREE_TRIAL_PRODUCT, title: 'Free trial', type: 'one_time', price_cents: 0, credits_per_period: 3, raw: { expire_credits_in_days: 14 } },
  { id: next(), location_id: UNI, un1t_id: PAID_TRIAL_PRODUCT, title: 'The Trial', type: 'one_time', price_cents: 3900, credits_per_period: 10, raw: { expire_credits_in_days: 14 } },
  { id: next(), location_id: UNI, un1t_id: PACK_PRODUCT, title: '10 classes', type: 'one_time', price_cents: 15000, credits_per_period: 10, raw: {} },
]

export const promo = (locationId, key, name, over = {}) => ({
  id: next(), location_id: locationId, key, name, platform: locationId === UNI ? 'un1t_online' : 'glofox', credits: 3,
  expires_in_days: 7, live: true, tag: key, lead_source: key, kind: 'corp', ...over,
})

export const promoClaim = (locationId, contactId, key, over = {}) => ({
  id: next(), location_id: locationId, contact_id: contactId, promo_key: key, customer_email: 'x@example.com',
  status: 'granted', platform: locationId === UNI ? 'un1t_online' : 'glofox', credits: 3, expires_at: null,
  created_at: at(-10), ...over,
})

/** A Glofox trial claim (mig 697): keyed by the studio and the Glofox member id, never a contact id. */
export const glofoxTrialClaim = (locationId, memberId, over = {}) => ({
  id: next(), location_id: locationId, glofox_member_id: memberId, source: 'approval', claimed_at: at(-3),
  released_at: null, release_reason: null, ...over,
})

/** A Glofox catalogue membership; `plans` as glofox_memberships stores them. */
export const glofoxMembership = (membershipId, name, plans = [], over = {}) => ({
  glofox_membership_id: membershipId, location_id: GLO, name, name_clean: name, plans, active: true, ...over,
})

/** A row of glofox_plan_purchases (mig 892). Seen by the webhook unless told otherwise. */
export const planPurchase = (contactId, membershipId, over = {}) => ({
  id: next(), location_id: GLO, contact_id: contactId, glofox_member_id: `gm-${contactId}`,
  user_membership_id: `um-${seq}`, glofox_membership_id: membershipId, plan_code: null, plan_name: null,
  started_at: at(-5), expires_at: null, cancelled_at: null, source: 'webhook', first_seen_at: at(-5), updated_at: at(-5),
  ...over,
})

// glofox_plan_purchases (mig 892) is not in the schema snapshot until the
// migration is applied, so the checked fake cannot serve it yet. This stands in
// for that one table only (the filters readPlanPurchases makes: eq, in, order,
// range); every other table goes through createFakeDb.
function withPlanPurchases(db, rows, error) {
  const real = db.from.bind(db)
  db.from = (table) => {
    if (table !== 'glofox_plan_purchases') return real(table)
    const call = { table, filters: [] }
    db.calls.push(call)
    let window = [0, 999]
    const sorts = []
    const builder = {
      select() { return builder },
      eq(column, value) { call.filters.push({ column, op: 'eq', value }); return builder },
      in(column, value) { call.filters.push({ column, op: 'in', value }); return builder },
      order(column) { sorts.push(column); return builder },
      range(from, to) { window = [from, to]; return builder },
      then(resolve, reject) {
        const found = rows
          .filter((r) => call.filters.every((f) => (f.op === 'in' ? f.value.includes(r[f.column]) : r[f.column] === f.value)))
          .sort((a, b) => sorts.reduce((d, c) => d || String(a[c] ?? '').localeCompare(String(b[c] ?? '')), 0))
          .slice(window[0], window[1] + 1)
        return Promise.resolve(error ? { data: null, error } : { data: found, error: null }).then(resolve, reject)
      },
    }
    return builder
  }
  return db
}

/**
 * A fake database holding the two studios plus `tables` (each list is appended
 * to the fixture's own rows for that table). `glofox_plan_purchases` rows, and
 * an error for that table, are served by the stand-in above.
 */
export function makeDb(tables = {}, errors = {}) {
  const { glofox_plan_purchases: purchases = [], ...rest } = tables
  const { glofox_plan_purchases: purchaseErrors, ...otherErrors } = errors
  const all = { locations: studios(), ...rest }
  return withPlanPurchases(createFakeDb({ tables: all, errors: otherErrors }), purchases, purchaseErrors?.select ?? null)
}
