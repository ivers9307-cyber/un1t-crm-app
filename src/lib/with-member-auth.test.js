// MEMBER-MEMBERSHIP.1 — withMemberAuth: 401 without a member (no token, a bad
// token, or a signed-in person with no contact row), the member's own contact
// and resolved params for the handler, and a fixed 500 (logged) when the
// handler throws.
import { describe, it, expect, vi, beforeEach } from 'vitest'

let resolved = { error: 'unauthorised' }
vi.mock('./customer-auth', () => ({ resolveCustomerContact: vi.fn(async () => resolved) }))
vi.mock('./supabase', () => ({ createServerClient: () => ({ fake: true }) }))
vi.mock('./log', () => ({ logError: vi.fn() }))
const { logError } = await import('./log')
const { resolveCustomerContact } = await import('./customer-auth')
const { withMemberAuth } = await import('./with-member-auth.js')

const request = () => new Request('https://crm.test/api/me/thing', { headers: { authorization: 'Bearer tok' } })

beforeEach(() => {
  vi.clearAllMocks()
  resolved = { error: 'unauthorised' }
})

describe('withMemberAuth', () => {
  it('refuses a handler that is not a function', () => {
    expect(() => withMemberAuth(null)).toThrow(TypeError)
  })

  it('401s without a valid session and never runs the handler', async () => {
    const handler = vi.fn()
    const res = await withMemberAuth(handler)(request(), { params: Promise.resolve({ id: 'x1' }) })
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' })
    expect(handler).not.toHaveBeenCalled()
  })

  it('401s a signed-in person who has no contact row, like the older member routes', async () => {
    resolved = { error: 'no_contact' }
    const handler = vi.fn()
    const res = await withMemberAuth(handler)(request())
    expect(res.status).toBe(401)
    expect(handler).not.toHaveBeenCalled()
  })

  it('401s a resolver answer that carries no contact id', async () => {
    resolved = { contact: null }
    const handler = vi.fn()
    const res = await withMemberAuth(handler)(request())
    expect(res.status).toBe(401)
    expect(handler).not.toHaveBeenCalled()
  })

  it('hands the member\'s own contact, the db and resolved params to the handler', async () => {
    resolved = { contact: { id: 'c1', location_id: 'loc1' } }
    const handler = vi.fn(async (ctx) => Response.json({ contact: ctx.contact.id, id: ctx.params.id, db: ctx.db.fake }))
    const req = request()
    const res = await withMemberAuth(handler)(req, { params: Promise.resolve({ id: 'x1' }) })
    expect(await res.json()).toEqual({ contact: 'c1', id: 'x1', db: true })
    // The member is resolved from the request's own token and nothing else.
    expect(resolveCustomerContact).toHaveBeenCalledWith(req)
  })

  it('a throwing handler answers a fixed 500 and is logged', async () => {
    resolved = { contact: { id: 'c1', location_id: 'loc1' } }
    const res = await withMemberAuth(async () => { throw new Error('relation "x" does not exist') })(request())
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toMatch(/relation/)
    expect(logError).toHaveBeenCalled()
  })

  it('a throwing sign-in check answers a fixed 500, never the handler', async () => {
    resolveCustomerContact.mockRejectedValueOnce(new Error('auth host down'))
    const handler = vi.fn()
    const res = await withMemberAuth(handler)(request())
    expect(res.status).toBe(500)
    expect(handler).not.toHaveBeenCalled()
  })
})
