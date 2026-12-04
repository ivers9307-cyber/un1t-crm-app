// MCPWABROADCAST.2 — the one send an agent tool can make: a test of a
// broadcast to the person's own number. The fence is pinned from the source in
// tests/whatsapp-broadcast-test-for-agents-guard.test.js; here: what it sends,
// to whom, and every way it declines.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/whatsapp', () => ({
  sendTemplateMessage: vi.fn(async () => ({ messageId: 'wamid.1', status: 'sent' })),
  buildTemplateComponents: vi.fn(() => [{ type: 'body', parameters: [{ type: 'text', text: 'Pat' }] }]),
  // Read by whatsapp-broadcasts-for-agents (imported for templateBlock).
  computeWhatsAppReachabilitySummary: vi.fn(), buildWhatsAppAudienceAsync: vi.fn(), renderTemplateBody: vi.fn(), broadcastQualityBlockError: vi.fn(),
}))
vi.mock('@/lib/whatsapp-config', () => ({ getLocationNumberForWaba: vi.fn() }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true, retryAfterSec: 0 })) }))
vi.mock('@/lib/location-branding', () => ({ getLocationBranding: vi.fn(async () => ({ companyName: 'UN1T', locationName: 'Dublin' })) }))

import { sendBroadcastTestToSelf, ownTestNumber, TEST_LIMIT, TESTABLE_STATUSES } from './whatsapp-broadcast-test-for-agents.js'
import { BroadcastDraftProblem } from './whatsapp-broadcasts-for-agents.js'
import { sendTemplateMessage, buildTemplateComponents } from '@/lib/whatsapp'
import { checkRateLimit } from '@/lib/rate-limit'
import { WhatsAppNumberMissingError } from '@/lib/whatsapp-number-missing'

const LOC = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a01'
const ME = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1b01'
const MY_NUMBER = '353871234567'
const studio = { id: LOC, name: 'Dublin' }
const user = { id: ME, full_name: 'Pat Murphy' }
const template = (over = {}) => ({
  id: 't1', location_id: LOC, name: 'offer_nov', language: 'en', category: 'MARKETING', status: 'APPROVED',
  components: [{ type: 'BODY', text: 'Hi {{1}}' }], header_media_url: null, business_account_id: 'waba-1', ...over,
})
const broadcast = (over = {}) => ({ id: 'b1', status: 'draft', variable_mapping: { 1: 'first_name' }, header_media_url: null, ...over })

function makeDb(row = { wa_phone: MY_NUMBER }, error = null) {
  const queries = []
  return {
    queries,
    db: {
      from: (table) => {
        const q = { table, calls: [] }
        queries.push(q)
        const b = {}
        for (const m of ['select', 'eq', 'insert', 'update', 'delete', 'upsert']) b[m] = (...a) => { q.calls.push([m, ...a]); return b }
        b.maybeSingle = async () => ({ data: row, error })
        return b
      },
    },
  }
}
const run = (db, over = {}) => sendBroadcastTestToSelf(db, { studio, user, broadcast: broadcast(), template: template(), ...over })

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_APP_URL = 'https://crm.test'
  checkRateLimit.mockResolvedValue({ allowed: true, retryAfterSec: 0 })
})

describe('the test message', () => {
  it('goes to the number on the person\'s own row, from the studio\'s number on the template\'s account, and comes back masked', async () => {
    const { db, queries } = makeDb()
    const out = await run(db)
    expect(out).toEqual({ sent_to: '•••• 4567' })
    expect(sendTemplateMessage).toHaveBeenCalledTimes(1)
    expect(sendTemplateMessage).toHaveBeenCalledWith(MY_NUMBER, 'offer_nov', 'en', [{ type: 'body', parameters: [{ type: 'text', text: 'Pat' }] }], { locationId: LOC, businessAccountId: 'waba-1' })
    // Read by the caller's own id; nothing written.
    expect(queries).toHaveLength(1)
    expect(queries[0].table).toBe('staff_whatsapp_test_numbers')
    expect(queries[0].calls).toEqual([['select', 'wa_phone'], ['eq', 'profile_id', ME]])
  })

  it('fills the draft\'s own variables for the person, as if they were the recipient', async () => {
    const { db } = makeDb()
    const mapping = { 1: 'first_name', 2: { text: 'Saturday' } }
    await run(db, { broadcast: broadcast({ variable_mapping: mapping, header_media_url: 'https://cdn/x.jpg' }) })
    const [tpl, person, usedMapping, header, opts] = buildTemplateComponents.mock.calls[0]
    expect(tpl.name).toBe('offer_nov')
    expect(person).toEqual({ id: null, name: 'Pat Murphy', first_name: 'Pat', wa_phone: MY_NUMBER })
    expect(usedMapping).toBe(mapping)
    expect(header).toBe('https://cdn/x.jpg')
    expect(opts).toEqual({ companyName: 'UN1T', locationName: 'Dublin' })
  })

  it('ignores anything in its arguments that names another destination', async () => {
    const { db } = makeDb()
    await sendBroadcastTestToSelf(db, {
      studio, user, template: template(), to: '353861112222', phone: '353861112222', number: '353861112222', contact_id: 'c9',
      broadcast: broadcast({ wa_phone: '353861112222', to: '353861112222' }),
    })
    expect(sendTemplateMessage.mock.calls[0][0]).toBe(MY_NUMBER)
  })

  it('sends nothing when the person has set no number, and says where they set it', async () => {
    const { db } = makeDb(null)
    const err = await run(db).catch((e) => e)
    expect(err).toBeInstanceOf(BroadcastDraftProblem)
    expect(err.message).toContain('https://crm.test/account#whatsapp-test-number')
    expect(sendTemplateMessage).not.toHaveBeenCalled()
    expect(checkRateLimit).not.toHaveBeenCalled()
    expect(await ownTestNumber(db, ME)).toBeNull()
  })

  it('fails, and sends nothing, when the number cannot be read', async () => {
    const { db } = makeDb(null, { message: 'db down' })
    await expect(run(db)).rejects.toThrow(/Failed to read the test number/)
    expect(sendTemplateMessage).not.toHaveBeenCalled()
  })

  it(`stops at ${TEST_LIMIT.max} an hour per person`, async () => {
    checkRateLimit.mockResolvedValue({ allowed: false, retryAfterSec: 1500 })
    const { db } = makeDb()
    const err = await run(db).catch((e) => e)
    expect(err).toMatchObject({ code: 'conflict' })
    expect(err.message).toMatch(/Try again in 25 minutes/)
    expect(checkRateLimit).toHaveBeenCalledWith(db, `wa-broadcast-test:${ME}`, TEST_LIMIT)
    expect(sendTemplateMessage).not.toHaveBeenCalled()
  })

  it('tests only a broadcast that has not started', async () => {
    expect(TESTABLE_STATUSES).toEqual(['draft', 'scheduled'])
    for (const status of ['sending', 'sent', 'cancelled']) {
      const { db } = makeDb()
      await expect(run(db, { broadcast: broadcast({ status }) }), status).rejects.toMatchObject({ code: 'conflict' })
    }
    const { db } = makeDb()
    expect(await run(db, { broadcast: broadcast({ status: 'scheduled' }) })).toEqual({ sent_to: '•••• 4567' })
    expect(sendTemplateMessage).toHaveBeenCalledTimes(1)
  })

  it('declines a broadcast the CRM itself could not send: no template, one not approved, a link with no value, a form button', async () => {
    const withLink = template({ components: [{ type: 'BODY', text: 'Hi' }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Book', url: 'https://x.ie/{{1}}' }] }] })
    const withFlow = template({ components: [{ type: 'BODY', text: 'Hi' }, { type: 'BUTTONS', buttons: [{ type: 'FLOW', text: 'Sign up' }] }] })
    for (const over of [{ template: null }, { template: template({ status: 'PENDING' }) }, { template: withLink, broadcast: broadcast({ variable_mapping: {} }) }, { template: withFlow }]) {
      const { db, queries } = makeDb()
      await expect(run(db, over)).rejects.toBeInstanceOf(BroadcastDraftProblem)
      // Declined before the number is even read.
      expect(queries).toEqual([])
    }
    expect(sendTemplateMessage).not.toHaveBeenCalled()
  })

  it('turns a studio with no number, and a refusal from WhatsApp, into a sentence', async () => {
    const { db } = makeDb()
    sendTemplateMessage.mockRejectedValueOnce(new WhatsAppNumberMissingError())
    await expect(run(db)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('No WhatsApp number is switched on at Dublin') })
    sendTemplateMessage.mockRejectedValueOnce(new Error('Message undeliverable (Meta code 131026)'))
    await expect(run(db)).rejects.toMatchObject({ code: 'conflict', message: 'WhatsApp refused the test message: Message undeliverable (Meta code 131026)' })
  })
})
