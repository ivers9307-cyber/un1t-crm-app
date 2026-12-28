// src/lib/renewal-price-rules.js
//
// RENEWPRICE.1 — the rules of the "Change price after first payment"
// automation (key renewal_price). Pure: the card, the settings route and the
// sweep (src/lib/renewal-price-sweep.js) all read them here.
//
// Stored in location_automations.config:
//   { buyers_told: true,
//     rules: [{ product_id, prices: [{ price_cents, since }] }] }
// `since` is set by the server. A member gets the price that stood when they
// joined, so a later edit reaches new joiners only, and nobody who joined
// before the automation was switched on is ever touched.

export const RENEWAL_PRICE_KEY = 'renewal_price'
/** What un1t.online takes, in cents (POST /subscriptions/{id}/price). */
export const MIN_RENEWAL_PRICE_CENTS = 50
export const MAX_RENEWAL_PRICE_CENTS = 1_000_000
export const MAX_RENEWAL_RULES = 20
const MAX_PRICE_HISTORY = 20

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const validPrice = (n) => Number.isInteger(n) && n >= MIN_RENEWAL_PRICE_CENTS && n <= MAX_RENEWAL_PRICE_CENTS

/** "219" or "219.50" to cents; null for anything else. */
export function eurosToCents(text) {
  const m = /^(\d{1,5})(?:[.,](\d{1,2}))?$/.exec(String(text ?? '').trim())
  if (!m) return null
  const cents = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
  return validPrice(cents) ? cents : null
}

/** The stored config, with anything unreadable dropped. */
export function readRenewalConfig(config) {
  const rules = (Array.isArray(config?.rules) ? config.rules : []).flatMap((r) => {
    if (!isObj(r) || typeof r.product_id !== 'string' || !r.product_id) return []
    const prices = (Array.isArray(r.prices) ? r.prices : [])
      .filter((p) => isObj(p) && validPrice(p.price_cents) && Number.isFinite(Date.parse(p.since)))
    return prices.length ? [{ product_id: r.product_id, prices }] : []
  })
  return { buyersTold: config?.buyers_told === true, rules }
}

/** The price a rule sets for new joiners today. */
export const currentPrice = (rule) => rule.prices.at(-1).price_cents

/** The price that stood when this member joined, or null when none did. */
export function priceForJoiner(rule, joinedAt) {
  const joined = Date.parse(joinedAt)
  if (!Number.isFinite(joined)) return null
  return rule.prices.findLast((p) => Date.parse(p.since) <= joined)?.price_cents ?? null
}

/**
 * The config to store for what a person sent. A row that stood while the
 * automation was already on keeps its history; everything else starts now.
 * @param {{ prior: { enabled?: boolean, config?: object }|null, enabled: boolean, input: object, nowIso: string }} args
 * @returns {{ config: object } | { error: string }}
 */
export function buildRenewalConfig({ prior, enabled, input, nowIso }) {
  const raw = Array.isArray(input?.rules) ? input.rules : []
  if (raw.length > MAX_RENEWAL_RULES) return { error: 'too_many_rules' }
  if (raw.some((r) => !isObj(r) || typeof r.product_id !== 'string' || !r.product_id)) return { error: 'bad_membership' }
  if (raw.some((r) => !validPrice(r.price_cents))) return { error: 'bad_price' }
  if (new Set(raw.map((r) => r.product_id)).size !== raw.length) return { error: 'duplicate_membership' }
  const buyersTold = input?.buyers_told === true
  if (enabled && raw.length === 0) return { error: 'no_rules' }
  if (enabled && !buyersTold) return { error: 'buyers_not_told' }

  const running = enabled && prior?.enabled === true ? readRenewalConfig(prior.config).rules : []
  const rules = raw.map(({ product_id, price_cents }) => {
    const before = running.find((r) => r.product_id === product_id)?.prices ?? []
    const prices = before.at(-1)?.price_cents === price_cents
      ? before
      : [...before, { price_cents, since: nowIso }].slice(-MAX_PRICE_HISTORY)
    return { product_id, prices }
  })
  return { config: { buyers_told: buyersTold, rules } }
}

const ENDED = new Set(['cancelled', 'canceled', 'expired', 'ended', 'incomplete_expired'])

/**
 * What to do with one member, from the membership as it reads now.
 * @param {{ live: { status, priceCents, pendingCents, periodStart, endsAtPeriodEnd },
 *   row: { from_cents: number|null, to_cents: number, renews_at: string|null } }} args
 *   from_cents: the price at the CRM's first look; null on that first look.
 * @returns {{ action: 'send'|'done'|'skipped'|'missed'|'wait', code?: string }}
 */
export function decideRenewalPrice({ live, row }) {
  if (ENDED.has(live.status)) return { action: 'skipped', code: 'ended' }
  if ((live.pendingCents ?? live.priceCents) === row.to_cents) return { action: 'done' }
  // Someone else has already changed it: theirs to keep.
  if (live.pendingCents !== null || (row.from_cents !== null && live.priceCents !== row.from_cents)) {
    return { action: 'skipped', code: 'changed_by_hand' }
  }
  if (live.priceCents === null) return { action: 'wait', code: 'no_price' }
  if (row.renews_at && Date.parse(live.periodStart) >= Date.parse(row.renews_at)) return { action: 'missed', code: 'renewed_first' }
  if (live.status === 'incomplete') return { action: 'wait', code: 'not_paid_yet' }
  if (live.endsAtPeriodEnd) return { action: 'wait', code: 'ending' }
  return { action: 'send' }
}

const REASONS = Object.freeze({
  ended: 'the membership ended',
  changed_by_hand: 'the price was already changed by someone',
  withdrawn: 'the price was removed or the automation was switched off first',
  renewed_first: 'it renewed at the old price first',
  ending: 'the membership is set to end',
  not_paid_yet: 'the first payment has not gone through',
  no_price: 'un1t.online shows no price for it',
  unknown: 'un1t.online did not give a clear answer',
  unreadable: 'the membership could not be read',
  SUBSCRIPTION_NOT_ACTIVE: 'the membership is not active, for example a payment is overdue',
  SUBSCRIPTION_ON_HOLD: 'the membership is on hold',
  SUBSCRIPTION_ENDING_AT_PERIOD_END: 'the membership is set to end',
  SUBSCRIPTION_NO_PRICE: 'un1t.online shows no price for it',
  SUBSCRIPTION_NOT_LOCAL: 'un1t.online does not bill this membership itself',
  SUBSCRIPTION_NOT_FOUND: 'un1t.online could not find the membership',
  MEMBERSHIP_PAID_IN_STUDIO: 'the membership is paid in the studio',
  PRICE_CHANGE_ALREADY_OPEN: 'another price change is already waiting',
  RENEWAL_PRICE_CHARGE_DUE: 'the next payment is already being taken',
  RENEWAL_PRICE_UNCHANGED: 'the price is already the same',
  STUDIO_MANAGER_REQUIRED: 'un1t.online only lets a studio manager do this',
})

/** Why a change has not been made, in words staff can act on. */
export const renewalReason = (code) => (code ? REASONS[code] ?? 'un1t.online refused it' : null)
