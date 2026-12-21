// FEEBACKFILL.1 — POST /api/hosts/[id]/backfill-stripe-fees
//
// Organisation admins only, org-scoped (a host in another organisation is
// 404), dry by default; ?dry=0 is the only way to a write. The Stripe work is
// the lib's (stripe-fee-backfill.test.js), mocked here.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/auth', () => ({ getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/hosts', async (orig) => ({ ...(await orig()), loadHostForOrg: vi.fn() }))
vi.mock('@/lib/stripe-fee-backfill', () => ({ backfillStripeProcessingFees: vi.fn(), FEE_BACKFILL_PAGE_MAX: 100 }))
vi.mock('@/lib/log', () => ({ logInfo: vi.fn(), logError: vi.fn() }))

import { POST } from './route.js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { loadHostForOrg } from '@/lib/hosts'
import { backfillStripeProcessingFees } from '@/lib/stripe-fee-backfill'
import { logInfo } from '@/lib/log'

const HOST_ID = 'h-1'
const ORG_ID = 'org-1'
const AFTER = '00000000-0000-4000-8000-000000000009'
// An org admin of ORG_ID whose own role at the active studio is staff.
const ORG_ADMIN = { id: 'u-1', role: 'staff', orgAdminOrgIds: [ORG_ID], activeOrganization: { id: ORG_ID } }
const HOST = { id: HOST_ID, stripe_connected_account_id: 'acct_host' }
const SUMMARY = { dry: true, outstanding: 0, scanned: 0, readable: 0, written: 0, unreadable: 0, amount_total_cents: 0, fee_total_cents: 0, unreadable_ids: [], next_after: null, done: true }

const req = (qs = '') => new Request(`http://localhost/api/hosts/${HOST_ID}/backfill-stripe-fees${qs}`, { method: 'POST' })
const props = { params: Promise.resolve({ id: HOST_ID }) }

beforeEach(() => {
  vi.clearAllMocks()
  createServerClient.mockReturnValue({})
  loadHostForOrg.mockResolvedValue(HOST)
  backfillStripeProcessingFees.mockResolvedValue(SUMMARY)
})

describe('POST /api/hosts/[id]/backfill-stripe-fees', () => {
  it('401s with no session', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await POST(req(), props)).status).toBe(401)
    expect(backfillStripeProcessingFees).not.toHaveBeenCalled()
  })

  it('403s staff, a manager and a studio owner with no org_admin grant', async () => {
    for (const role of ['staff', 'manager', 'owner']) {
      getCurrentUser.mockResolvedValue({ role, orgAdminOrgIds: [], activeOrganization: { id: ORG_ID } })
      expect((await POST(req('?dry=0'), props)).status).toBe(403)
    }
    expect(loadHostForOrg).not.toHaveBeenCalled()
    expect(backfillStripeProcessingFees).not.toHaveBeenCalled()
  })

  it('404s a host in another organisation', async () => {
    getCurrentUser.mockResolvedValue(ORG_ADMIN)
    loadHostForOrg.mockResolvedValue(null)
    expect((await POST(req('?dry=0'), props)).status).toBe(404)
    expect(loadHostForOrg).toHaveBeenCalledWith({}, HOST_ID, ORG_ID)
    expect(backfillStripeProcessingFees).not.toHaveBeenCalled()
  })

  it('is a dry run unless dry=0 is passed exactly', async () => {
    getCurrentUser.mockResolvedValue(ORG_ADMIN)
    for (const qs of ['', '?dry=1', '?dry=false', '?dry=']) {
      await POST(req(qs), props)
      expect(backfillStripeProcessingFees.mock.calls.at(-1)[1].dry).toBe(true)
    }
    const res = await POST(req('?dry=0'), props)
    expect(backfillStripeProcessingFees.mock.calls.at(-1)[1]).toMatchObject({ dry: false, host: HOST })
    expect(await res.json()).toEqual({ success: true, data: SUMMARY })
  })

  it('passes the cursor and caps the page', async () => {
    getCurrentUser.mockResolvedValue(ORG_ADMIN)
    await POST(req(`?after=${AFTER}&limit=5000`), props)
    expect(backfillStripeProcessingFees.mock.calls.at(-1)[1]).toMatchObject({ after: AFTER, limit: 100 })
    await POST(req('?limit=25'), props)
    expect(backfillStripeProcessingFees.mock.calls.at(-1)[1]).toMatchObject({ after: null, limit: 25 })
  })

  it('400s a cursor that is not an id', async () => {
    getCurrentUser.mockResolvedValue(ORG_ADMIN)
    expect((await POST(req('?after=1%20or%201'), props)).status).toBe(400)
    expect(backfillStripeProcessingFees).not.toHaveBeenCalled()
  })

  it('logs a preview and a live run differently', async () => {
    getCurrentUser.mockResolvedValue(ORG_ADMIN)
    await POST(req(), props)
    expect(logInfo).toHaveBeenLastCalledWith('stripe-fee-backfill', 'fee backfill preview', expect.objectContaining({ host_id: HOST_ID, dry: true, user_id: 'u-1' }))
    await POST(req('?dry=0'), props)
    expect(logInfo).toHaveBeenLastCalledWith('stripe-fee-backfill', 'fee backfill run', expect.objectContaining({ dry: false }))
  })
})
