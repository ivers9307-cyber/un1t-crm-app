// TRIALPRODUCTS.2 — /api/locations/[id]/trial-products: the studio's Trial
// products list. Any member reads; only an owner or master AT the studio
// writes; an entry must be on the studio's own platform and, when new, in its
// own catalogue; the settings jsonb is merged, never clobbered.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'

vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual('@/lib/auth')
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))

import { GET, PUT } from './route'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'

const LOC = 'a0000000-0000-4000-8000-000000000001'
const OTHER = 'a0000000-0000-4000-8000-000000000002'

beforeEach(() => vi.clearAllMocks())

const props = { params: { id: LOC } }
const url = `http://x/api/locations/${LOC}/trial-products`
const getReq = () => new Request(url)
const putReq = (body) => new Request(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

const owner = {
  id: 'u', role: 'owner', profileRole: 'owner', isMaster: false,
  activeLocation: { id: LOC }, locations: [{ id: LOC }], rolesByLocation: { [LOC]: 'owner' },
}
const withRole = (role) => ({ ...owner, role, profileRole: role, rolesByLocation: { [LOC]: role } })
const outsider = { ...owner, locations: [{ id: OTHER }], rolesByLocation: { [OTHER]: 'owner' }, activeLocation: { id: OTHER } }

const GLOFOX_CATALOGUE = [
  {
    glofox_membership_id: 'm-trial', location_id: LOC, name: '1) The Trial', name_clean: 'The Trial', active: true, private: false,
    plans: [{ code: 17, price: 39, type: 'num_classes', name: 'Two weeks', credits: [{ active: true, expiry: { interval: 'week', interval_count: 2 } }] }],
  },
  // Another studio's membership: never offered here, never accepted here.
  { glofox_membership_id: 'm-elsewhere', location_id: OTHER, name: 'Elsewhere', name_clean: 'Elsewhere', active: true, private: false, plans: [] },
]
const UN1T_CATALOGUE = [
  { location_id: LOC, un1t_id: 'p-trial', title: 'Starter trial', type: 'one_time', status: 'active', price_cents: 3900, currency: 'eur', raw: { expire_credits_in_days: 30 } },
]

function seed({ source = 'glofox', settings = {}, errors = {} } = {}) {
  const db = createFakeDb({
    tables: {
      locations: [
        { id: LOC, name: 'Here', membership_source: source, settings },
        { id: OTHER, name: 'There', membership_source: 'glofox', settings: {} },
      ],
      glofox_memberships: GLOFOX_CATALOGUE,
      un1t_products: UN1T_CATALOGUE,
    },
    errors,
  })
  createServerClient.mockReturnValue(db)
  return db
}
const stored = (db) => db.tables.locations.find((l) => l.id === LOC).settings
const wrote = (db) => db.calls.some((c) => c.table === 'locations' && c.op === 'update')

const TRIAL = { platform: 'glofox', product_id: 'm-trial', plan_code: null, days: null }

describe('GET', () => {
  it('a member reads the platform, the saved list and the options; can_edit false for staff', async () => {
    getCurrentUser.mockResolvedValue(withRole('staff'))
    seed({ settings: { trial_products: [{ platform: 'glofox', product_id: 'm-trial', days: 14 }, 'junk'] } })
    const res = await GET(getReq(), props)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      success: true,
      data: {
        platform: 'glofox',
        products: [{ platform: 'glofox', product_id: 'm-trial', plan_code: null, days: 14 }],
        options: [
          { product_id: 'm-trial', plan_code: null, name: 'The Trial', detail: 'All plans', platform_days: null },
          { product_id: 'm-trial', plan_code: '17', name: 'The Trial: Two weeks', detail: '€39', platform_days: 14 },
        ],
        can_edit: false,
      },
    })
  })

  it('an owner can edit; a un1t.online studio lists its products', async () => {
    getCurrentUser.mockResolvedValue(owner)
    seed({ source: 'un1t_online' })
    const body = await (await GET(getReq(), props)).json()
    expect(body.data).toEqual({
      platform: 'un1t_online',
      products: [],
      options: [{ product_id: 'p-trial', plan_code: null, name: 'Starter trial', detail: 'one time · €39', platform_days: 30 }],
      can_edit: true,
    })
  })

  it('a studio with no membership platform answers a null platform and no options', async () => {
    getCurrentUser.mockResolvedValue(owner)
    seed({ source: 'none' })
    const body = await (await GET(getReq(), props)).json()
    expect(body.data).toMatchObject({ platform: null, options: [], products: [] })
  })

  it('a saved entry whose product has left the catalogue is still returned (the card marks it)', async () => {
    getCurrentUser.mockResolvedValue(owner)
    seed({ settings: { trial_products: [{ platform: 'glofox', product_id: 'm-gone' }] } })
    const body = await (await GET(getReq(), props)).json()
    expect(body.data.products).toEqual([{ platform: 'glofox', product_id: 'm-gone', plan_code: null, days: null }])
    expect(body.data.options.some((o) => o.product_id === 'm-gone')).toBe(false)
  })

  it('a non-member is refused with 404', async () => {
    getCurrentUser.mockResolvedValue(outsider)
    seed()
    const res = await GET(getReq(), props)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ success: false, error: 'Not found' })
  })

  it('401 signed out', async () => {
    getCurrentUser.mockResolvedValue(null)
    seed()
    expect((await GET(getReq(), props)).status).toBe(401)
  })

  it('500 when the catalogue cannot be read', async () => {
    getCurrentUser.mockResolvedValue(owner)
    seed({ errors: { glofox_memberships: { select: { message: 'boom' } } } })
    const res = await GET(getReq(), props)
    expect(res.status).toBe(500)
    expect((await res.json()).success).toBe(false)
  })
})

describe('PUT', () => {
  it('a non-member is refused with 404 before the body, nothing written', async () => {
    getCurrentUser.mockResolvedValue(outsider)
    const db = seed()
    expect((await PUT(putReq({ products: [TRIAL] }), props)).status).toBe(404)
    expect(wrote(db)).toBe(false)
  })

  it('a manager is refused with 403, nothing written', async () => {
    getCurrentUser.mockResolvedValue(withRole('manager'))
    const db = seed()
    const res = await PUT(putReq({ products: [TRIAL] }), props)
    expect(res.status).toBe(403)
    expect(wrote(db)).toBe(false)
  })

  it('an owner replaces the list, normalised and de-duplicated, keeping sibling settings', async () => {
    getCurrentUser.mockResolvedValue(owner)
    const db = seed({ settings: { glofox: { branch_id: 'x' }, trial_products: [{ platform: 'glofox', product_id: 'm-trial' }] } })
    const res = await PUT(putReq({ products: [
      { platform: 'glofox', product_id: 'm-trial', plan_code: ' 17 ', days: 10 },
      { platform: 'glofox', product_id: 'm-trial', plan_code: '17', days: 20 },
    ] }), props)
    expect(res.status).toBe(200)
    const want = [{ platform: 'glofox', product_id: 'm-trial', plan_code: '17', days: 10 }]
    const body = await res.json()
    expect(body.data.products).toEqual(want)
    expect(body.data.platform).toBe('glofox')
    expect(body.data.can_edit).toBe(true)
    expect(body.data.options).toHaveLength(2)
    expect(stored(db)).toEqual({ glofox: { branch_id: 'x' }, trial_products: want })
  })

  it('an empty list clears the setting', async () => {
    getCurrentUser.mockResolvedValue(owner)
    const db = seed({ settings: { trial_products: [TRIAL] } })
    expect((await PUT(putReq({ products: [] }), props)).status).toBe(200)
    expect(stored(db)).toEqual({ trial_products: [] })
  })

  it('a master may write', async () => {
    getCurrentUser.mockResolvedValue({ ...owner, role: 'master', profileRole: 'master', isMaster: true })
    const db = seed()
    expect((await PUT(putReq({ products: [TRIAL] }), props)).status).toBe(200)
    expect(stored(db).trial_products).toEqual([TRIAL])
  })

  it('400 on a body the schema refuses, nothing written', async () => {
    getCurrentUser.mockResolvedValue(owner)
    const db = seed()
    const bad = [
      {},
      { products: 'x' },
      { products: [{ platform: 'glofox', product_id: 'm-trial', days: 0 }] },
      { products: [{ platform: 'glofox', product_id: 'm-trial', days: 366 }] },
      { products: [{ platform: 'mindbody', product_id: 'm-trial' }] },
      { products: Array.from({ length: 51 }, (_, i) => ({ platform: 'glofox', product_id: `m${i}` })) },
    ]
    for (const body of bad) {
      const res = await PUT(putReq(body), props)
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('Invalid request body')
    }
    expect(wrote(db)).toBe(false)
  })

  it("400 for an entry on the other platform: those are not this studio's products", async () => {
    getCurrentUser.mockResolvedValue(owner)
    const db = seed()
    const res = await PUT(putReq({ products: [TRIAL, { platform: 'un1t_online', product_id: 'p-trial' }] }), props)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ success: false, error: "Those are not this studio's products." })
    expect(wrote(db)).toBe(false)
  })

  it('400 for any entry at a studio with no membership platform', async () => {
    getCurrentUser.mockResolvedValue(owner)
    const db = seed({ source: 'none' })
    const res = await PUT(putReq({ products: [TRIAL] }), props)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("Those are not this studio's products.")
    expect(wrote(db)).toBe(false)
  })

  it("400 for a new id that is not in this studio's catalogue: another studio's, an unknown plan, an invented one", async () => {
    getCurrentUser.mockResolvedValue(owner)
    const db = seed()
    for (const entry of [
      { platform: 'glofox', product_id: 'm-elsewhere' },
      { platform: 'glofox', product_id: 'm-trial', plan_code: '99' },
      { platform: 'glofox', product_id: 'made-up' },
    ]) {
      const res = await PUT(putReq({ products: [TRIAL, entry] }), props)
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe("Those are not this studio's products.")
    }
    expect(wrote(db)).toBe(false)
  })

  it('an id already on the saved list may stay after it has left the catalogue, with new days, and may be removed', async () => {
    getCurrentUser.mockResolvedValue(owner)
    const gone = { platform: 'glofox', product_id: 'm-gone', plan_code: null, days: null }
    const db = seed({ settings: { trial_products: [gone] } })
    const kept = await PUT(putReq({ products: [{ ...gone, days: 7 }, TRIAL] }), props)
    expect(kept.status).toBe(200)
    expect(stored(db).trial_products).toEqual([{ ...gone, days: 7 }, TRIAL])
    const removed = await PUT(putReq({ products: [TRIAL] }), props)
    expect(removed.status).toBe(200)
    expect(stored(db).trial_products).toEqual([TRIAL])
    // Once removed it is a new id again, and it is not in the catalogue.
    expect((await PUT(putReq({ products: [gone] }), props)).status).toBe(400)
  })

  it('500 and nothing written when the catalogue cannot be read', async () => {
    getCurrentUser.mockResolvedValue(owner)
    const db = seed({ errors: { glofox_memberships: { select: { message: 'boom' } } } })
    expect((await PUT(putReq({ products: [TRIAL] }), props)).status).toBe(500)
    expect(wrote(db)).toBe(false)
  })
})
