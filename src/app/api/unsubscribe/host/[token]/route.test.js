// HOST-CONSENT.1 — the RFC 8058 one-click target for host emails.
// toListUnsubscribeUrl rewrites /unsubscribe/host/<t> → /api/unsubscribe/host/<t>,
// which 404'd until this route existed: Gmail's POST was silently lost.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/host-unsubscribe', () => ({ verifyHostUnsubToken: vi.fn() }))
vi.mock('@/lib/host-consent', () => ({ revokeHostConsent: vi.fn().mockResolvedValue({ ok: true, changed: true }) }))
vi.mock('@/lib/postmark-suppressions', () => ({ suppressAtPostmark: vi.fn().mockResolvedValue({ ok: 1, failed: [] }) }))
vi.mock('@/lib/postmark-server-for-location', () => ({ hostServerToken: vi.fn(async () => null) }))
vi.mock('@/lib/rate-limit', () => ({
  getClientIp: () => '5.5.5.5',
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
  rateLimitResponse: vi.fn(() => new Response('rl', { status: 429 })),
}))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/contact-ip-log', async () => ({
  ...(await vi.importActual('@/lib/contact-ip-log')),
  recordContactIp: vi.fn(async () => true),
}))

import { POST, GET } from './route.js'
import { createServerClient } from '@/lib/supabase'
import { verifyHostUnsubToken } from '@/lib/host-unsubscribe'
import { revokeHostConsent } from '@/lib/host-consent'
import { suppressAtPostmark } from '@/lib/postmark-suppressions'
import { hostServerToken } from '@/lib/postmark-server-for-location'
import { checkRateLimit } from '@/lib/rate-limit'
import { recordContactIp } from '@/lib/contact-ip-log'

function stubDb({ host = { id: 'h-1', postmark_stream_id: 'colm-events', anchor_location_id: 'loc-a' }, contact = { email: 'pat@x.ie' } } = {}) {
  return {
    from: (table) => {
      const chain = {
        select: () => chain, eq: () => chain,
        maybeSingle: async () => ({ data: table === 'event_hosts' ? host : table === 'contacts' ? contact : null, error: null }),
      }
      return chain
    },
  }
}
const req = () => new Request('http://localhost/api/unsubscribe/host/tok', { method: 'POST' })
const props = { params: Promise.resolve({ token: 'tok' }) }

beforeEach(() => {
  vi.clearAllMocks()
  checkRateLimit.mockResolvedValue({ allowed: true })
  revokeHostConsent.mockResolvedValue({ ok: true, changed: true })
  suppressAtPostmark.mockResolvedValue({ ok: 1, failed: [] })
  hostServerToken.mockResolvedValue(null)
})

describe('POST /api/unsubscribe/host/[token]', () => {
  it('revokes host consent, pushes the host-stream suppression, answers 200 with no body required', async () => {
    verifyHostUnsubToken.mockReturnValue({ hostId: 'h-1', contactId: 'c-1' })
    createServerClient.mockReturnValue(stubDb())
    const res = await POST(req(), props)
    expect(res.status).toBe(200)
    expect(revokeHostConsent).toHaveBeenCalledWith(expect.anything(), { hostId: 'h-1', contactId: 'c-1', source: 'host_one_click_unsubscribe', ipAddress: '5.5.5.5' })
    expect(suppressAtPostmark).toHaveBeenCalledWith('pat@x.ie', { stream: 'colm-events', serverToken: null })
    // UNSUB-RL.1 — a VALID token is never rate-limited, only invalid ones
    // spend the per-IP budget.
    expect(checkRateLimit).not.toHaveBeenCalled()
  })
  // W1.E4 — the host's server comes from hostServerToken (null = global today,
  // because host sends ride the global server); whatever it answers is passed through.
  it('asks hostServerToken for the host and passes its answer to the push', async () => {
    verifyHostUnsubToken.mockReturnValue({ hostId: 'h-1', contactId: 'c-1' })
    hostServerToken.mockResolvedValue('host-srv-tok')
    const db = stubDb()
    createServerClient.mockReturnValue(db)
    expect((await POST(req(), props)).status).toBe(200)
    expect(hostServerToken).toHaveBeenCalledWith(db, expect.objectContaining({ id: 'h-1', anchor_location_id: 'loc-a' }))
    expect(suppressAtPostmark).toHaveBeenCalledWith('pat@x.ie', { stream: 'colm-events', serverToken: 'host-srv-tok' })
  })
  it('skips the Postmark push when the host has no stream yet', async () => {
    verifyHostUnsubToken.mockReturnValue({ hostId: 'h-1', contactId: 'c-1' })
    createServerClient.mockReturnValue(stubDb({ host: { id: 'h-1', postmark_stream_id: null, anchor_location_id: 'loc-a' } }))
    expect((await POST(req(), props)).status).toBe(200)
    expect(suppressAtPostmark).not.toHaveBeenCalled()
  })
  it('404s an invalid token without touching the database', async () => {
    verifyHostUnsubToken.mockReturnValue(null)
    createServerClient.mockReturnValue(stubDb())
    expect((await POST(req(), props)).status).toBe(404)
    expect(revokeHostConsent).not.toHaveBeenCalled()
  })
  it('429s when the per-IP invalid-token budget is spent', async () => {
    verifyHostUnsubToken.mockReturnValue(null)
    checkRateLimit.mockResolvedValue({ allowed: false })
    createServerClient.mockReturnValue(stubDb())
    expect((await POST(req(), props)).status).toBe(429)
  })
  it('a repeat click is a 200 no-op', async () => {
    verifyHostUnsubToken.mockReturnValue({ hostId: 'h-1', contactId: 'c-1' })
    revokeHostConsent.mockResolvedValueOnce({ ok: true, changed: false })
    createServerClient.mockReturnValue(stubDb())
    const res = await POST(req(), props)
    expect(res.status).toBe(200)
    expect((await res.json()).data.changed).toBe(false)
  })
  it('404s when the host cannot be found', async () => {
    verifyHostUnsubToken.mockReturnValue({ hostId: 'h-1', contactId: 'c-1' })
    createServerClient.mockReturnValue(stubDb({ host: null }))
    expect((await POST(req(), props)).status).toBe(404)
    expect(revokeHostConsent).not.toHaveBeenCalled()
  })
  it('a failed write is a 500, never a false success', async () => {
    verifyHostUnsubToken.mockReturnValue({ hostId: 'h-1', contactId: 'c-1' })
    revokeHostConsent.mockResolvedValueOnce({ ok: false, changed: false, error: 'boom', code: null })
    createServerClient.mockReturnValue(stubDb())
    expect((await POST(req(), props)).status).toBe(500)
    expect(suppressAtPostmark).not.toHaveBeenCalled()
  })
  it('a token for an erased contact (FK 23503) is a 404, not a 500', async () => {
    verifyHostUnsubToken.mockReturnValue({ hostId: 'h-1', contactId: 'c-1' })
    revokeHostConsent.mockResolvedValueOnce({ ok: false, changed: false, error: 'fk', code: '23503' })
    createServerClient.mockReturnValue(stubDb())
    expect((await POST(req(), props)).status).toBe(404)
    expect(suppressAtPostmark).not.toHaveBeenCalled()
  })

  // HOST-EMAILS.2 — the landing page's confirm button posts here with
  // redirect=1 and expects a browser redirect; a mail provider's RFC 8058
  // one-click POST also arrives form-encoded but never carries redirect.
  it('a form POST with redirect=1 revokes and 303s to the done page (the confirm button)', async () => {
    verifyHostUnsubToken.mockReturnValue({ hostId: 'h-1', contactId: 'c-1' })
    createServerClient.mockReturnValue(stubDb())
    const req = new Request('http://localhost/api/unsubscribe/host/tok', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'redirect=1',
    })
    const res = await POST(req, props)
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('http://localhost/unsubscribe/host/tok?done=1')
    expect(revokeHostConsent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ source: 'host_unsubscribe_page' }))
  })

  it('a one-click POST (form body without redirect) still answers JSON and uses the one-click source', async () => {
    verifyHostUnsubToken.mockReturnValue({ hostId: 'h-1', contactId: 'c-1' })
    createServerClient.mockReturnValue(stubDb())
    const req = new Request('http://localhost/api/unsubscribe/host/tok', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click',
    })
    const res = await POST(req, props)
    expect(res.status).toBe(200)
    expect(revokeHostConsent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ source: 'host_one_click_unsubscribe' }))
  })

  it('a form POST with redirect=1 whose revoke fails 303s to ?error=1', async () => {
    verifyHostUnsubToken.mockReturnValue({ hostId: 'h-1', contactId: 'c-1' })
    revokeHostConsent.mockResolvedValueOnce({ ok: false, changed: false, error: 'boom', code: null })
    createServerClient.mockReturnValue(stubDb())
    const req = new Request('http://localhost/api/unsubscribe/host/tok', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'redirect=1',
    })
    const res = await POST(req, props)
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('http://localhost/unsubscribe/host/tok?error=1')
  })

  it('a form POST with redirect=1 against an invalid token 303s to ?error=1', async () => {
    verifyHostUnsubToken.mockReturnValue(null)
    createServerClient.mockReturnValue(stubDb())
    const req = new Request('http://localhost/api/unsubscribe/host/tok', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'redirect=1',
    })
    const res = await POST(req, props)
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('http://localhost/unsubscribe/host/tok?error=1')
  })
})

describe('GET /api/unsubscribe/host/[token]', () => {
  it('redirects a browser GET to the landing page, which does the same write', async () => {
    const res = await GET(new Request('http://localhost/api/unsubscribe/host/tok'), props)
    expect(res.status).toBe(302)
    expect(res.headers.get('Location')).toMatch(/\/unsubscribe\/host\/tok$/)
  })
})

// IPLOG.1 — the address goes on the contact's IP log only when the person's
// own browser pressed the confirm button (redirect=1). A mail provider's
// one-click POST comes from the provider's servers, not from the person.
describe('POST /api/unsubscribe/host/[token] — the IP log (IPLOG.1)', () => {
  const formPost = (body) => new Request('http://localhost/api/unsubscribe/host/tok', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'UA/1' }, body,
  })
  beforeEach(() => {
    verifyHostUnsubToken.mockReturnValue({ hostId: 'h-1', contactId: 'c-1' })
  })

  it('records the address of a person who pressed the confirm button, at the host\'s studio', async () => {
    const db = stubDb()
    createServerClient.mockReturnValue(db)
    const res = await POST(formPost('redirect=1'), props)
    expect(res.status).toBe(303)
    expect(recordContactIp).toHaveBeenCalledTimes(1)
    expect(recordContactIp).toHaveBeenCalledWith(db, { contactId: 'c-1', locationId: 'loc-a', action: 'host_list_unsubscribe', ip: '5.5.5.5', userAgent: 'UA/1' })
  })

  it('records nothing for a mail provider\'s one-click POST: the consent is still revoked', async () => {
    createServerClient.mockReturnValue(stubDb())
    const res = await POST(formPost('List-Unsubscribe=One-Click'), props)
    expect(res.status).toBe(200)
    expect(revokeHostConsent).toHaveBeenCalledTimes(1)
    expect(recordContactIp).not.toHaveBeenCalled()
  })

  it('records nothing when the press changed nothing (already unsubscribed)', async () => {
    revokeHostConsent.mockResolvedValue({ ok: true, changed: false })
    createServerClient.mockReturnValue(stubDb())
    await POST(formPost('redirect=1'), props)
    expect(recordContactIp).not.toHaveBeenCalled()
  })

  it('records nothing when the revoke failed', async () => {
    revokeHostConsent.mockResolvedValue({ ok: false, changed: false, error: 'boom', code: null })
    createServerClient.mockReturnValue(stubDb())
    await POST(formPost('redirect=1'), props)
    expect(recordContactIp).not.toHaveBeenCalled()
  })
})
