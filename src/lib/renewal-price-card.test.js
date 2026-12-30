import { describe, it, expect, vi } from 'vitest'

vi.mock('./log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

import { createFakeDb } from '../../tests/helpers/fake-db'
import { loadRenewalPriceCard, renewalLine } from './renewal-price-card'

const LOC = 'a0000000-0000-0000-0000-000000000001'
const row = (over) => ({ location_id: LOC, un1t_subscription_id: 's1', product_id: 'p1', joined_at: '2027-01-03T12:00:00Z', from_cents: 9900, to_cents: 21900, status: 'done', last_code: null, renews_at: '2027-02-03T12:00:00Z', ...over })
const product = (un1t_id, over) => ({ location_id: LOC, un1t_id, title: un1t_id, type: 'recurring', status: 'active', price_cents: 9900, billing_interval: 'month', billing_interval_count: 1, ...over })
const setting = { enabled: true, config: { buyers_told: true, rules: [{ product_id: 'gone', prices: [{ price_cents: 21900, since: '2027-01-01T00:00:00Z' }] }] } }
const db = (source = 'un1t_online', errors) => createFakeDb({
  errors,
  tables: {
    locations: [{ id: LOC, name: 'S', membership_source: source, settings: { un1t_online: { writes_enabled: true } } }],
    un1t_products: [product('p1'), product('q', { billing_interval_count: 3 }), product('pack', { type: 'one_time' }), product('old', { status: 'archived' }), product('gone', { status: 'archived' }), product('far', { location_id: 'a0000000-0000-0000-0000-000000000002' })],
    un1t_renewal_prices: [row()],
    un1t_subscriptions: [{ location_id: LOC, un1t_id: 's1', contact_id: 'c1' }],
    contacts: [{ id: 'c1', first_name: 'Test', last_name: 'Member' }],
  },
})
const load = (d, canSeeNames = true) => loadRenewalPriceCard(d, { locationId: LOC, zone: 'Europe/Dublin', setting, canSeeNames })

describe('loadRenewalPriceCard', () => {
  it('lists this studio\'s recurring memberships, keeping a chosen one no longer sold', async () => {
    const card = await load(db())
    expect(card.memberships.map((m) => [m.id, m.now])).toEqual([['gone', '€99 a month'], ['p1', '€99 a month'], ['q', '€99 every 3 months']])
    expect(card.rules).toEqual([{ product_id: 'gone', price_cents: 21900 }])
    expect(card.recent[0]).toMatchObject({ prices: '€99 → €219', text: 'Done, from 3 Feb', person: { id: 'c1', name: 'Test Member' } })
  })
  it('names nobody to a viewer without Contacts', async () => {
    expect(JSON.stringify(await load(db(), false))).not.toContain('Test Member')
  })
  it('no card elsewhere, and says so when the memberships cannot be read', async () => {
    expect(await load(db('glofox'))).toBeNull()
    expect(await load(db('un1t_online', { un1t_products: { select: { message: 'x' } } }))).toEqual({ unread: true })
  })
})

describe('renewalLine', () => {
  const line = (over, opts) => renewalLine(row(over), 'Europe/Dublin', opts).text
  it('says where each change stands', () => {
    expect(line({ status: 'pending', last_code: 'SUBSCRIPTION_NOT_ACTIVE' })).toBe('Not changed yet: the membership is not active, for example a payment is overdue. Trying again until 3 Feb')
    expect(line({ status: 'pending' })).toBe('Waiting for the next check')
    expect(line({ status: 'pending' }, { on: false })).toBe('Not changed: the automation is off')
    expect(line({ status: 'refused', last_code: 'renewed_first' })).toBe('Not changed: it renewed at the old price first')
    expect(line({ status: 'skipped', last_code: 'changed_by_hand' })).toBe('Left alone: the price was already changed by someone')
    expect(line({ status: 'pending', last_code: 'SOMETHING_NEW' })).toContain('un1t.online refused it')
  })
})
