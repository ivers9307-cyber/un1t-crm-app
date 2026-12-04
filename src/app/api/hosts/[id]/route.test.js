// HOST-CONSENT.1 — PATCH /api/hosts/[id] schema coverage for
// postmark_stream_id, run through the real handler (validateBody + the
// zod schema live in route.js, not re-implemented here).
//
// The regex alone would accept 'broadcast' — it's shaped like a valid
// stream id. RESERVED_POSTMARK_STREAMS + the .refine() reject it because
// typing it into the admin field would silently put the host back on
// UN1T's shared marketing stream (the coupling mig 588 removed). Belt:
// supabase/migrations/589_host_stream_reserved_ids.sql enforces the same
// set at the DB layer.

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/auth', () => ({ getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/hosts', async (orig) => ({ ...(await orig()), loadHostForOrg: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))

import { PATCH, DELETE } from './route.js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { loadHostForOrg, HOST_COLS } from '@/lib/hosts'
import { logError } from '@/lib/log'

const HOST_ID = 'h-1'
const ORG_ID = 'org-1'

// ── chainable fake, modeled on src/app/api/host/emails/[id]/send/route.test.js ──
function makeDb(route) {
  const statements = []
  const db = {
    from(table) {
      const state = { table, ops: [] }
      statements.push(state)
      const b = new Proxy({}, {
        get(_, method) {
          if (method === 'then') {
            const p = Promise.resolve(route(state) ?? {})
            return p.then.bind(p)
          }
          return (...args) => { state.ops.push({ method, args }); return b }
        },
      })
      return b
    },
  }
  return { db, statements }
}

const op = (state, method) => state.ops.find((o) => o.method === method)

// event_hosts.update(...) echoes back the written fields as the "row" —
// simplest way to assert on what the route actually persisted.
function routeFor() {
  return (state) => {
    if (state.table === 'event_hosts') {
      const updateOp = op(state, 'update')
      return { data: { id: HOST_ID, ...updateOp.args[0] }, error: null }
    }
    return {}
  }
}

function makeRequest(body) {
  return new Request(`http://localhost/api/hosts/${HOST_ID}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}
const props = { params: Promise.resolve({ id: HOST_ID }) }

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue({ role: 'manager', activeOrganization: { id: ORG_ID } })
  loadHostForOrg.mockResolvedValue({ id: HOST_ID, organization_id: ORG_ID })
})

describe('PATCH /api/hosts/[id] — postmark_stream_id', () => {
  it('accepts a valid host-owned stream id', async () => {
    const { db } = makeDb(routeFor())
    createServerClient.mockReturnValue(db)
    const res = await PATCH(makeRequest({ postmark_stream_id: 'colm-events' }), props)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.success).toBe(true)
    expect(json.data.postmark_stream_id).toBe('colm-events')
  })

  it('trims surrounding whitespace before storing', async () => {
    const { db } = makeDb(routeFor())
    createServerClient.mockReturnValue(db)
    const res = await PATCH(makeRequest({ postmark_stream_id: ' colm-events ' }), props)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.postmark_stream_id).toBe('colm-events')
  })

  it('rejects an id with uppercase characters', async () => {
    const { db } = makeDb(routeFor())
    createServerClient.mockReturnValue(db)
    const res = await PATCH(makeRequest({ postmark_stream_id: 'Colm-Events' }), props)
    expect(res.status).toBe(400)
  })

  it("rejects Postmark's shared 'broadcast' stream with an explanatory message", async () => {
    const { db } = makeDb(routeFor())
    createServerClient.mockReturnValue(db)
    const res = await PATCH(makeRequest({ postmark_stream_id: 'broadcast' }), props)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.issues?.[0]?.message).toMatch(/shared/)
  })

  it("rejects the reserved 'outbound' and 'inbound' stream ids too", async () => {
    const { db } = makeDb(routeFor())
    createServerClient.mockReturnValue(db)
    for (const reserved of ['outbound', 'inbound']) {
      const res = await PATCH(makeRequest({ postmark_stream_id: reserved }), props)
      expect(res.status).toBe(400)
      const json = await res.json()
      expect(json.issues?.[0]?.message).toMatch(/shared/)
    }
  })

  it('an empty string clears the stream id (stored as null — sends fail closed)', async () => {
    const { db, statements } = makeDb(routeFor())
    createServerClient.mockReturnValue(db)
    const res = await PATCH(makeRequest({ postmark_stream_id: '' }), props)
    expect(res.status).toBe(200)
    const updateOp = op(statements[0], 'update')
    expect(updateOp.args[0].postmark_stream_id).toBeNull()
  })

  it('an explicit null clears the stream id', async () => {
    const { db, statements } = makeDb(routeFor())
    createServerClient.mockReturnValue(db)
    const res = await PATCH(makeRequest({ postmark_stream_id: null }), props)
    expect(res.status).toBe(200)
    const updateOp = op(statements[0], 'update')
    expect(updateOp.args[0].postmark_stream_id).toBeNull()
  })

  it('an empty body 400s with "No fields to update"', async () => {
    const { db } = makeDb(routeFor())
    createServerClient.mockReturnValue(db)
    const res = await PATCH(makeRequest({}), props)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.issues?.[0]?.message).toBe('No fields to update')
  })
})

// HOST-EMAILS.2 — a host that has sent email is kept: mig 593b's trigger
// refuses to delete a sent campaign, and host_campaigns cascades from the host.
describe('DELETE /api/hosts/[id] — a host with sent email is kept', () => {
  const del = () => DELETE(new Request(`http://localhost/api/hosts/${HOST_ID}`, { method: 'DELETE' }), props)
  const route = ({ sent = 0, countError = null, deleteError = null } = {}) => (state) => {
    if (state.table === 'host_campaigns') return { count: sent, error: countError }
    if (state.table === 'event_hosts' && op(state, 'delete')) return { error: deleteError }
    return {}
  }

  it('409s, and deletes nothing, when any campaign is past scheduled', async () => {
    const { db, statements } = makeDb(route({ sent: 2 }))
    createServerClient.mockReturnValue(db)
    const res = await del()
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/has sent emails/)
    expect(statements.some((s) => s.table === 'event_hosts' && op(s, 'delete'))).toBe(false)
    const read = statements.find((s) => s.table === 'host_campaigns')
    expect(op(read, 'eq').args).toEqual(['host_id', HOST_ID])
    expect(op(read, 'not').args).toEqual(['status', 'in', '(draft,scheduled)'])
  })

  it('deletes a host whose campaigns are all drafts or scheduled', async () => {
    const { db, statements } = makeDb(route({ sent: 0 }))
    createServerClient.mockReturnValue(db)
    const res = await del()
    expect(res.status).toBe(200)
    expect(statements.some((s) => s.table === 'event_hosts' && op(s, 'delete'))).toBe(true)
  })

  it('maps the trigger refusal (a send started after the read) to the same 409', async () => {
    const { db } = makeDb(route({ deleteError: { code: '23514', message: 'Host campaign x is sending and cannot be deleted.' } }))
    createServerClient.mockReturnValue(db)
    const res = await del()
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/has sent emails/)
  })

  it('500s when the campaign read fails, rather than guessing', async () => {
    const { db, statements } = makeDb(route({ countError: { message: 'down' } }))
    createServerClient.mockReturnValue(db)
    const res = await del()
    expect(res.status).toBe(500)
    expect(statements.some((s) => s.table === 'event_hosts' && op(s, 'delete'))).toBe(false)
  })
})

// HIREFEE.1 — the host's venue hire fee is set here, beside the booking fee;
// the host row staff read carries the card's display fields and the consent,
// never the Stripe customer or payment method id.
describe('PATCH /api/hosts/[id] — venue_hire_fee_cents', () => {
  it('stores a whole-cent fee, including 0 (off)', async () => {
    for (const cents of [15000, 0]) {
      const { db, statements } = makeDb(routeFor())
      createServerClient.mockReturnValue(db)
      const res = await PATCH(makeRequest({ venue_hire_fee_cents: cents }), props)
      expect(res.status).toBe(200)
      expect(op(statements[0], 'update').args[0]).toEqual({ venue_hire_fee_cents: cents })
    }
  })

  it('400s a fee of 1 to 49 cents (below Stripe\'s smallest charge) with a plain message, before any write', async () => {
    for (const cents of [1, 49]) {
      const { db, statements } = makeDb(routeFor())
      createServerClient.mockReturnValue(db)
      const res = await PATCH(makeRequest({ venue_hire_fee_cents: cents }), props)
      expect(res.status).toBe(400)
      expect(JSON.stringify(await res.json())).toMatch(/at least €0\.50/)
      expect(statements).toHaveLength(0)
    }
    const { db } = makeDb(routeFor())
    createServerClient.mockReturnValue(db)
    expect((await PATCH(makeRequest({ venue_hire_fee_cents: 50 }), props)).status).toBe(200)
  })

  it('400s a negative, fractional or over-the-cap fee before any write', async () => {
    for (const cents of [-1, 10.5, 1000001, '150']) {
      const { db, statements } = makeDb(routeFor())
      createServerClient.mockReturnValue(db)
      const res = await PATCH(makeRequest({ venue_hire_fee_cents: cents }), props)
      expect(res.status).toBe(400)
      expect(statements).toHaveLength(0)
    }
  })
})

describe('HOST_COLS — what a staff client reads of a host', () => {
  const cols = HOST_COLS.split(',').map((c) => c.trim())

  it('carries the hire fee, the card display fields and the consent', () => {
    for (const c of ['venue_hire_fee_cents', 'hire_card_brand', 'hire_card_last4', 'hire_card_exp_month', 'hire_card_exp_year', 'hire_consent_at', 'hire_consent_version']) {
      expect(cols).toContain(c)
    }
  })

  it('never the Stripe customer id or the saved payment method id', () => {
    expect(cols).not.toContain('stripe_customer_id')
    expect(cols).not.toContain('hire_payment_method_id')
  })
})

// HIREFEE.1 — a host with a fee that records money (anything but pending or
// skipped) is kept.
describe('DELETE /api/hosts/[id] — a host with a venue hire fee on record is kept', () => {
  const del = () => DELETE(new Request(`http://localhost/api/hosts/${HOST_ID}`, { method: 'DELETE' }), props)
  const route = (fees, deleteError = null) => (state) => {
    if (state.table === 'host_hire_fees') return fees
    if (state.table === 'host_campaigns') return { count: 0, error: null }
    if (state.table === 'event_hosts' && op(state, 'delete')) return { error: deleteError }
    return {}
  }
  const deleted = (statements) => statements.some((s) => s.table === 'event_hosts' && op(s, 'delete'))

  it('409s and deletes nothing when the host has a charged fee', async () => {
    const { db, statements } = makeDb(route({ data: [{ id: 'fee1', status: 'charged' }], error: null }))
    createServerClient.mockReturnValue(db)
    const res = await del()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ success: false, error: 'This host has a venue hire fee on record and cannot be deleted.' })
    expect(deleted(statements)).toBe(false)
    const read = statements.find((s) => s.table === 'host_hire_fees')
    expect(op(read, 'eq').args).toEqual(['host_id', HOST_ID])
    expect(op(read, 'or').args).toEqual(['status.not.in.(pending,skipped),attempts.neq.0,stripe_payment_intent_id.not.is.null'])
  })
  it.each([
    ['a skipped row that was attempted', { id: 'fee1', status: 'skipped', attempts: 1, stripe_payment_intent_id: null }],
    ['a pending row with a payment recorded', { id: 'fee1', status: 'pending', attempts: 0, stripe_payment_intent_id: 'pi_x' }],
  ])('409s up front, removes nothing and deletes nothing for %s', async (_, fee) => {
    const { db, statements } = makeDb(route({ data: [fee], error: null }))
    createServerClient.mockReturnValue(db)
    const res = await del()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ success: false, error: 'This host has a venue hire fee on record and cannot be deleted.' })
    expect(statements.some((st) => st.table === 'host_hire_fees' && op(st, 'delete'))).toBe(false)
    expect(deleted(statements)).toBe(false)
  })
  it('deletes as before when the only fee row is pending', async () => {
    const { db, statements } = makeDb(route({ data: [{ id: 'fee1', status: 'pending', attempts: 0, stripe_payment_intent_id: null }], error: null }))
    createServerClient.mockReturnValue(db)
    expect((await del()).status).toBe(200)
    expect(deleted(statements)).toBe(true)
  })
  it('refuses the delete when the fee rows cannot be read', async () => {
    const { db, statements } = makeDb(route({ data: null, error: { message: 'boom' } }))
    createServerClient.mockReturnValue(db)
    const res = await del()
    expect(res.status).toBe(500)
    expect((await res.json()).error).not.toMatch(/boom/)
    expect(deleted(statements)).toBe(false)
    expect(logError).toHaveBeenCalled()
  })
  it('a charge landing after the check: the database refuses the delete (HF001) and the answer is the same 409', async () => {
    const { db } = makeDb(route({ data: [], error: null }, { code: 'HF001', message: 'host_hire_fees: a venue hire fee with money recorded (status charging) cannot be deleted' }))
    createServerClient.mockReturnValue(db)
    const res = await del()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ success: false, error: 'This host has a venue hire fee on record and cannot be deleted.' })
  })

  // HIREFEE.2 — mig 900: the fee keys are RESTRICT, so the route removes the
  // host's rows that record nothing (pending, skipped) itself, then the host.
  const feeStatements = (statements) => statements.filter((st) => st.table === 'host_hire_fees')
  it('removes the host\'s pending and skipped fee rows, then deletes the host', async () => {
    const { db, statements } = makeDb(route({ data: [], error: null }))
    createServerClient.mockReturnValue(db)
    expect((await del()).status).toBe(200)
    const removal = feeStatements(statements).find((st) => op(st, 'delete'))
    expect(removal).toBeTruthy()
    expect(op(removal, 'eq').args).toEqual(['host_id', HOST_ID])
    expect(op(removal, 'in').args).toEqual(['status', ['pending', 'skipped']])
    expect(removal.ops.filter((o) => o.method === 'eq').map((o) => o.args)).toContainEqual(['attempts', 0])
    expect(op(removal, 'is').args).toEqual(['stripe_payment_intent_id', null])
    const hostDelete = statements.findIndex((st) => st.table === 'event_hosts' && op(st, 'delete'))
    expect(statements.indexOf(removal)).toBeLessThan(hostDelete)
  })
  it('a failed fee row removal fails the request and deletes no host', async () => {
    const r = route({ data: [], error: null })
    const { db, statements } = makeDb((st) => (st.table === 'host_hire_fees' && op(st, 'delete') ? { error: { message: 'boom', code: 'XX000' } } : r(st)))
    createServerClient.mockReturnValue(db)
    const res = await del()
    expect(res.status).toBe(500)
    expect((await res.json()).error).not.toMatch(/boom/)
    expect(deleted(statements)).toBe(false)
    expect(logError).toHaveBeenCalled()
  })
  it('a fee row that appears after the removal: the foreign key refuses (23503) and the answer is the same 409', async () => {
    const { db } = makeDb(route({ data: [], error: null }, { code: '23503', message: 'update or delete on table "event_hosts" violates foreign key constraint "host_hire_fees_host_id_fkey" on table "host_hire_fees"' }))
    createServerClient.mockReturnValue(db)
    const res = await del()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ success: false, error: 'This host has a venue hire fee on record and cannot be deleted.' })
  })
  it('a foreign key refusal from another table is not read as a fee', async () => {
    const { db } = makeDb(route({ data: [], error: null }, { code: '23503', message: 'violates foreign key constraint "other_fkey" on table "other_table"' }))
    createServerClient.mockReturnValue(db)
    expect((await del()).status).toBe(500)
  })
})
