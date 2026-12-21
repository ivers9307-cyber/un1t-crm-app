// APPROVALSQ.4 — who may decide a host event. The route must agree with the
// approvals provider's visibility rule (src/lib/approvals/providers/host-events.js):
// master, owner or manager by the global role OR by the role held at the
// viewer's active studio. Nothing wider, nothing narrower.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({ user: null, updates: [], updateError: null, event: null, host: null }))
vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn(async () => mocks.user) }))
vi.mock('@/lib/hosts', () => ({
  loadHostForOrg: vi.fn(async (_db, id, orgId) => (orgId === 'org-1' ? { id, name: 'Host', organization_id: orgId, ...(mocks.host || {}) } : null)),
}))
vi.mock('@/lib/host-notifications', () => ({ notifyHostEventReviewed: vi.fn(async () => {}) }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn() }))
vi.mock('@/lib/supabase', () => ({
  createServerClient: () => ({
    from: () => {
      const chain = {
        select: () => chain, eq: () => chain,
        // PUBLISHCHECK.1 — an event that can take a booking, unless a test says otherwise.
        maybeSingle: async () => ({
          data: {
            id: 'ev-1', host_id: 'h1', status: 'pending_review', name: 'Ev', slug: 'ev', location_id: 'loc-a',
            kind: 'workshop', race_date: '2099-06-05', allowed_team_sizes: [1], non_member_fee_cents: 0,
            waves: [{ start_time: '10:00:00' }], locations: { timezone: 'Europe/Dublin' },
            ...(mocks.event || {}),
          },
          error: null,
        }),
        update: (patch) => { mocks.updates.push(patch); return chain },
        then: (resolve) => resolve(mocks.updateError ? { data: null, error: mocks.updateError } : { data: [{ id: 'ev-1' }], error: null }),
      }
      return chain
    },
  }),
}))

import { POST } from './route'

const req = (body) => new Request('http://x/api/events/ev-1/review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const ctx = { params: Promise.resolve({ id: 'ev-1' }) }
const base = { id: 'u1', activeOrganization: { id: 'org-1' }, activeLocation: { id: 'loc-a', organization_id: 'org-1' } }
const as = (over) => { mocks.user = { ...base, ...over } }

beforeEach(() => { mocks.user = null; mocks.updates.length = 0; mocks.updateError = null; mocks.event = null; mocks.host = null })

describe('POST /api/events/[id]/review: who may decide', () => {
  it('401 without a user', async () => {
    expect((await POST(req({ action: 'approve' }), ctx)).status).toBe(401)
  })

  it.each([['master'], ['owner'], ['manager']])('allows a global %s', async (role) => {
    as({ role, rolesByLocation: {} })
    const res = await POST(req({ action: 'approve' }), ctx)
    expect(res.status).toBe(200)
    expect(mocks.updates).toHaveLength(1)
  })

  it('allows someone who is manager at the active studio by per-location role', async () => {
    as({ role: 'staff', rolesByLocation: { 'loc-a': 'manager' } })
    expect((await POST(req({ action: 'approve' }), ctx)).status).toBe(200)
  })

  it('allows an owner at the active studio by per-location role', async () => {
    as({ role: 'staff', rolesByLocation: { 'loc-a': 'owner' } })
    expect((await POST(req({ action: 'reject', reason: 'No' }), ctx)).status).toBe(200)
  })

  it('still refuses a manager at a different studio (not the active one)', async () => {
    as({ role: 'staff', rolesByLocation: { 'loc-a': 'staff', 'loc-b': 'manager' } })
    const res = await POST(req({ action: 'approve' }), ctx)
    expect(res.status).toBe(403)
    expect(mocks.updates).toHaveLength(0)
  })

  it('still refuses plain staff and head coaches', async () => {
    for (const role of ['staff', 'head_coach']) {
      as({ role, rolesByLocation: { 'loc-a': role } })
      expect((await POST(req({ action: 'approve' }), ctx)).status).toBe(403)
    }
    expect(mocks.updates).toHaveLength(0)
  })

  it('still scopes to the caller organisation', async () => {
    as({ role: 'manager', activeOrganization: { id: 'org-2' }, activeLocation: { id: 'loc-a', organization_id: 'org-2' } })
    expect((await POST(req({ action: 'approve' }), ctx)).status).toBe(404)
  })
})

// PUBLISHCHECK.1 — an approval puts the event on sale, so it is judged first.
describe('POST /api/events/[id]/review: publish checks', () => {
  beforeEach(() => as({ role: 'manager', rolesByLocation: {} }))

  it('approves an event dated in the past (the clock never stops staff), with a warning', async () => {
    mocks.event = { race_date: '2020-01-05' }
    const res = await POST(req({ action: 'approve' }), ctx)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.warnings.map((w) => w.code)).toEqual(['date_passed'])
    expect(mocks.updates).toEqual([expect.objectContaining({ status: 'published' })])
  })

  it('refuses to approve an event with no session: 409, the reasons in the error itself, nothing written', async () => {
    mocks.event = { waves: [] }
    const res = await POST(req({ action: 'approve' }), ctx)
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body).toMatchObject({ success: false, code: 'publish_blocked' })
    expect(body.issues.map((i) => i.code)).toEqual(['no_sessions'])
    expect(body.error).toBe('This event cannot go on sale yet: Add at least one session with a start time.')
    expect(mocks.updates).toHaveLength(0)
  })

  it('refuses to approve a paid event whose host cannot take card payments, in staff words', async () => {
    mocks.event = { non_member_fee_cents: 2500 }
    mocks.host = { payment_provider: 'stripe_connect', stripe_connected_account_id: 'acct_test', charges_enabled: false }
    const res = await POST(req({ action: 'approve' }), ctx)
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.issues).toEqual([expect.objectContaining({ code: 'stripe_not_ready' })])
    expect(body.issues[0].message).toMatch(/The host/)
    expect(mocks.updates).toHaveLength(0)
  })

  it('approves the same paid event once the host can take charges, and a free one regardless', async () => {
    mocks.event = { non_member_fee_cents: 2500 }
    mocks.host = { payment_provider: 'stripe_connect', stripe_connected_account_id: 'acct_test', charges_enabled: true }
    expect((await POST(req({ action: 'approve' }), ctx)).status).toBe(200)
    mocks.event = null
    mocks.host = { payment_provider: 'stripe_connect', stripe_connected_account_id: null, charges_enabled: false }
    expect((await POST(req({ action: 'approve' }), ctx)).status).toBe(200)
    expect(mocks.updates).toHaveLength(2)
  })

  it('a rejection is never judged', async () => {
    mocks.event = { race_date: '2020-01-05' }
    const res = await POST(req({ action: 'reject', reason: 'Wrong date' }), ctx)
    expect(res.status).toBe(200)
    expect(mocks.updates).toEqual([expect.objectContaining({ status: 'rejected' })])
  })
})

// ROUTEWRAP.R8 — no database text in an answer.
describe('POST /api/events/[id]/review: a failed write', () => {
  it('answers a fixed 500', async () => {
    as({ role: 'owner', rolesByLocation: {} })
    mocks.updateError = { message: 'new row for relation "race_events" violates check constraint' }
    const res = await POST(req({ action: 'approve' }), ctx)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ success: false, error: 'Could not save the review. Try again.' })
  })
})
