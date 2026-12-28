// src/lib/renewal-price-card.js
//
// RENEWPRICE.1 — what the "Change price after first payment" card shows, read
// on the server: the studio's recurring un1t.online memberships, and the last
// members the automation took up. Finished text only; a name leaves here only
// for a viewer who may read Contacts at the studio.

import { readUn1tWriteSettings } from './un1t-online-settings'
import { readRenewalConfig, currentPrice, renewalReason } from './renewal-price-rules'
import { formatRecordDay } from './record-time'
import { logError } from './log'

const RECENT_MAX = 10
const DAY = Object.freeze({ day: 'numeric', month: 'short' })

const euro = (cents) => (cents === null || cents === undefined ? null : `€${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`)

/** "a month", "every 3 months": how often a product is paid. */
export function perPeriod({ billing_interval: unit, billing_interval_count: count }) {
  if (!unit) return ''
  return count > 1 ? `every ${count} ${unit}s` : `a ${unit}`
}

/** One line saying where a member's change stands. Pure. */
export function renewalLine(row, zone, { on = true } = {}) {
  const renews = formatRecordDay(row.renews_at, zone, DAY)
  const why = renewalReason(row.last_code)
  if (row.status === 'done') return { tone: 'ok', text: renews ? `Done, from ${renews}` : 'Done' }
  if (row.status === 'refused') return { tone: 'error', text: `Not changed: ${why}` }
  if (row.status === 'skipped') return { tone: 'quiet', text: `Left alone: ${why}` }
  if (!on) return { tone: 'quiet', text: 'Not changed: the automation is off' }
  if (!why) return { tone: 'quiet', text: 'Waiting for the next check' }
  return { tone: 'warn', text: `Not changed yet: ${why}. ${renews ? `Trying again until ${renews}` : 'Trying again'}` }
}

/**
 * @returns {Promise<null | { unread: true } | { writesOn: boolean, buyersTold: boolean, rules: object[], memberships: object[], recent: object[], recentUnread: boolean }>}
 *   null: this studio is not on un1t.online, so there is no card.
 */
export async function loadRenewalPriceCard(db, { locationId, zone, setting, canSeeNames }) {
  let studio
  try {
    studio = await readUn1tWriteSettings(db, locationId)
  } catch (err) {
    logError('automations', 'studio settings read failed; the renewal price card is not shown', { code: err?.code ?? null, locationId })
    return { unread: true }
  }
  if (studio.membershipSource !== 'un1t_online') return null

  const [products, recent] = await Promise.all([
    db.from('un1t_products').select('un1t_id, title, status, price_cents, billing_interval, billing_interval_count')
      .eq('location_id', locationId).eq('type', 'recurring').order('title'),
    db.from('un1t_renewal_prices').select('un1t_subscription_id, from_cents, to_cents, status, last_code, renews_at, joined_at')
      .eq('location_id', locationId).order('joined_at', { ascending: false }).limit(RECENT_MAX),
  ])
  if (products.error) {
    logError('automations', 'memberships read failed; the renewal price card is not shown', { code: products.error.code ?? null, locationId })
    return { unread: true }
  }
  if (recent.error) logError('automations', 'recent renewal prices read failed', { code: recent.error.code ?? null, locationId })

  const { buyersTold, rules } = readRenewalConfig(setting?.config)
  const chosen = new Set(rules.map((r) => r.product_id))
  const rows = recent.data ?? []
  const people = canSeeNames && rows.length ? await namesFor(db, locationId, rows) : new Map()
  return {
    writesOn: studio.settings.writesEnabled,
    buyersTold,
    rules: rules.map((r) => ({ product_id: r.product_id, price_cents: currentPrice(r) })),
    memberships: products.data
      .filter((p) => p.status === 'active' || chosen.has(p.un1t_id))
      .map((p) => ({
        id: p.un1t_id,
        title: p.title || 'Untitled membership',
        now: [euro(p.price_cents), perPeriod(p)].filter(Boolean).join(' '),
        period: perPeriod(p),
      })),
    recent: rows.map((r) => ({
      id: r.un1t_subscription_id,
      prices: r.from_cents === null || r.from_cents === r.to_cents ? euro(r.to_cents) : `${euro(r.from_cents)} → ${euro(r.to_cents)}`,
      joined: formatRecordDay(r.joined_at, zone, DAY),
      person: people.get(r.un1t_subscription_id) ?? null,
      ...renewalLine(r, zone, { on: setting?.enabled === true }),
    })),
    recentUnread: Boolean(recent.error),
  }
}

async function namesFor(db, locationId, rows) {
  const { data, error } = await db.from('un1t_subscriptions')
    .select('un1t_id, contacts(id, name, first_name, last_name)')
    .eq('location_id', locationId).in('un1t_id', rows.map((r) => r.un1t_subscription_id))
  if (error) {
    logError('automations', 'renewal price names read failed', { code: error.code ?? null, locationId })
    return new Map()
  }
  return new Map(data.filter((s) => s.contacts).map((s) => [s.un1t_id, { id: s.contacts.id, name: [s.contacts.first_name, s.contacts.last_name].filter(Boolean).join(' ') || s.contacts.name || 'Member' }]))
}
