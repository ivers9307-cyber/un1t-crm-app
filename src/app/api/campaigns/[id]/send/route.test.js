// INTEG-C3 — per-location wallet gate on the campaign send route,
// beside (composing with, never replacing) the SAAS4-M2 org email
// hard cap.
//
// Contract pinned here:
//   (a) UNPINNED location (the real checkSpend against a stub db with
//       no active tier pinning) — the campaign queues exactly as
//       before enforcement existed.
//   (b) Pinned + allowance exhausted + wallet empty — 422
//       code 'wallet_empty', campaign NOT queued (marketing pauses).
//   (c) A thrown wallet check FAILS OPEN — the campaign still queues.
//   Plus: the org hard cap still refuses independently (composition).

import { describe, it, expect, vi, beforeEach } from 'vitest'

let tables = {}
let updates = []
// MCPEMAIL.1 — the send route's update is now a compare-and-set that selects
// the touched ids; a write answers the row it touched unless a test says not.
let updateRows = [{ id: 'camp-1' }]
const fakeDb = {
  from: (table) => {
    const rows = tables[table] ?? []
    const state = { op: 'select' }
    const b = {}
    for (const m of ['eq', 'neq', 'in', 'gte', 'lt', 'gt', 'order', 'limit', 'or', 'is']) b[m] = () => b
    b.select = () => b
    b.update = (patch) => { state.op = 'update'; state.patch = patch; return b }
    b.single = () => Promise.resolve({ data: rows[0] ?? null, error: rows[0] ? null : { message: 'not found' } })
    b.maybeSingle = () => Promise.resolve({ data: rows[0] ?? null, error: null })
    b.then = (resolve, reject) => {
      if (state.op === 'update') {
        updates.push({ table, patch: state.patch })
        return Promise.resolve({ data: updateRows, error: null }).then(resolve, reject)
      }
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject)
    }
    return b
  },
}

vi.mock('@/lib/supabase', () => ({ createServerClient: () => fakeDb }))
vi.mock('@/lib/auth', () => ({
  getCurrentUser: vi.fn(async () => ({ id: 'user-1' })),
  assertLocationAccessOr404: vi.fn(() => null),
}))
vi.mock('@/lib/usage-caps', () => ({
  getEmailCapStatus: vi.fn(async () => ({ capped: false })),
}))
vi.mock('@/lib/permissions', () => ({ hasPermissionForLocation: vi.fn(() => true) }))
vi.mock('@/lib/wallet-enforcement', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, checkSpend: vi.fn(actual.checkSpend) }
})

import { POST } from './route.js'
import { getEmailCapStatus } from '@/lib/usage-caps'
import { checkSpend, clearBillingStateCache } from '@/lib/wallet-enforcement'
import { hasPermissionForLocation } from '@/lib/permissions'

const props = { params: Promise.resolve({ id: 'camp-1' }) }
const CAMPAIGN = {
  id: 'camp-1', location_id: 'loc-1', status: 'draft', name: 'July promo',
  // COMMSFIX.D.2e — the route now requires a real subject + body to queue.
  subject: 'July promo', html_content: '<html><body>Hi</body></html>',
}

beforeEach(() => {
  vi.clearAllMocks()
  clearBillingStateCache()
  updates = []
  updateRows = [{ id: 'camp-1' }]
  tables = { campaigns: [CAMPAIGN], location_plans: [] }
})

describe('POST /api/campaigns/[id]/send — wallet gate', () => {
  it('(a) unpinned location queues exactly as before (real checkSpend, no tier pinning)', async () => {
    const res = await POST({}, props)
    const body = await res.json()

    expect(checkSpend).toHaveBeenCalledWith(fakeDb, 'loc-1', 'email_send', 'marketing')
    await expect(checkSpend.mock.results[0].value).resolves.toEqual({ allow: true, reason: 'unpinned' })
    expect(body).toMatchObject({ success: true, queued: true })
    expect(updates).toEqual([{ table: 'campaigns', patch: expect.objectContaining({ status: 'queued' }) }])
  })

  it('(b) pinned + empty wallet → 422 wallet_empty, campaign NOT queued', async () => {
    checkSpend.mockResolvedValueOnce({ allow: false, reason: 'wallet_empty' })
    const res = await POST({}, props)
    const body = await res.json()

    expect(res.status).toBe(422)
    expect(body).toMatchObject({ success: false, code: 'wallet_empty' })
    expect(body.error).toMatch(/wallet/i)
    expect(updates).toEqual([])
  })

  it('(c) a thrown wallet check FAILS OPEN — the campaign still queues', async () => {
    checkSpend.mockRejectedValueOnce(new Error('billing infra down'))
    const res = await POST({}, props)
    const body = await res.json()

    expect(body).toMatchObject({ success: true, queued: true })
    expect(updates).toHaveLength(1)
  })

  it('composes with the org hard cap: the cap refuses first, independently of the wallet', async () => {

    getEmailCapStatus.mockResolvedValueOnce({ capped: true, capSends: 1000, monthSends: 1000 })
    const res = await POST({}, props)
    const body = await res.json()

    expect(res.status).toBe(422)
    expect(body.code).toBe('email_hard_cap')
    expect(checkSpend).not.toHaveBeenCalled()
    expect(updates).toEqual([])
  })
})

// COMMSFIX.D.2e — the last backstop before a broadcast. A campaign whose body
// or subject is empty must never reach 'queued': Postmark permanently rejects
// HtmlBody null, so the entire audience records as bounced. Audit 2026-08-09
// composer-ux, CONFIRMED high.
describe('POST /api/campaigns/[id]/send — refuses a bodyless campaign', () => {
  it.each([null, '', '   '])('refuses html_content %p', async (html_content) => {
    tables.campaigns = [{ ...CAMPAIGN, html_content }]
    const res = await POST({}, props)
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toMatch(/body|content/i)
    expect(updates).toEqual([])
  })

  it.each([null, '', '   '])('refuses subject %p', async (subject) => {
    tables.campaigns = [{ ...CAMPAIGN, subject }]
    const res = await POST({}, props)
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toMatch(/subject/i)
    expect(updates).toEqual([])
  })
})

// COMMSFIX.D.5 — the REAL send was the weakest gate of the three email entry
// points: getCurrentUser + location access only, while send-test requires
// ADMIN_ROLES and the composer's email-draft requires hasPermission('email').
// A user with location access but no email permission could POST this endpoint
// and broadcast to the full audience. Audit 2026-08-09 composer-ux.
describe('POST /api/campaigns/[id]/send — requires the email permission', () => {
  it('403s a user without the email permission, and queues nothing', async () => {
    hasPermissionForLocation.mockReturnValueOnce(false)
    const res = await POST({}, props)
    const body = await res.json()

    expect(res.status).toBe(403)
    expect(body.error).toMatch(/email/i)
    expect(updates).toEqual([])
  })

  it('checks the permission against the CAMPAIGN location, not the active one', async () => {
    await POST({}, props)
    expect(hasPermissionForLocation).toHaveBeenCalledWith(expect.anything(), 'loc-1', 'email')
  })

  it('queues for a user who has it', async () => {
    const res = await POST({}, props)
    const body = await res.json()
    expect(body).toMatchObject({ success: true, queued: true })
  })
})

// MCPEMAIL.1 — the send route's flip to 'queued' is a compare-and-set on the
// releasable statuses (src/lib/campaign-release.js). A campaign the cron moved
// since the route read it answers the schedule route's 409, with its status
// as it is now, instead of being re-queued.
describe('POST /api/campaigns/[id]/send — compare-and-set', () => {
  it('409 STATUS_CHANGED with the current status when the update touches no row', async () => {
    updateRows = []
    tables.campaigns = [CAMPAIGN]
    const res = await POST({}, props)
    const body = await res.json()

    expect(res.status).toBe(409)
    expect(body).toEqual({ success: false, error: "The campaign's status changed; reload.", data: { status: 'draft' } })
  })
})

// TPLLOCK.1 — an email made from an approved template, past its own date.
describe('a template email past its date', () => {
  const mark = { v: 1, id: 'last-call', ends_at: '2026-01-05T22:00:00.000Z', fields: {} }
  const press = async (body) => {
    const res = await POST(new Request('http://test.local', { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) }), props)
    return { status: res.status, body: await res.json() }
  }
  beforeEach(() => {
    tables = { campaigns: [{ ...CAMPAIGN, brand_template: mark }], location_plans: [], locations: [{ id: 'loc-1', timezone: 'Europe/Dublin' }] }
  })
  it('asks first, and queues nothing', async () => {
    const r = await press()
    expect(r).toMatchObject({ status: 409, body: { success: false, code: 'template_date' } })
    expect(r.body.error).toMatch(/22:00 on 5 January/)
    expect(updates).toEqual([])
  })
  it('sends once the person says yes', async () => {
    expect((await press({ confirm_template_date: true })).status).toBe(200)
    expect(updates).toHaveLength(1)
    expect((await press({ confirm_template_date: 'yes' })).status).toBe(409)
  })
})
