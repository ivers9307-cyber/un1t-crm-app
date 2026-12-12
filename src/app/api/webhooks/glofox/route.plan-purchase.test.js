// TRIALPRODUCTS.1 — a MEMBERSHIP_* delivery records the plan purchase it names
// (glofox_plan_purchases, mig 892), before the member re-fetch, also for a
// member the CRM has not matched; a failure to record never changes the
// delivery's status or the 200. Fictional ids only: the repo is public.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/glofox', async (importOriginal) => ({
  ...(await importOriginal()),
  readGlofoxCredentialsByBranchId: vi.fn(),
  verifyGlofoxSignature: vi.fn(() => true),
  glofoxFetch: vi.fn(),
}))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/sequences/triggers', () => ({
  triggerSequencesForTagsAdded: vi.fn(),
  triggerSequencesForContactCreated: vi.fn(),
  triggerSequencesForMembershipStateChange: vi.fn(),
}))
vi.mock('@/lib/glofox-invoices', () => ({ applyInvoiceWebhook: vi.fn() }))
vi.mock('@/lib/glofox-services', () => ({ applyServiceWebhook: vi.fn() }))
vi.mock('@/lib/glofox-membership', () => ({ applyMembershipPauseWindow: vi.fn() }))
vi.mock('@/lib/dunning', () => ({ maybeEnrolDunning: vi.fn(), exitDunningForContact: vi.fn(), dunningActionFor: vi.fn() }))
vi.mock('@/lib/glofox-sync', () => ({ applyMemberSync: vi.fn() }))
vi.mock('@/lib/glofox-crossover', () => ({ findGlofoxCrossoverContact: vi.fn() }))
vi.mock('@/lib/webhook-dead-letter', () => ({ deadLetterWebhook: vi.fn() }))
vi.mock('@/lib/trial-purchase-meta-followups', () => ({ sendTrialScheduleFollowup: vi.fn(), sendTrialSubscribeFollowup: vi.fn() }))

import { POST } from './route.js'
import { createServerClient } from '@/lib/supabase'
import { readGlofoxCredentialsByBranchId, glofoxFetch } from '@/lib/glofox'
import { applyMemberSync } from '@/lib/glofox-sync'
import { findGlofoxCrossoverContact } from '@/lib/glofox-crossover'
import { deadLetterWebhook } from '@/lib/webhook-dead-letter'
import { logError } from '@/lib/log'

const LOC = 'loc-studio'
const MEMBER_ID = '0000000000000000000000a1'
const INSTANCE = '0000000000000000000000c1'
const CATALOGUE = '0000000000000000000000b1'

// Records every write and rpc, in order; the contact lookup answers `contact`.
// `known`: the instance is already in the table, so the write inserts nothing.
function makeFakeDb({ contact = { id: 'c1', last_booked_at: null }, rpcError = null, rpcThrows = false, plans = [], known = false } = {}) {
  const calls = []
  const order = []
  const answer = (q) => {
    if (q.table === 'glofox_webhook_events' && q.op === 'upsert') return { data: { id: 'row-1', status: 'received' }, error: null }
    if (q.table === 'contacts') return { data: contact ? [contact] : [], error: null }
    if (q.table === 'contact_tags' && q.op === 'select') return { data: [], error: null }
    if (q.table === 'glofox_memberships') { order.push('catalogue'); return { data: plans.length ? [{ glofox_membership_id: CATALOGUE, location_id: LOC, plans }] : [], error: null } }
    return { data: null, error: null }
  }
  const from = (table) => {
    const q = { table, op: 'select', payload: null, filters: [] }
    const chain = {}
    for (const m of ['select', 'order', 'limit', 'single', 'maybeSingle', 'ilike', 'in']) chain[m] = () => chain
    chain.eq = (col, val) => { q.filters.push([col, val]); return chain }
    for (const op of ['insert', 'update', 'upsert', 'delete']) {
      chain[op] = (payload) => { q.op = op; q.payload = payload; calls.push(q); return chain }
    }
    chain.then = (resolve, reject) => Promise.resolve(answer(q)).then(resolve, reject)
    return chain
  }
  const rpcCalls = []
  const rpc = async (name, args) => {
    rpcCalls.push({ name, args })
    order.push(`rpc:${name}`)
    if (rpcThrows) throw new Error('socket closed')
    if (rpcError) return { data: null, error: rpcError }
    // The function's answer (mig 892): the count and the instances it inserted.
    const inserted = known ? [] : args.p_rows.map((r) => ({ location_id: r.location_id, user_membership_id: r.user_membership_id }))
    return { data: { written: args.p_rows.length, inserted }, error: null }
  }
  return { from, rpc, calls, rpcCalls, order }
}

const deliver = (type, payloadOver = {}) => POST(new Request('http://localhost/api/webhooks/glofox', {
  method: 'POST',
  headers: { 'content-type': 'application/json', signature: 'sig' },
  body: JSON.stringify({
    Type: type,
    Metadata: { location_id: 'branch-1', trace_id: 'trace-1', version: 'v1' },
    Payload: {
      id: INSTANCE, user_id: MEMBER_ID, status: 'ACTIVE', price: 39,
      membership_definition: { id: CATALOGUE, name: '1) The Two Week Membership', type: 'TIME' },
      cycle: { start_date: '', next_payment_date: '' },
      created: '2026-12-02T07:59:00Z', modified: '2026-12-02T07:59:01Z',
      ...payloadOver,
    },
    Timestamp: '2026-12-02T07:59:02.000Z',
  }),
}))

let db
const eventUpdate = () => db.calls.find((c) => c.table === 'glofox_webhook_events' && c.op === 'update')
const use = (opts) => { db = makeFakeDb(opts); createServerClient.mockReturnValue(db); return db }

beforeEach(() => {
  vi.clearAllMocks()
  use()
  readGlofoxCredentialsByBranchId.mockResolvedValue({ creds: { locationId: LOC, webhookSecret: 'secret' }, error: null })
  glofoxFetch.mockResolvedValue({ ok: true, json: async () => ({ data: { _id: MEMBER_ID } }) })
  findGlofoxCrossoverContact.mockResolvedValue({ contact: null })
  applyMemberSync.mockImplementation(async () => { db.order.push('member_sync'); return { action: 'update', contact_id: 'c1' } })
})

describe('POST /api/webhooks/glofox — the plan purchase record (TRIALPRODUCTS.1)', () => {
  it('MEMBERSHIP_CREATED records the purchase for the matched contact, before the member re-fetch', async () => {
    const body = await (await deliver('MEMBERSHIP_CREATED')).json()
    expect(body.status).toBe('applied')
    expect(db.rpcCalls).toEqual([{ name: 'record_glofox_plan_purchases', args: { p_rows: [{
      location_id: LOC, contact_id: 'c1', glofox_member_id: MEMBER_ID,
      user_membership_id: INSTANCE, glofox_membership_id: CATALOGUE,
      plan_code: null, plan_name: null,
      started_at: '2026-12-02T07:59:00.000Z', expires_at: null, cancelled_at: null, is_cancelled: false,
      contract_end_at: null, contract_end_known: false, source: 'webhook',
    }] } }])
    // A new instance: the write, one catalogue read (no code on file here), then the member re-fetch.
    expect(db.order).toEqual(['rpc:record_glofox_plan_purchases', 'catalogue', 'member_sync'])
    expect(eventUpdate().payload).toMatchObject({ status: 'applied', result: expect.objectContaining({ plan_purchase: { ok: true, written: 1 } }) })
  })

  it('names the plan code when the catalogue membership has one plan', async () => {
    use({ plans: [{ code: 'P14', name: 'Two Week Plan' }] })
    await deliver('MEMBERSHIP_CREATED')
    // The purchase is written first as the payload gives it; the code follows for the NEW instance.
    expect(db.rpcCalls.map((c) => c.args.p_rows[0].plan_code)).toEqual([null, 'P14'])
    expect(db.order).toEqual(['rpc:record_glofox_plan_purchases', 'catalogue', 'rpc:record_glofox_plan_purchases', 'member_sync'])
  })

  it('a delivery about an instance already recorded makes ONE write from the payload and no catalogue read; the member re-fetch records as any sync does', async () => {
    use({ known: true, plans: [{ code: 'P14', name: 'Two Week Plan' }] })
    await deliver('MEMBERSHIP_UPDATED')
    expect(db.order).toEqual(['rpc:record_glofox_plan_purchases', 'member_sync'])
    expect(applyMemberSync).toHaveBeenCalledTimes(1)
  })

  it('MEMBERSHIP_UPDATED records the same instance again (one row by its key), with no cancellation', async () => {
    await deliver('MEMBERSHIP_UPDATED', { status: 'PAUSED', cycle: { start_date: '2027-01-10T00:00:00Z' } })
    expect(db.rpcCalls[0].args.p_rows[0]).toMatchObject({ user_membership_id: INSTANCE, started_at: '2026-12-02T07:59:00.000Z', expires_at: null, cancelled_at: null, is_cancelled: false })
  })

  it('MEMBERSHIP_DELETED records the cancellation', async () => {
    await deliver('MEMBERSHIP_DELETED')
    expect(db.rpcCalls[0].args.p_rows[0]).toMatchObject({ user_membership_id: INSTANCE, cancelled_at: '2026-12-02T07:59:01.000Z', is_cancelled: true })
  })

  it('a delivered-twice event makes the same write twice: the key makes it one row', async () => {
    await deliver('MEMBERSHIP_CREATED')
    await deliver('MEMBERSHIP_CREATED')
    expect(db.rpcCalls).toHaveLength(2)
    expect(db.rpcCalls[0].args).toEqual(db.rpcCalls[1].args)
  })

  it('a member the CRM has not matched: recorded with no contact, and the event is still contact_not_found', async () => {
    use({ contact: null })
    const body = await (await deliver('MEMBERSHIP_CREATED')).json()
    expect(body.status).toBe('contact_not_found')
    expect(db.rpcCalls[0].args.p_rows[0]).toMatchObject({ contact_id: null, user_membership_id: INSTANCE, glofox_member_id: MEMBER_ID })
    expect(eventUpdate().payload).toMatchObject({ status: 'contact_not_found', result: { plan_purchase: { ok: true, written: 1 } } })
  })

  it('a payload that names no catalogue membership records nothing and says so', async () => {
    await deliver('MEMBERSHIP_UPDATED', { membership_definition: { type: 'TIME' } })
    expect(db.rpcCalls).toEqual([])
    expect(eventUpdate().payload.result.plan_purchase).toEqual({ ok: true, written: 0, reason: 'no_purchase_in_payload' })
  })

  it.each(['MEMBER_UPDATED', 'BOOKING_CREATED', 'INVOICE_UPDATED'])('%s records no purchase', async (type) => {
    const body = await (await deliver(type)).json()
    expect(body.status).toBe('applied')
    expect(db.rpcCalls).toEqual([])
    expect(eventUpdate().payload.result).not.toHaveProperty('plan_purchase')
  })

  it('a refused write: logged at error level, kept on the event, and the delivery is still applied with a 200', async () => {
    use({ rpcError: { message: 'boom' } })
    const res = await deliver('MEMBERSHIP_CREATED')
    expect(res.status).toBe(200)
    expect((await res.json()).status).toBe('applied')
    expect(logError).toHaveBeenCalledWith('glofox-webhook', 'Glofox plan purchases not recorded', expect.objectContaining({ locationId: LOC, rows: 1 }))
    expect(eventUpdate().payload).toMatchObject({ status: 'applied', result: expect.objectContaining({ plan_purchase: expect.objectContaining({ ok: false, written: 0 }) }) })
    // The member re-fetch still runs: its sync records the instance from the member record.
    expect(applyMemberSync).toHaveBeenCalledTimes(1)
    expect(deadLetterWebhook).not.toHaveBeenCalled()
  })

  it('a write that throws is the same: applied, 200, the member sync still runs', async () => {
    use({ rpcThrows: true })
    const res = await deliver('MEMBERSHIP_CREATED')
    expect(res.status).toBe(200)
    expect((await res.json()).status).toBe('applied')
    expect(applyMemberSync).toHaveBeenCalledTimes(1)
    expect(deadLetterWebhook).not.toHaveBeenCalled()
  })
})
