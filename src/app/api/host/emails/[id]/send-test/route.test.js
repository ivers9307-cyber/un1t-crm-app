// HOST-EMAIL.10 — POST /api/host/emails/[id]/send-test.
//
// The host analog of /api/campaigns/[id]/send-test. Hosts had no way to see a
// draft in their own inbox before sending it to the whole list, so the only
// review surface was the composer preview — which does NOT run the sanitizer
// (HOST-EMAILS.2: the sanitizer keeps a scrubbed <style> block and one
// canonical viewport meta, but strips everything else — non-viewport meta,
// script/iframe/object/embed/form/link/svg/math, on* handlers) and does NOT
// show the injected unsubscribe footer.
//
// Contract, mirroring the real send so the test is faithful:
//   - host session or 401; own campaign or 404 (.eq('host_id') tenancy)
//   - the sender_domain_verified kill switch still applies — a test send is a
//     real email from the host's domain, so it must not bypass the gate
//   - renders through renderHostCampaignHtml (sanitizer + footer), subject
//     prefixed "[TEST] ", From/Reply-To identical to the real send
//   - writes NOTHING: no status change, no host_campaign_sends rows, no
//     daily-cap consumption. A test must never move the campaign's state.

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/app-url', () => ({ getAppUrl: () => 'https://crm.test' }))
// W1.L3a — the test footer link is minted on the host anchor location's
// tenant host, as the real send's is. Defaults to the CRM host.
vi.mock('@/lib/tenant-host', () => ({ resolveCustomerBaseUrl: vi.fn(async () => 'https://crm.test') }))
vi.mock('@/lib/postmark', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, sendEmail: vi.fn(async () => ({ messageId: 'pm-test-1' })) }
})
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal()),
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 19, resetAt: new Date(), retryAfterSec: 60 })),
}))

import { POST } from './route.js'
import { checkRateLimit } from '@/lib/rate-limit'
import { getCurrentHost } from '@/lib/host-auth'
import { createServerClient } from '@/lib/supabase'
import { sendEmail } from '@/lib/postmark'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'

const HOST_ID = 'b0000000-0000-0000-0000-0000000000b1'
const CAMPAIGN_ID = 'a0000000-0000-0000-0000-0000000000a1'

const HOST_ROW = {
  id: HOST_ID,
  name: 'Pride Training Club',
  email: 'colm@example.com',
  sender_domain_verified: true,
  sender_email: 'ptc@un1tdublin.com',
  sender_name: 'Colm',
  reply_to_email: 'studio@un1t.com',
  postmark_stream_id: 'colm-events',
}

const CAMPAIGN_ROW = {
  id: CAMPAIGN_ID,
  host_id: HOST_ID,
  status: 'draft',
  subject: 'Session 6 & 7 are live',
  body_html: '<!DOCTYPE html><html><body><p>Hi {{first_name}}</p><style>.x{color:red}</style></body></html>',
  email_type: 'marketing',
}

function makeDb(cfg = {}) {
  const statements = []
  const db = {
    from(table) {
      const state = { table, ops: [] }
      statements.push(state)
      const b = new Proxy({}, {
        get(_, method) {
          if (method === 'then') {
            const p = Promise.resolve(resolve(state) ?? {})
            return p.then.bind(p)
          }
          return (...args) => { state.ops.push({ method, args }); return b }
        },
      })
      return b
    },
  }
  function resolve(state) {
    if (state.table === 'host_campaigns') {
      return { data: 'campaign' in cfg ? cfg.campaign : CAMPAIGN_ROW, error: null }
    }
    if (state.table === 'event_hosts') {
      return { data: 'host' in cfg ? cfg.host : HOST_ROW, error: null }
    }
    // W1.S1c — the host's organisation brand, for the setup refusals.
    if (state.table === 'org_settings') return { data: cfg.orgSettings || [], error: null }
    return { data: null, error: null }
  }
  return { db, statements }
}

const props = { params: Promise.resolve({ id: CAMPAIGN_ID }) }

function post(body = {}) {
  return POST(new Request('http://test.local/api/host/emails/x/send-test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }), props)
}

let statements

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentHost.mockResolvedValue({ host: { id: HOST_ID }, authUserId: 'u1', email: 'colm@example.com' })
  const made = makeDb()
  statements = made.statements
  createServerClient.mockReturnValue(made.db)
})

describe('POST /api/host/emails/[id]/send-test', () => {
  it('401s without a host session', async () => {
    getCurrentHost.mockResolvedValue(null)
    const res = await post()
    expect(res.status).toBe(401)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('404s when the campaign is not this host\'s', async () => {
    const made = makeDb({ campaign: null })
    createServerClient.mockReturnValue(made.db)
    const res = await post()
    expect(res.status).toBe(404)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('scopes the campaign lookup by host_id', async () => {
    await post()
    const campaignStmt = statements.find((s) => s.table === 'host_campaigns')
    const eqArgs = campaignStmt.ops.filter((o) => o.method === 'eq').map((o) => o.args)
    expect(eqArgs).toContainEqual(['host_id', HOST_ID])
  })

  it("W1.S1c: the setup refusal names the host's organisation, never a literal gym", async () => {
    const made = makeDb({
      host: { ...HOST_ROW, organization_id: 'org-send-test-1', sender_domain_verified: false },
      orgSettings: [{ company_name: 'Pulse Gym', short_name: null }],
    })
    createServerClient.mockReturnValue(made.db)
    const res = await post()
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Sending is not enabled. Ask Pulse Gym to verify your sending domain.')
  })

  it('409s when the sending domain is not verified', async () => {
    const made = makeDb({ host: { ...HOST_ROW, sender_domain_verified: false } })
    createServerClient.mockReturnValue(made.db)
    const res = await post()
    expect(res.status).toBe(409)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('400s when the campaign has no subject or body', async () => {
    const made = makeDb({ campaign: { ...CAMPAIGN_ROW, body_html: '' } })
    createServerClient.mockReturnValue(made.db)
    const res = await post()
    expect(res.status).toBe(400)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('400s on a malformed recipient address', async () => {
    const res = await post({ to: 'not-an-email' })
    expect(res.status).toBe(400)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('sends one email to the signed-in address with a [TEST] subject prefix', async () => {
    const res = await post()
    expect(res.status).toBe(200)
    expect(sendEmail).toHaveBeenCalledTimes(1)
    const arg = sendEmail.mock.calls[0][0]
    expect(arg.to).toBe('colm@example.com')
    expect(arg.subject).toBe('[TEST] Session 6 & 7 are live')
  })

  // A test is for the person pressing the button: it goes to their own
  // signed-in address, never to an address they type, and a host has a small
  // daily budget of them.
  describe('own address only, with a daily cap per host', () => {
    it('never sends to an address that is not the signed-in person\'s own, however often it is asked', async () => {
      for (let n = 1; n <= 50; n++) {
        const res = await post({ to: `r${n}@example.test` })
        expect(res.status).toBe(400)
        expect((await res.json()).success).toBe(false)
      }
      expect(sendEmail).not.toHaveBeenCalled()
      // A refused request spends none of the day's budget.
      expect(checkRateLimit).not.toHaveBeenCalled()
    })

    it('accepts `to` only when it is the signed-in address, whatever its case', async () => {
      getCurrentHost.mockResolvedValue({ host: { id: HOST_ID }, authUserId: 'u1', email: 'organiser@example.test' })
      const res = await post({ to: ' Organiser@Example.Test ' })
      expect(res.status).toBe(200)
      expect(sendEmail.mock.calls[0][0].to).toBe('organiser@example.test')
      expect((await res.json()).data.to).toBe('organiser@example.test')
    })

    it('a staff member viewing as the host gets the copy at their own address, and no other', async () => {
      getCurrentHost.mockResolvedValue({ host: { id: HOST_ID }, authUserId: 'staff-1', email: 'staff@example.test', impersonatedBy: { id: 'staff-1' } })
      expect((await post()).status).toBe(200)
      expect(sendEmail.mock.calls[0][0].to).toBe('staff@example.test')
      expect((await post({ to: 'organiser@example.test' })).status).toBe(400)
      expect(sendEmail).toHaveBeenCalledTimes(1)
    })

    it('a session with no email address has nowhere to send a test', async () => {
      getCurrentHost.mockResolvedValue({ host: { id: HOST_ID }, authUserId: 'u1', email: null })
      expect((await post()).status).toBe(400)
      expect(sendEmail).not.toHaveBeenCalled()
    })

    it('counts each test against the host\'s daily budget and refuses past it', async () => {
      expect((await post()).status).toBe(200)
      expect(checkRateLimit).toHaveBeenCalledWith(expect.anything(), `host-email-test:${HOST_ID}`, { max: 20, windowMs: 24 * 60 * 60_000 })
      checkRateLimit.mockResolvedValueOnce({ allowed: false, remaining: 0, resetAt: new Date(), retryAfterSec: 3600 })
      const res = await post()
      expect(res.status).toBe(429)
      expect((await res.json()).success).toBe(false)
      expect(sendEmail).toHaveBeenCalledTimes(1)
    })

    it('a draft that cannot be tested yet spends none of the budget', async () => {
      const made = makeDb({ campaign: { ...CAMPAIGN_ROW, body_html: '' } })
      createServerClient.mockReturnValue(made.db)
      expect((await post()).status).toBe(400)
      expect(checkRateLimit).not.toHaveBeenCalled()
    })
  })

  it('falls back to the host session email when no recipient is given', async () => {
    await POST(new Request('http://test.local/x', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    }), props)
    expect(sendEmail.mock.calls[0][0].to).toBe('colm@example.com')
  })

  it('uses the host sender identity and reply-to, exactly like the real send', async () => {
    await post()
    const arg = sendEmail.mock.calls[0][0]
    expect(arg.from).toBe('"Colm" <ptc@un1tdublin.com>')
    expect(arg.replyTo).toBe('studio@un1t.com')
    expect(arg.stream).toBe('broadcast')
  })

  it('rides the outbound stream for a utility campaign, like the real send', async () => {
    const made = makeDb({ campaign: { ...CAMPAIGN_ROW, email_type: 'utility' } })
    createServerClient.mockReturnValue(made.db)
    await post()
    expect(sendEmail.mock.calls[0][0].stream).toBe('outbound')
  })

  // HOST-CONSENT.1 — a test send must exercise the SAME wire stream the real
  // send does (host-campaign-queue.js), so a host missing that setup finds
  // out from a harmless test, not from a real campaign send.
  describe('HOST-CONSENT.1 stream gate', () => {
    it('a marketing test send passes the host stream through to Postmark', async () => {
      await post()
      const arg = sendEmail.mock.calls[0][0]
      expect(arg.stream).toBe('broadcast')
      expect(arg.postmarkStream).toBe('colm-events')
    })

    it('409s a marketing test send when the host has no postmark_stream_id, and sends nothing', async () => {
      const made = makeDb({ host: { ...HOST_ROW, postmark_stream_id: null } })
      createServerClient.mockReturnValue(made.db)
      const res = await post()
      expect(res.status).toBe(409)
      expect((await res.json()).error).toMatch(/not set up/i)
      expect(sendEmail).not.toHaveBeenCalled()
    })

    it('a utility test send rides outbound with no postmarkStream, even with no host stream set up', async () => {
      const made = makeDb({
        host: { ...HOST_ROW, postmark_stream_id: null },
        campaign: { ...CAMPAIGN_ROW, email_type: 'utility' },
      })
      createServerClient.mockReturnValue(made.db)
      const res = await post()
      expect(res.status).toBe(200)
      const arg = sendEmail.mock.calls[0][0]
      expect(arg.stream).toBe('outbound')
      expect(arg.postmarkStream).toBeUndefined()
    })
  })

  it('renders through the host renderer so the unsubscribe footer is present', async () => {
    await post()
    const html = sendEmail.mock.calls[0][0].htmlBody
    expect(html).toContain('Unsubscribe')
    expect(html).toContain('Pride Training Club')
  })

  // W1.L3a — the inert test-token footer link lands where the real one will:
  // on the tenant host of the host's anchor location (event_hosts.
  // anchor_location_id), never on the CRM host.
  it("W1.L3a — the footer link is minted on the host anchor location's tenant host", async () => {
    resolveCustomerBaseUrl.mockResolvedValueOnce('https://gym-a.repset.ie')
    const made = makeDb({ host: { ...HOST_ROW, anchor_location_id: 'loc-anchor' } })
    createServerClient.mockReturnValue(made.db)
    const res = await post()
    expect(res.status).toBe(200)
    expect(resolveCustomerBaseUrl).toHaveBeenCalledWith(made.db, 'loc-anchor')
    const html = sendEmail.mock.calls[0][0].htmlBody
    expect(html).toContain('https://gym-a.repset.ie/unsubscribe/host/test-token')
    expect(html).not.toContain('crm.test')
    // The anchor must actually be READ, or the resolver is handed undefined.
    const hostRead = made.statements.find((s) => s.table === 'event_hosts')
    expect(hostRead.ops.find((o) => o.method === 'select').args[0]).toContain('anchor_location_id')
  })

  it('runs the sanitizer, so the style block survives scrubbed (HOST-EMAILS.2)', async () => {
    await post()
    const html = sendEmail.mock.calls[0][0].htmlBody
    // Was "…so a style block in the body never reaches the inbox" — the
    // sanitizer now keeps <style>, scrubbed, rather than stripping it, so a
    // Canva/Unlayer export stays responsive on a phone.
    expect(html).toContain('<style>.x{color:red}</style>')
  })

  it('substitutes merge tags rather than shipping the raw token', async () => {
    await post()
    const html = sendEmail.mock.calls[0][0].htmlBody
    expect(html).not.toContain('{{first_name}}')
  })

  it('writes nothing — no status change and no send rows', async () => {
    await post()
    const writes = statements.filter((s) =>
      s.ops.some((o) => ['update', 'insert', 'upsert', 'delete'].includes(o.method)))
    expect(writes).toEqual([])
    expect(statements.some((s) => s.table === 'host_campaign_sends')).toBe(false)
  })

  it('502s when Postmark rejects the send', async () => {
    sendEmail.mockRejectedValueOnce(new Error('postmark down'))
    const res = await post()
    expect(res.status).toBe(502)
  })
})
