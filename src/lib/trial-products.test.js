// TRIALPRODUCTS.2 — the Trial products list: the tolerant read, the strict
// write schema, and the catalogue options for each platform.
import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import {
  parseTrialProducts, TrialProductsSchema, trialProductKey, trialProductOptions, loadTrialProducts,
  glofoxPlanDays, trialPlatformOfSource,
} from './trial-products'

const GLOFOX_STUDIO = 'a0000000-0000-4000-8000-000000000001'
const UN1T_STUDIO = 'a0000000-0000-4000-8000-000000000002'
const BARE_STUDIO = 'a0000000-0000-4000-8000-000000000003'

describe('trialProductKey', () => {
  it('is platform, product and plan; an absent, null or blank plan is one key', () => {
    expect(trialProductKey({ platform: 'glofox', product_id: 'm1', plan_code: '17' })).toBe('glofox:m1:17')
    expect(trialProductKey({ platform: 'glofox', product_id: 'm1' })).toBe('glofox:m1:')
    expect(trialProductKey({ platform: 'glofox', product_id: 'm1', plan_code: null })).toBe('glofox:m1:')
    expect(trialProductKey({ platform: 'glofox', product_id: 'm1', plan_code: '  ' })).toBe('glofox:m1:')
  })
})

describe('parseTrialProducts (tolerant read)', () => {
  it('is empty for settings with no list, or a list that is not one', () => {
    expect(parseTrialProducts(null)).toEqual([])
    expect(parseTrialProducts({})).toEqual([])
    expect(parseTrialProducts({ trial_products: 'x' })).toEqual([])
    expect(parseTrialProducts({ trial_products: { platform: 'glofox' } })).toEqual([])
  })

  it('normalises a readable entry', () => {
    expect(parseTrialProducts({ trial_products: [
      { platform: 'glofox', product_id: ' m1 ', plan_code: ' 17 ', days: 14 },
      { platform: 'glofox', product_id: 'm2' },
      { platform: 'un1t_online', product_id: 'p1', plan_code: '' },
    ] })).toEqual([
      { platform: 'glofox', product_id: 'm1', plan_code: '17', days: 14 },
      { platform: 'glofox', product_id: 'm2', plan_code: null, days: null },
      { platform: 'un1t_online', product_id: 'p1', plan_code: null, days: null },
    ])
  })

  it('skips an entry it cannot read and never throws', () => {
    expect(parseTrialProducts({ trial_products: [
      null, 'm1', 7, [],
      { platform: 'mindbody', product_id: 'm1' },
      { platform: 'glofox' },
      { platform: 'glofox', product_id: '   ' },
      { platform: 'glofox', product_id: 42 },
      { platform: 'glofox', product_id: 'ok' },
    ] })).toEqual([{ platform: 'glofox', product_id: 'ok', plan_code: null, days: null }])
  })

  it('reads a days value outside 1..365 as no override, keeping the entry', () => {
    const days = (d) => parseTrialProducts({ trial_products: [{ platform: 'glofox', product_id: 'm1', days: d }] })[0].days
    expect(days(0)).toBeNull()
    expect(days(366)).toBeNull()
    expect(days(1.5)).toBeNull()
    expect(days('14')).toBeNull()
    expect(days(1)).toBe(1)
    expect(days(365)).toBe(365)
  })

  it('keeps a repeated entry once and returns at most 50', () => {
    expect(parseTrialProducts({ trial_products: [
      { platform: 'glofox', product_id: 'm1', days: 7 },
      { platform: 'glofox', product_id: 'm1', plan_code: null, days: 9 },
    ] })).toEqual([{ platform: 'glofox', product_id: 'm1', plan_code: null, days: 7 }])
    const many = Array.from({ length: 60 }, (_, i) => ({ platform: 'glofox', product_id: `m${i}` }))
    expect(parseTrialProducts({ trial_products: many })).toHaveLength(50)
  })

  it('drops a plan code on a un1t.online entry: only a Glofox membership has plans', () => {
    expect(parseTrialProducts({ trial_products: [{ platform: 'un1t_online', product_id: 'p1', plan_code: 'x' }] }))
      .toEqual([{ platform: 'un1t_online', product_id: 'p1', plan_code: null, days: null }])
  })
})

describe('TrialProductsSchema (strict write)', () => {
  const ok = (list) => TrialProductsSchema.safeParse(list)

  it('accepts and normalises a good list', () => {
    const res = ok([
      { platform: 'glofox', product_id: ' m1 ', plan_code: ' 17 ', days: 14 },
      { platform: 'glofox', product_id: 'm2', plan_code: '  ' },
      { platform: 'un1t_online', product_id: 'p1', plan_code: null, days: null },
    ])
    expect(res.success).toBe(true)
    expect(res.data).toEqual([
      { platform: 'glofox', product_id: 'm1', plan_code: '17', days: 14 },
      { platform: 'glofox', product_id: 'm2', plan_code: null, days: null },
      { platform: 'un1t_online', product_id: 'p1', plan_code: null, days: null },
    ])
  })

  it('an empty list is a valid list', () => {
    expect(ok([]).data).toEqual([])
  })

  it('keeps a repeated (platform, product, plan) once, the first', () => {
    const res = ok([
      { platform: 'glofox', product_id: 'm1', days: 7 },
      { platform: 'glofox', product_id: 'm1', plan_code: '', days: 9 },
      { platform: 'glofox', product_id: 'm1', plan_code: '17' },
    ])
    expect(res.data).toEqual([
      { platform: 'glofox', product_id: 'm1', plan_code: null, days: 7 },
      { platform: 'glofox', product_id: 'm1', plan_code: '17', days: null },
    ])
  })

  it('refuses 51 entries and allows 50', () => {
    const list = (n) => Array.from({ length: n }, (_, i) => ({ platform: 'glofox', product_id: `m${i}` }))
    expect(ok(list(50)).success).toBe(true)
    expect(ok(list(51)).success).toBe(false)
  })

  it('refuses days 0, 366, a fraction and text; allows 1 and 365', () => {
    const withDays = (days) => ok([{ platform: 'glofox', product_id: 'm1', days }]).success
    expect(withDays(0)).toBe(false)
    expect(withDays(366)).toBe(false)
    expect(withDays(1.5)).toBe(false)
    expect(withDays('14')).toBe(false)
    expect(withDays(1)).toBe(true)
    expect(withDays(365)).toBe(true)
  })

  it('refuses a platform that is not one of the two, a blank product, an unknown key and a non-list', () => {
    expect(ok([{ platform: 'mindbody', product_id: 'm1' }]).success).toBe(false)
    expect(ok([{ product_id: 'm1' }]).success).toBe(false)
    expect(ok([{ platform: 'glofox', product_id: '  ' }]).success).toBe(false)
    expect(ok([{ platform: 'glofox', product_id: 'm1', name: 'x' }]).success).toBe(false)
    expect(ok({ platform: 'glofox', product_id: 'm1' }).success).toBe(false)
  })

  it('refuses a plan code on a un1t.online product', () => {
    expect(ok([{ platform: 'un1t_online', product_id: 'p1', plan_code: '17' }]).success).toBe(false)
  })
})

describe('trialPlatformOfSource', () => {
  it('maps the membership source to a platform, and anything else to none', () => {
    expect(trialPlatformOfSource('glofox')).toBe('glofox')
    expect(trialPlatformOfSource('un1t_online')).toBe('un1t_online')
    expect(trialPlatformOfSource('un1t')).toBe('un1t_online')
    expect(trialPlatformOfSource('none')).toBeNull()
    expect(trialPlatformOfSource(null)).toBeNull()
  })
})

describe('glofoxPlanDays', () => {
  const plan = (...expiries) => ({ credits: expiries.map((expiry) => ({ active: true, expiry })) })
  it('counts days and weeks exactly', () => {
    expect(glofoxPlanDays(plan({ interval: 'day', interval_count: 10 }))).toBe(10)
    expect(glofoxPlanDays(plan({ interval: 'week', interval_count: 2 }))).toBe(14)
  })
  it('is unknown for a month: a month is not a fixed number of days', () => {
    expect(glofoxPlanDays(plan({ interval: 'month', interval_count: 1 }))).toBeNull()
  })
  it('takes the shortest active line and ignores an inactive one', () => {
    expect(glofoxPlanDays({ credits: [
      { active: true, expiry: { interval: 'week', interval_count: 2 } },
      { active: true, expiry: { interval: 'day', interval_count: 10 } },
      { active: false, expiry: { interval: 'day', interval_count: 1 } },
    ] })).toBe(10)
  })
  it('is unknown for anything it cannot read', () => {
    expect(glofoxPlanDays(null)).toBeNull()
    expect(glofoxPlanDays({ code: 1, price: 99, type: 'time' })).toBeNull()
    expect(glofoxPlanDays({ credits: [] })).toBeNull()
    expect(glofoxPlanDays(plan(null))).toBeNull()
    expect(glofoxPlanDays(plan({ interval: 'fortnight', interval_count: 1 }))).toBeNull()
    expect(glofoxPlanDays(plan({ interval: 'day', interval_count: 0 }))).toBeNull()
    // One line unreadable: unknown, rather than the other line's length.
    expect(glofoxPlanDays(plan({ interval: 'week', interval_count: 1 }, { interval: 'month', interval_count: 1 }))).toBeNull()
  })
})

function seededDb() {
  return createFakeDb({
    tables: {
      locations: [
        { id: GLOFOX_STUDIO, name: 'Glofox studio', membership_source: 'glofox', settings: { trial_products: [{ platform: 'glofox', product_id: 'm-trial', days: 14 }, 'junk'] } },
        { id: UN1T_STUDIO, name: 'Online studio', membership_source: 'un1t_online', settings: {} },
        { id: BARE_STUDIO, name: 'Bare studio', membership_source: 'none', settings: {} },
      ],
      glofox_memberships: [
        {
          glofox_membership_id: 'm-trial', location_id: GLOFOX_STUDIO, name: '2) The Trial', name_clean: 'The Trial', active: true, private: false,
          plans: [
            { code: 1644944026897, price: 39, type: 'num_classes', name: 'Two weeks', credits: [{ active: true, num_sessions: 6, expiry: { interval: 'week', interval_count: 2 } }] },
            { code: '1644944026898', price: 0, type: 'num_classes', name: 'Free week', credits: [{ active: true, expiry: { interval: 'month', interval_count: 1 } }] },
            { price: 5, name: 'No code' },
          ],
        },
        {
          glofox_membership_id: 'm-private', location_id: GLOFOX_STUDIO, name: '1) The Private Trial', name_clean: null, active: false, private: true,
          plans: [{ code: 1756461990251, price: 12.5, type: 'time', name: 'Private plan' }],
        },
        { glofox_membership_id: 'm-old', location_id: GLOFOX_STUDIO, name: 'Retired', name_clean: 'Retired', active: false, private: false, plans: [] },
        { glofox_membership_id: 'm-elsewhere', location_id: UN1T_STUDIO, name: 'Elsewhere', name_clean: 'Elsewhere', active: true, private: false, plans: [] },
      ],
      un1t_products: [
        { location_id: UN1T_STUDIO, un1t_id: 'p-trial', title: 'Starter trial', type: 'one_time', status: 'active', price_cents: 3900, currency: 'eur', raw: { expire_credits_in_days: 30 } },
        { location_id: UN1T_STUDIO, un1t_id: 'p-free', title: 'Free class', type: 'one_time', status: 'active', price_cents: 0, currency: 'eur', raw: { expire_credits_in_days: 0 } },
        { location_id: UN1T_STUDIO, un1t_id: 'p-sub', title: 'A membership', type: 'recurring', status: 'active', price_cents: 12950, currency: 'eur', raw: {} },
        { location_id: UN1T_STUDIO, un1t_id: 'p-old', title: 'Old pack', type: 'one_time', status: 'archived', price_cents: 9000, currency: 'eur', raw: { expire_credits_in_days: 60 } },
        { location_id: GLOFOX_STUDIO, un1t_id: 'p-elsewhere', title: 'Elsewhere', type: 'one_time', status: 'active', price_cents: 100, currency: 'eur', raw: {} },
      ],
    },
  })
}

describe('trialProductOptions', () => {
  it('Glofox: one option per membership and one per plan of it, private ones included, this studio only', async () => {
    const out = await trialProductOptions(seededDb(), { id: GLOFOX_STUDIO })
    expect(out.platform).toBe('glofox')
    expect(out.options).toEqual([
      { product_id: 'm-private', plan_code: null, name: 'The Private Trial', detail: 'All plans', platform_days: null },
      { product_id: 'm-private', plan_code: '1756461990251', name: 'The Private Trial: Private plan', detail: '€12.50', platform_days: null },
      { product_id: 'm-trial', plan_code: null, name: 'The Trial', detail: 'All plans', platform_days: null },
      { product_id: 'm-trial', plan_code: '1644944026898', name: 'The Trial: Free week', detail: 'Free', platform_days: null },
      { product_id: 'm-trial', plan_code: '1644944026897', name: 'The Trial: Two weeks', detail: '€39', platform_days: 14 },
    ])
  })

  it('un1t.online: one option per product that is not archived, with type, price and the credit expiry', async () => {
    const out = await trialProductOptions(seededDb(), UN1T_STUDIO)
    expect(out.platform).toBe('un1t_online')
    expect(out.options).toEqual([
      { product_id: 'p-sub', plan_code: null, name: 'A membership', detail: 'recurring · €129.50', platform_days: null },
      { product_id: 'p-free', plan_code: null, name: 'Free class', detail: 'one time · Free', platform_days: null },
      { product_id: 'p-trial', plan_code: null, name: 'Starter trial', detail: 'one time · €39', platform_days: 30 },
    ])
  })

  it('a studio with no membership platform has no platform and no options', async () => {
    expect(await trialProductOptions(seededDb(), BARE_STUDIO)).toEqual({ platform: null, options: [] })
  })

  it('throws when the membership source or the catalogue cannot be read', async () => {
    const noSource = createFakeDb({ tables: { locations: [] } })
    await expect(trialProductOptions(noSource, GLOFOX_STUDIO)).rejects.toThrow(/membership source/)
    const noCatalogue = createFakeDb({
      tables: { locations: [{ id: GLOFOX_STUDIO, name: 'G', membership_source: 'glofox' }] },
      errors: { glofox_memberships: { select: { message: 'boom' } } },
    })
    await expect(trialProductOptions(noCatalogue, GLOFOX_STUDIO)).rejects.toThrow(/Glofox memberships/)
    await expect(trialProductOptions(seededDb(), null)).rejects.toThrow(TypeError)
  })
})

describe('loadTrialProducts', () => {
  it('returns the saved list, skipping what it cannot read', async () => {
    expect(await loadTrialProducts(seededDb(), GLOFOX_STUDIO)).toEqual([{ platform: 'glofox', product_id: 'm-trial', plan_code: null, days: 14 }])
    expect(await loadTrialProducts(seededDb(), UN1T_STUDIO)).toEqual([])
  })
  it('throws on a read error', async () => {
    const db = createFakeDb({ tables: { locations: [] }, errors: { locations: { select: { message: 'boom' } } } })
    await expect(loadTrialProducts(db, GLOFOX_STUDIO)).rejects.toThrow(/settings could not be read/)
  })
})
