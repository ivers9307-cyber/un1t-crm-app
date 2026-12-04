import { describe, it, expect, vi } from 'vitest'

vi.mock('../registry', () => ({
  viewerActiveLocationId: vi.fn(() => 'loc1'),
}))

import { agentRequestSubtitle, agentRequestsProvider } from './agent-requests'

function stubDb(rows = []) {
  // The provider now also runs the failed-retryable query (status eq
  // 'failed', with .in/.gte) — this stub answers it with an empty set so
  // the pending-mapping assertions stay focused.
  return {
    from: () => {
      let status = null
      const b = {
        select: () => b,
        eq(col, val) { if (col === 'status') status = val; return b },
        in: () => b,
        gte: () => b,
        order: () => b,
        limit: async () => ({ data: status === 'failed' ? [] : rows, error: null }),
      }
      return b
    },
  }
}

describe('agentRequestsProvider.fetchPending — AGENT-REQ-UX.1 decide-card fields', () => {
  it('exposes contact email/phone and retention flag for the inline card', async () => {
    const db = stubDb([{
      id: 'r1', kind: 'cancellation', details: { reason: 'moving away' },
      customer_note: null, created_at: '2026-08-24T10:00:00Z', location_id: 'loc1',
      channel: 'whatsapp', conversation_id: 'c1', retention_flagged: true,
      contact: { id: 'ct1', name: 'Kim Example', email: 'kim@example.com', phone: '+353870000000' },
    }])
    const { items } = await agentRequestsProvider.fetchPending(db, { activeLocation: { id: 'loc1' } })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      contactId: 'ct1',
      contactEmail: 'kim@example.com',
      contactPhone: '+353870000000',
      retentionFlagged: true,
      conversationId: 'c1',
      channel: 'whatsapp',
    })
  })

  // VISIT-ORIGIN.1
  it('labels where the contact came from, and omits the line when nothing is known', async () => {
    const db = stubDb([
      { id: 'r3', kind: 'class_booking', details: {}, created_at: '2026-10-04T10:00:00Z', location_id: 'loc1',
        contact: { id: 'ct3', name: 'A', ad_provider: 'meta', utm_content: 'why-un1t-city-centre' } },
      { id: 'r4', kind: 'class_booking', details: {}, created_at: '2026-10-04T10:00:00Z', location_id: 'loc1',
        contact: { id: 'ct4', name: 'B', visit_referrer: 'https://l.instagram.com', visit_landing_path: '/hatch-street' } },
      { id: 'r5', kind: 'class_booking', details: {}, created_at: '2026-10-04T10:00:00Z', location_id: 'loc1',
        contact: { id: 'ct5', name: 'C' } },
    ])
    const { items } = await agentRequestsProvider.fetchPending(db, { activeLocation: { id: 'loc1' } })
    expect(items.map((i) => i.contactOrigin)).toEqual(['Meta ad (why-un1t-city-centre)', 'Instagram, landed on /hatch-street', null])
  })

  it('nulls the contact fields when the embed is empty', async () => {
    const db = stubDb([{ id: 'r2', kind: 'class_booking', details: {}, created_at: '2026-08-24T10:00:00Z', location_id: 'loc1' }])
    const { items } = await agentRequestsProvider.fetchPending(db, { activeLocation: { id: 'loc1' } })
    expect(items[0]).toMatchObject({ contactId: null, contactEmail: null, contactPhone: null, retentionFlagged: false })
  })
})

describe('agentRequestSubtitle — paid class booking', () => {
  it('appends a paid marker when the booking was paid', () => {
    const s = agentRequestSubtitle({ kind: 'class_booking', details: { class_name: 'HIIT', class_time: 'Mon 6pm', paid: true, amount_cents: 2900, currency: 'EUR' } })
    expect(s).toBe('HIIT · Mon 6pm · 💳 Paid €29')
  })
  it('omits the marker for a free booking', () => {
    const s = agentRequestSubtitle({ kind: 'class_booking', details: { class_name: 'HIIT', class_time: 'Mon 6pm' } })
    expect(s).toBe('HIIT · Mon 6pm')
  })
})

// AGENT-RETRY.2 — failed executions ride the badge, in their own queue.
function stubDbTwoQueues({ pendingRows = [], failedRows = [] }) {
  // fetchPending/fetchRetryableFailed are distinguished by their status eq.
  return {
    from: () => {
      let status = null
      const b = {
        select: () => b,
        eq(col, val) { if (col === 'status') status = val; return b },
        in: () => b,
        gte: () => b,
        order: () => b,
        limit: async () => ({ data: status === 'failed' ? failedRows : pendingRows, error: null }),
      }
      return b
    },
  }
}

describe('agentRequestsProvider — failed-retryable queue (AGENT-RETRY.2)', () => {
  const user = { activeLocation: { id: 'loc1' } }
  const future = new Date(Date.now() + 3_600_000).toISOString()
  const past = new Date(Date.now() - 3_600_000).toISOString()
  const failedRow = (over = {}) => ({
    id: 'f1', kind: 'class_booking', status: 'failed',
    details: { class_name: 'ENG1NE', starts_at: future, result: { message_code: 'YOU_HAVE_NO_CREDITS_LEFT' } },
    created_at: past, decided_at: past, location_id: 'loc1',
    contact: { id: 'ct1', name: 'Kim Example', email: 'k@x.com', phone: '1' },
    ...over,
  })

  it('ships retry-offered failed rows in failedItems (never items) and counts them', async () => {
    const db = stubDbTwoQueues({
      pendingRows: [{ id: 'p1', kind: 'class_booking', details: {}, created_at: past, location_id: 'loc1' }],
      failedRows: [failedRow()],
    })
    const { count, items, failedItems } = await agentRequestsProvider.fetchPending(db, user)
    expect(items.map(i => i.id)).toEqual(['p1'])
    expect(failedItems.map(i => i.id)).toEqual(['f1'])
    expect(failedItems[0]).toMatchObject({ failed: true, failedAt: past, contactEmail: 'k@x.com' })
    expect(count).toBe(2)
  })

  it('drops failed rows the retryOffered gate refuses (class already started)', async () => {
    const db = stubDbTwoQueues({
      failedRows: [failedRow({ details: { starts_at: past, result: {} } })],
    })
    const { count, failedItems } = await agentRequestsProvider.fetchPending(db, user)
    expect(failedItems).toEqual([])
    expect(count).toBe(0)
  })

  it('countPending agrees with the tab: pending head-count + offered retries', async () => {
    // head-count double: count comes back via the count property.
    const db = {
      from: () => {
        let status = null
        const b = {
          select: (_f, opts) => { b._head = !!opts?.head; return b },
          eq(col, val) { if (col === 'status') status = val; return b },
          in: () => b,
          gte: () => b,
          order: () => b,
          limit: async () => ({ data: status === 'failed' ? [failedRow()] : [], error: null }),
          then(resolve) { resolve({ count: 3, error: null }) }, // head-count await
        }
        return b
      },
    }
    const n = await agentRequestsProvider.countPending(db, user)
    expect(n).toBe(4)
  })
})

// AGENT-FUNNEL-CREDITS.1 — every item carries the account summary + why line.
describe('agentRequestsProvider — account summary enrichment', () => {
  it('items carry accountLine and why, precomputed from the contact embed', async () => {
    const db = stubDb([{
      id: 'p1', kind: 'class_booking', details: { reason: 'prior_attendance' },
      created_at: '2026-08-25T08:30:00Z', location_id: 'loc1',
      contact: {
        id: 'ct1', name: 'Vanessa Schmid', email: 'v@x.com', phone: '1',
        glofox_membership_plan: 'The UN1T Trial', glofox_membership_status: 'trial',
        glofox_membership_state: 'future', trial_credits_remaining: 3,
      },
    }])
    const { items } = await agentRequestsProvider.fetchPending(db, { activeLocation: { id: 'loc1' } })
    expect(items[0].accountLine).toBe('The UN1T Trial (trial, not started) · 3 credits left')
    expect(items[0].why).toMatch(/attended before/i)
  })
})

// EVENT-MOVE.7 — Mia's move request on the /approvals card.
describe('agentRequestSubtitle — event_move', () => {
  it('uses the event-move card summary (web-only module)', () => {
    const s = agentRequestSubtitle({ kind: 'event_move', details: {
      entry_label: 'Ann Example', source_event_name: 'Hyrox Sim', source_event_date: '2099-10-18',
      target_event_name: 'Hyrox Sim', target_event_date: '2099-10-25', target_wave_label: '09:30', price_gap_cents: 1000, currency: 'EUR',
    } })
    expect(s).toBe('Move Ann Example from Hyrox Sim, Sun 18 Oct to Hyrox Sim, Sun 25 Oct 09:30 · €10 difference to collect')
  })
})

// UN1TWRITE.8 — a record-only refund card on the /approvals list.
describe('agentRequestsProvider — refund_request', () => {
  const refundRow = {
    id: 'rf1', kind: 'refund_request', created_at: '2026-10-17T10:00:00Z', location_id: 'loc1',
    details: { provider: 'un1t_online', reason: 'double_payment', amount_cents: 1500, currency: 'EUR', record_only: true },
    contact: { id: 'ct9', name: 'Aoife Test' },
  }

  it("the approvals list labels refund_request 'Refund request'", async () => {
    const { items } = await agentRequestsProvider.fetchPending(stubDb([refundRow]), { activeLocation: { id: 'loc1' } })
    expect(items).toHaveLength(1)
    expect(items[0].title).toBe('Refund request — Aoife Test')
    expect(items[0].kind).toBe('refund_request')
  })

  it('the subtitle names the reason and the amount, and falls back when neither is known', () => {
    expect(agentRequestSubtitle(refundRow)).toBe('Double payment · €15')
    expect(agentRequestSubtitle({ kind: 'refund_request', details: { reason: 'member_request' } })).toBe('Member request')
    expect(agentRequestSubtitle({ kind: 'refund_request', details: {} })).toBe('Refund request')
  })
})
