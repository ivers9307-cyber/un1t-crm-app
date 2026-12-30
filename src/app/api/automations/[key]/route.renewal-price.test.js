// RENEWPRICE.1 — PUT /api/automations/renewal_price.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/auth', async () => {
  const { hasRoleAtLocation, hasRoleAtAnyLocation } = await import('@/lib/role-at-location')
  return { getCurrentUser: vi.fn(), assertLocationAccess: vi.fn(() => null), hasRoleAtLocation, hasRoleAtAnyLocation }
})
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/screen-doorbell', () => ({ ringScreens: vi.fn() }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logInfo: vi.fn(), logError: vi.fn() }))

import { createFakeDb } from '../../../../../tests/helpers/fake-db'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { PUT } from './route.js'

const LOC = 'a0000000-0000-0000-0000-000000000001'
const OTHER = 'a0000000-0000-0000-0000-000000000002'
let db
const setup = ({ role = 'manager', source = 'un1t_online', prior = [], errors } = {}) => {
  getCurrentUser.mockResolvedValue({ id: 'c0000000-0000-0000-0000-000000000001', role, rolesByLocation: { [LOC]: role } })
  db = createFakeDb({
    errors,
    tables: {
      locations: [{ id: LOC, membership_source: source }],
      location_automations: prior,
      un1t_products: [
        { location_id: LOC, un1t_id: 'p1', type: 'recurring' }, { location_id: LOC, un1t_id: 'pack', type: 'one_time' },
        { location_id: OTHER, un1t_id: 'theirs', type: 'recurring' },
      ],
    },
  })
  createServerClient.mockReturnValue(db)
}
const put = async (over = {}, product_id = 'p1') => {
  const body = { location_id: LOC, enabled: true, config: { buyers_told: true, rules: [{ product_id, price_cents: 21900 }] }, ...over }
  const res = await PUT({ json: async () => body }, { params: Promise.resolve({ key: 'renewal_price' }) })
  return { status: res.status, ...(await res.json()) }
}
beforeEach(() => vi.clearAllMocks())

describe('PUT renewal_price', () => {
  it('a manager saves it, stamped by the server', async () => {
    setup()
    expect(await put()).toMatchObject({ status: 200, success: true })
    const { config, enabled } = db.tables.location_automations[0]
    expect(enabled).toBe(true)
    expect(config.rules[0].prices).toEqual([{ price_cents: 21900, since: expect.any(String) }])
    expect(Date.now() - Date.parse(config.rules[0].prices[0].since)).toBeLessThan(60_000)
  })
  it.each(['head_coach', 'staff'])('a %s cannot', async (role) => {
    setup({ role })
    expect((await put()).status).toBe(403)
    expect(db.tables.location_automations).toEqual([])
  })
  it.each([['another studio\'s membership', 'theirs'], ['a class pack', 'pack']])('refuses %s', async (_n, id) => {
    setup()
    expect(await put({}, id)).toMatchObject({ status: 400, error: 'unknown_membership' })
    expect(db.tables.location_automations).toEqual([])
  })
  it('refuses switching on without the tick, and any studio not on un1t.online', async () => {
    setup()
    expect(await put({ config: { rules: [{ product_id: 'p1', price_cents: 21900 }] } })).toMatchObject({ status: 400, error: 'buyers_not_told' })
    setup({ source: 'glofox' })
    expect(await put()).toMatchObject({ status: 400, error: 'not_available' })
  })
  it('writes nothing when the old settings cannot be read', async () => {
    setup({ errors: { location_automations: { select: { message: 'x' } } } })
    expect(await put()).toMatchObject({ status: 500, error: 'read_failed' })
    expect(db.tables.location_automations).toEqual([])
  })
})
