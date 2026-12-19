// GET /api/me/membership (MEMBER-MEMBERSHIP.1) — the member app's Membership
// screen.
//
// Security contract: the member is resolved from their own Supabase token, and
// only that contact's id is ever handed to the reader. Nothing in the URL
// chooses whose membership is read.
// Truth contract: a membership that could not be read is a 503, never an empty
// list.

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn(() => ({ fake: 'db' })) }))
vi.mock('@/lib/customer-auth', () => ({ resolveCustomerContact: vi.fn() }))
vi.mock('@/lib/member-membership', () => ({ loadMemberMembership: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

import { GET } from './route.js'
import { resolveCustomerContact } from '@/lib/customer-auth'
import { loadMemberMembership } from '@/lib/member-membership'
import { logError } from '@/lib/log'

const request = (url = 'https://crm.test/api/me/membership') => new Request(url, { headers: { authorization: 'Bearer tok' } })

const STUDIO = {
  location_id: 'loc-1', studio_name: 'Test Studio', status: 'active', plan: 'Monthly Foundation', price_label: '€120 a month',
  renews_on: 'Fri 1 Jan 2027', ends_on: null, paused_until: null, credits: 6, unreadable: [],
  payment: { overdue: false, amount_label: null, pay_link: null },
}

beforeEach(() => {
  vi.clearAllMocks()
  resolveCustomerContact.mockResolvedValue({ contact: { id: 'c-1', location_id: 'loc-1' } })
  loadMemberMembership.mockResolvedValue({ ok: true, studios: [STUDIO] })
})

describe('GET /api/me/membership', () => {
  it('401s without a valid session and reads nothing', async () => {
    resolveCustomerContact.mockResolvedValue({ error: 'unauthorised' })
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' })
    expect(loadMemberMembership).not.toHaveBeenCalled()
  })

  it('401s a signed-in person with no contact row, like the other member routes', async () => {
    resolveCustomerContact.mockResolvedValue({ error: 'no_contact' })
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect((await res.json()).success).toBe(false)
    expect(loadMemberMembership).not.toHaveBeenCalled()
  })

  it('answers the member\'s studios in the standard envelope', async () => {
    const res = await GET(request())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { studios: [STUDIO] } })
    expect(loadMemberMembership).toHaveBeenCalledWith({ fake: 'db' }, 'c-1')
  })

  it('an empty list (every read succeeded, nothing found) is a 200', async () => {
    loadMemberMembership.mockResolvedValue({ ok: true, studios: [] })
    const res = await GET(request())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { studios: [] } })
  })

  it('reads only the signed-in member: nothing in the URL chooses the contact', async () => {
    await GET(request('https://crm.test/api/me/membership?contact_id=c-other&contactId=c-other&location_id=loc-other&user_id=u-other'))
    expect(loadMemberMembership).toHaveBeenCalledTimes(1)
    expect(loadMemberMembership.mock.calls[0][1]).toBe('c-1')
    expect(JSON.stringify(loadMemberMembership.mock.calls[0].slice(1))).not.toMatch(/other/)
  })

  it('a membership that could not be read is a 503 with a plain sentence, never an empty list', async () => {
    loadMemberMembership.mockResolvedValue({ ok: false, reason: 'group_unreadable' })
    const res = await GET(request())
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.data).toBeUndefined()
    expect(body.error).toMatch(/couldn't load your membership/)
    expect(JSON.stringify(body)).not.toMatch(/group_unreadable/)
  })

  it('a throwing reader answers a fixed 500 and is logged; no database text leaves', async () => {
    loadMemberMembership.mockRejectedValue(new Error('relation "contacts" does not exist'))
    const res = await GET(request())
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(JSON.stringify(body)).not.toMatch(/relation/)
    expect(logError).toHaveBeenCalled()
  })

  it('offers no way to change anything: GET is the only method', async () => {
    const mod = await import('./route.js')
    expect(Object.keys(mod).filter((k) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(k))).toEqual([])
  })
})
