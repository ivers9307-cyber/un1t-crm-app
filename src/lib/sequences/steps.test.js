// Step handler tests. The bug-prone surface here isn't the
// "happy path send" — those depend on Postmark / WhatsApp
// mocks that mostly tell you whether you wired the SDK
// correctly. The bugs that have actually shipped (or could
// silently ship) live in:
//
//   • field whitelists for update_field + branch — escaping these
//     would let a sequence stamp arbitrary contact columns
//   • branch step pointer logic — wrong then/else step_order
//     would silently route every contact down the wrong arm
//   • branch loop guard — a target ≤ branch's own step_order
//     would create an infinite loop in the runner
//   • webhook url scheme guard — accidentally sending contact PII
//     over plain HTTP because someone typed http:// in the config
//
// Tests focus on those validation surfaces. Send-step send
// mechanics are out of scope for this slice.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { glofoxProvisionStep } from './steps.js'
import { TemplateNotApprovedDeferral, templateStamp } from './template-wait.js'

vi.mock('@/lib/postmark', () => ({
  sendTransactionalEmail: vi.fn(),
  sendMarketingEmail: vi.fn(),
  applyMergeTags: vi.fn((s) => s),
  buildUnsubscribeUrl: vi.fn((contact, baseUrl) => `${baseUrl}/unsubscribe/${contact.id}`),
  appendUnsubscribeFooter: vi.fn((html) => html),
  getLocationInboxReplyTo: vi.fn(async () => 'inbox@loc.test'),
}))
vi.mock('@/lib/app-url', () => ({ getAppUrl: vi.fn(() => 'https://crm.test') }))
// W1.L3a — the sequence's location decides the host its email links land on.
// Defaults to the CRM host so the pre-existing 'https://crm.test' assertions
// keep reading as before; the W1.L3a test overrides it.
vi.mock('@/lib/tenant-host', () => ({ resolveCustomerBaseUrl: vi.fn(async () => 'https://crm.test') }))
vi.mock('@/lib/whatsapp', () => ({
  sendTemplateMessage: vi.fn(),
  buildTemplateComponents: vi.fn(),
  getOrCreateConversation: vi.fn(),
  renderTemplateBody: vi.fn(() => ''),
}))
vi.mock('@/lib/location-branding', () => ({
  getLocationBranding: vi.fn(async () => ({ companyName: 'UN1T' })),
}))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn() }))
vi.mock('./triggers.js', () => ({ triggerSequencesForPipelineStageChange: vi.fn() }))
// The webhook step resolves its host before it dials. No test asks real DNS:
// a name resolves to one public address unless a test says otherwise.
vi.mock('node:dns/promises', async (orig) => ({ ...(await orig()), lookup: vi.fn() }))
// The webhook step dials through undici with its own connection agent. Here
// the agent records how it was built and the dial goes to global.fetch, which
// each case replaces.
const agents = []
vi.mock('undici', () => ({
  Agent: vi.fn(function Agent(options) {
    this.options = options
    this.destroy = vi.fn(async () => {})
    agents.push(this)
  }),
  fetch: (...args) => global.fetch(...args),
}))

const steps = await import('./steps.js')
const { triggerSequencesForPipelineStageChange } = await import('./triggers.js')
const { logWarn } = await import('@/lib/log')
const { resolveCustomerBaseUrl } = await import('@/lib/tenant-host')
const { lookup: dnsLookup } = await import('node:dns/promises')

const PUBLIC_ADDRESS = { address: '93.184.215.14', family: 4 }

beforeEach(() => {
  triggerSequencesForPipelineStageChange.mockReset()
  dnsLookup.mockReset()
  dnsLookup.mockResolvedValue([PUBLIC_ADDRESS])
})

// Helper: chainable Supabase mock with configurable returns.
function mockDb(tables = {}) {
  return {
    from: vi.fn((table) => {
      const t = tables[table] || {}
      const cfg = Array.isArray(t) ? t.shift() : t
      const builder = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        update: vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) })),
        insert: vi.fn().mockResolvedValue({ error: null }),
        single: vi.fn().mockResolvedValue({ data: cfg.single ?? null, error: null }),
        then: (onF) => Promise.resolve({ data: cfg.list ?? [], error: cfg.error ?? null }).then(onF),
      }
      return builder
    }),
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  }
}

// ── update_field ────────────────────────────────────────────────

describe('updateFieldStep — whitelist + cascade', () => {
  const db = { from: vi.fn(() => ({ update: vi.fn(() => ({ eq: vi.fn().mockResolvedValue({}) })) })) }

  it('throws when field is not on the whitelist (security guard)', async () => {
    await expect(steps.updateFieldStep(db, {
      step: { config: { field: 'email_status', value: 'unsubscribed' } },
      contact: { id: 'c1', email_status: 'active' },
    })).rejects.toThrow(/not allowed/)
  })

  it('throws when field is empty / unset', async () => {
    await expect(steps.updateFieldStep(db, {
      step: { config: {} },
      contact: { id: 'c1' },
    })).rejects.toThrow(/not allowed/)
  })

  it('throws when value is not a string and not null', async () => {
    await expect(steps.updateFieldStep(db, {
      step: { config: { field: 'label', value: 42 } },
      contact: { id: 'c1', label: 'VIP' },
    })).rejects.toThrow(/must be a string or null/)
  })

  it('no-ops when newValue === oldValue', async () => {
    const update = vi.fn()
    const noopDb = { from: vi.fn(() => ({ update })) }
    await steps.updateFieldStep(noopDb, {
      step: { config: { field: 'label', value: 'VIP' } },
      contact: { id: 'c1', label: 'VIP' },
    })
    expect(update).not.toHaveBeenCalled()
  })

  it('writes the new value when valid + different', async () => {
    const eqSpy = vi.fn().mockResolvedValue({})
    const updateSpy = vi.fn(() => ({ eq: eqSpy }))
    const writeDb = { from: vi.fn(() => ({ update: updateSpy })) }
    await steps.updateFieldStep(writeDb, {
      step: { config: { field: 'label', value: 'VIP' } },
      contact: { id: 'c1', label: null },
    })
    expect(updateSpy).toHaveBeenCalledWith({ label: 'VIP' })
    expect(eqSpy).toHaveBeenCalledWith('id', 'c1')
  })

  // CLASSIFY.2: lead_status is no longer writable — pipeline_stage_slug
  // is denormalised from deals, not stamped by sequence steps.
  it('rejects lead_status (removed from whitelist in CLASSIFY.2)', async () => {
    await expect(steps.updateFieldStep(db, {
      step: { config: { field: 'lead_status', value: 'member' } },
      contact: { id: 'c1' },
    })).rejects.toThrow(/not allowed/)
  })

  it('rejects pipeline_stage_slug (denormalised, not operator-writable)', async () => {
    await expect(steps.updateFieldStep(db, {
      step: { config: { field: 'pipeline_stage_slug', value: 'active_member' } },
      contact: { id: 'c1' },
    })).rejects.toThrow(/not allowed/)
  })
})

// ── apply_tag ───────────────────────────────────────────────────

describe('applyTagStep — validation + idempotency', () => {
  it('throws when config.tag is missing', async () => {
    await expect(steps.applyTagStep(mockDb(), {
      step: { config: {} },
      contact: { id: 'c1' },
    })).rejects.toThrow(/config\.tag is required/)
  })

  it('caps tag length at 60 chars', async () => {
    const insertSpy = vi.fn().mockResolvedValue({ error: null })
    const db = {
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue({ data: [] }),
        insert: insertSpy,
      })),
    }
    const longTag = 'x'.repeat(80)
    await steps.applyTagStep(db, {
      step: { config: { tag: longTag } },
      contact: { id: 'c1', location_id: 'loc-1' },
      sequence: null,
    })
    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({
      tag: 'x'.repeat(60),
    }))
  })
})

// ── branch ──────────────────────────────────────────────────────

describe('evaluateBranchPredicate', () => {
  const contact = { id: 'c1', pipeline_stage_slug: 'active_member', label: 'VIP', email_status: 'active', sms_status: 'active', marketing_opt_in: true }

  it('throws when predicate is missing', async () => {
    await expect(steps.evaluateBranchPredicate(mockDb(), { contact, predicate: null }))
      .rejects.toThrow(/predicate is required/)
  })

  it('throws on unknown predicate type', async () => {
    await expect(steps.evaluateBranchPredicate(mockDb(), {
      contact, predicate: { type: 'something_made_up' },
    })).rejects.toThrow(/unknown predicate type/)
  })

  describe('has_tag', () => {
    it('returns true when active tag exists', async () => {
      const db = mockDb({ contact_tags: { list: [{ id: 'tag-1' }] } })
      expect(await steps.evaluateBranchPredicate(db, {
        contact, predicate: { type: 'has_tag', tag: 'vip' },
      })).toBe(true)
    })

    it('returns false when tag is absent', async () => {
      const db = mockDb({ contact_tags: { list: [] } })
      expect(await steps.evaluateBranchPredicate(db, {
        contact, predicate: { type: 'has_tag', tag: 'vip' },
      })).toBe(false)
    })

    it('throws when tag is missing/empty', async () => {
      await expect(steps.evaluateBranchPredicate(mockDb(), {
        contact, predicate: { type: 'has_tag', tag: '' },
      })).rejects.toThrow(/tag is required/)
    })
  })

  describe('field_equals', () => {
    it('throws when field is not whitelisted (security guard)', async () => {
      // 'name' is intentionally NOT in the branch field allowlist.
      await expect(steps.evaluateBranchPredicate(mockDb(), {
        contact, predicate: { type: 'field_equals', field: 'name', value: 'X' },
      })).rejects.toThrow(/not allowed/)
    })

    it('returns true when contact[field] === value', async () => {
      expect(await steps.evaluateBranchPredicate(mockDb(), {
        contact, predicate: { type: 'field_equals', field: 'pipeline_stage_slug', value: 'active_member' },
      })).toBe(true)
    })

    it('returns false on mismatch', async () => {
      expect(await steps.evaluateBranchPredicate(mockDb(), {
        contact, predicate: { type: 'field_equals', field: 'pipeline_stage_slug', value: 'dormant' },
      })).toBe(false)
    })
  })

  describe('booked_class_at_studio', () => {
    // Records every chain per table so the test can see exactly what was
    // asked of class_bookings / class_booking_requests.
    function recordingDb({ bookings = [], requests = [], bookingsError = null, requestsError = null } = {}) {
      const calls = { class_bookings: [], class_booking_requests: [] }
      const result = { class_bookings: { data: bookings, error: bookingsError }, class_booking_requests: { data: requests, error: requestsError } }
      return {
        calls,
        from: vi.fn((table) => {
          const ops = []
          calls[table]?.push(ops)
          const builder = {}
          for (const m of ['select', 'eq', 'neq', 'not', 'in', 'is', 'limit', 'gte', 'gt']) {
            builder[m] = vi.fn((...args) => { ops.push([m, ...args]); return builder })
          }
          builder.then = (onF, onR) => Promise.resolve(result[table] || { data: [], error: null }).then(onF, onR)
          return builder
        }),
      }
    }
    const pred = { type: 'booked_class_at_studio' }

    it('is true when the contact has a class booking at the studio, whatever platform it came from', async () => {
      const db = recordingDb({ bookings: [{ id: 'cb-1' }] })
      expect(await steps.evaluateBranchPredicate(db, { contact, predicate: pred, locationId: 'loc-hatch' })).toBe(true)
      const ops = db.calls.class_bookings[0]
      expect(ops).toContainEqual(['eq', 'contact_id', 'c1'])
      expect(ops).toContainEqual(['eq', 'location_id', 'loc-hatch'])
      expect(ops).toContainEqual(['neq', 'status', 'CANCELLED'])
      // A un1t.online booking must count: the read never narrows by platform.
      expect(ops.some(([, col]) => col === 'source_platform')).toBe(false)
      // Booked already: no need to look at the request queue.
      expect(db.calls.class_booking_requests).toHaveLength(0)
    })

    it('is true when the only sign is an in-flight /start request at the studio (not yet synced back)', async () => {
      const db = recordingDb({ bookings: [], requests: [{ id: 'req-1' }] })
      expect(await steps.evaluateBranchPredicate(db, { contact, predicate: pred, locationId: 'loc-hatch' })).toBe(true)
      const ops = db.calls.class_booking_requests[0]
      expect(ops).toContainEqual(['eq', 'contact_id', 'c1'])
      expect(ops).toContainEqual(['eq', 'location_id', 'loc-hatch'])
      expect(ops).toContainEqual(['in', 'status', ['queued', 'processing', 'booked', 'needs_review']])
    })

    it('is false when the contact has neither a booking nor a live request at the studio', async () => {
      const db = recordingDb()
      expect(await steps.evaluateBranchPredicate(db, { contact, predicate: pred, locationId: 'loc-hatch' })).toBe(false)
    })

    describe('has_future_booking_at_studio', () => {
      const NOW = Date.parse('2026-11-03T12:00:00Z')
      const nowIso = new Date(NOW).toISOString()
      const fpred = { type: 'has_future_booking_at_studio' }

      it('futureBookingTrue: a non-cancelled booking after now at the studio is true', async () => {
        const db = recordingDb({ bookings: [{ id: 'cb-1' }] })
        expect(await steps.evaluateBranchPredicate(db, { contact, predicate: fpred, locationId: 'loc-st', nowMs: NOW })).toBe(true)
        const ops = db.calls.class_bookings[0]
        expect(ops).toContainEqual(['gt', 'starts_at', nowIso])
        expect(ops).toContainEqual(['eq', 'location_id', 'loc-st'])
        expect(ops).toContainEqual(['neq', 'status', 'CANCELLED'])
      })

      it('pastBookingOnlyFalse: no future booking and no in-flight request is false', async () => {
        const db = recordingDb()
        expect(await steps.evaluateBranchPredicate(db, { contact, predicate: fpred, locationId: 'loc-st', nowMs: NOW })).toBe(false)
        expect(db.calls.class_booking_requests[0].some(([m]) => m === 'gte')).toBe(false)
      })

      it('pastRequestDoesNotCount: a request whose class is not still to come is false', async () => {
        // The mock returns the same rows whatever is asked, so assert the filter
        // that excludes a stale or null-starts_at request is on the query.
        const db = recordingDb({ bookings: [], requests: [] })
        expect(await steps.evaluateBranchPredicate(db, { contact, predicate: fpred, locationId: 'loc-st', nowMs: NOW })).toBe(false)
        expect(db.calls.class_booking_requests[0]).toContainEqual(['gt', 'starts_at', nowIso])
      })

      it('inFlightRequestCounts: an in-flight request at the studio is true', async () => {
        const db = recordingDb({ requests: [{ id: 'req-1' }] })
        expect(await steps.evaluateBranchPredicate(db, { contact, predicate: fpred, locationId: 'loc-st', nowMs: NOW })).toBe(true)
        expect(db.calls.class_booking_requests[0]).toContainEqual(['in', 'status', ['queued', 'processing', 'booked', 'needs_review']])
        expect(db.calls.class_booking_requests[0]).toContainEqual(['gt', 'starts_at', nowIso])
      })

      it('futureBookingNeedsStudio: no studio throws', async () => {
        await expect(steps.evaluateBranchPredicate(recordingDb(), { contact, predicate: fpred, nowMs: NOW }))
          .rejects.toThrow(/has_future_booking_at_studio: the sequence studio is required/)
      })

      it('throws on a failed read rather than answering false', async () => {
        const db = recordingDb({ bookingsError: { message: 'boom' } })
        await expect(steps.evaluateBranchPredicate(db, { contact, predicate: fpred, locationId: 'loc-st', nowMs: NOW }))
          .rejects.toThrow(/boom/)
      })
    })

    // STILL39SEQ.1 — within_days: only a class in the last N days or still to
    // come (and a request made in the last N days) counts, so an ex-member's
    // old bookings do not read as "booked" for a trial they just bought.
    describe('within_days', () => {
      const NOW = Date.parse('2026-11-03T12:00:00Z')
      const since = new Date(NOW - 8 * 86_400_000).toISOString()

      it('narrows both reads to the window', async () => {
        const db = recordingDb()
        expect(await steps.evaluateBranchPredicate(db, { contact, predicate: { ...pred, within_days: 8 }, locationId: 'loc-st', nowMs: NOW })).toBe(false)
        expect(db.calls.class_bookings[0]).toContainEqual(['gte', 'starts_at', since])
        expect(db.calls.class_booking_requests[0]).toContainEqual(['gte', 'created_at', since])
      })

      it('is true for a booking inside the window', async () => {
        const db = recordingDb({ bookings: [{ id: 'cb-1' }] })
        expect(await steps.evaluateBranchPredicate(db, { contact, predicate: { ...pred, within_days: 8 }, locationId: 'loc-st', nowMs: NOW })).toBe(true)
      })

      it('without within_days, reads every booking as before (no window)', async () => {
        const db = recordingDb()
        await steps.evaluateBranchPredicate(db, { contact, predicate: pred, locationId: 'loc-st', nowMs: NOW })
        expect(db.calls.class_bookings[0].some(([m]) => m === 'gte')).toBe(false)
        expect(db.calls.class_booking_requests[0].some(([m]) => m === 'gte')).toBe(false)
      })

      it('throws on a within_days that is not a whole number from 1 to 365', async () => {
        for (const bad of [0, -1, 1.5, 366, 'x']) {
          await expect(steps.evaluateBranchPredicate(recordingDb(), { contact, predicate: { ...pred, within_days: bad }, locationId: 'loc-st', nowMs: NOW }))
            .rejects.toThrow(/within_days/)
        }
      })
    })

    it('throws without the sequence studio rather than guessing', async () => {
      await expect(steps.evaluateBranchPredicate(recordingDb(), { contact, predicate: pred }))
        .rejects.toThrow(/studio/)
    })

    it('throws on a read error (the runner retries) instead of reading it as "not booked"', async () => {
      await expect(steps.evaluateBranchPredicate(recordingDb({ bookingsError: { message: 'boom' } }), { contact, predicate: pred, locationId: 'loc-hatch' }))
        .rejects.toThrow(/boom/)
      await expect(steps.evaluateBranchPredicate(recordingDb({ requestsError: { message: 'bang' } }), { contact, predicate: pred, locationId: 'loc-hatch' }))
        .rejects.toThrow(/bang/)
    })

    it('processBranchStep hands the studio through to the predicate', async () => {
      const db = recordingDb({ bookings: [{ id: 'cb-1' }] })
      const target = await steps.processBranchStep(db, {
        step: { step_order: 2, config: { predicate: pred, then_step_order: 3, else_step_order: 4 } },
        contact,
        locationId: 'loc-hatch',
      })
      expect(target).toBe(3)
      expect(db.calls.class_bookings[0]).toContainEqual(['eq', 'location_id', 'loc-hatch'])
    })
  })

  // TDSEQ.1 — a studio-scoped recorder: each table answers from a queue (one
  // result per call, last one repeats) and every chain's ops are kept.
  function studioDb(results = {}) {
    const calls = {}
    return {
      calls,
      from: vi.fn((table) => {
        const ops = []
        ;(calls[table] ||= []).push(ops)
        const queue = results[table] || []
        const idx = calls[table].length - 1
        const result = queue[Math.min(idx, queue.length - 1)] || { data: [], error: null }
        const builder = {}
        for (const m of ['select', 'eq', 'neq', 'in', 'is', 'or', 'gt', 'order', 'range', 'limit']) {
          builder[m] = vi.fn((...args) => { ops.push([m, ...args]); return builder })
        }
        builder.maybeSingle = vi.fn(() => { ops.push(['maybeSingle']); return Promise.resolve(result) })
        builder.then = (onF, onR) => Promise.resolve(result).then(onF, onR)
        return builder
      }),
    }
  }

  describe('in_pipeline_stage_at_studio (TDSEQ.1)', () => {
    const pred = { type: 'in_pipeline_stage_at_studio', stages: ['trial_done'] }
    const ok = (data) => ({ data, error: null })

    it('is true when the contact has an OPEN deal at the studio on an enabled board in one of the stages', async () => {
      const db = studioDb({
        pipelines: [ok([{ id: 'pl-hatch' }])],
        pipeline_stages: [ok([{ id: 'st-td' }])],
        deals: [ok([{ id: 'deal-1' }])],
      })
      expect(await steps.evaluateBranchPredicate(db, { contact, predicate: pred, locationId: 'loc-hatch' })).toBe(true)
      const boards = db.calls.pipelines[0]
      expect(boards).toContainEqual(['eq', 'location_id', 'loc-hatch'])
      expect(boards).toContainEqual(['eq', 'enabled', true])
      const stageOps = db.calls.pipeline_stages[0]
      expect(stageOps).toContainEqual(['eq', 'location_id', 'loc-hatch'])
      expect(stageOps).toContainEqual(['in', 'pipeline_id', ['pl-hatch']])
      expect(stageOps).toContainEqual(['in', 'slug', ['trial_done']])
      const dealOps = db.calls.deals[0]
      expect(dealOps).toContainEqual(['eq', 'contact_id', 'c1'])
      expect(dealOps).toContainEqual(['eq', 'location_id', 'loc-hatch'])
      expect(dealOps).toContainEqual(['eq', 'status', 'open'])
      expect(dealOps).toContainEqual(['in', 'stage_id', ['st-td']])
    })

    it('is false when the contact has no open deal in those stages at the studio', async () => {
      const db = studioDb({
        pipelines: [ok([{ id: 'pl-hatch' }])],
        pipeline_stages: [ok([{ id: 'st-td' }])],
        deals: [ok([])],
      })
      expect(await steps.evaluateBranchPredicate(db, { contact, predicate: pred, locationId: 'loc-hatch' })).toBe(false)
    })

    it('is false (no deal read) when the studio has no enabled board, or no such stage on one', async () => {
      const noBoards = studioDb({ pipelines: [ok([])] })
      expect(await steps.evaluateBranchPredicate(noBoards, { contact, predicate: pred, locationId: 'loc-hatch' })).toBe(false)
      expect(noBoards.calls.deals).toBeUndefined()
      const noStage = studioDb({ pipelines: [ok([{ id: 'pl-hatch' }])], pipeline_stages: [ok([])] })
      expect(await steps.evaluateBranchPredicate(noStage, { contact, predicate: pred, locationId: 'loc-hatch' })).toBe(false)
      expect(noStage.calls.deals).toBeUndefined()
    })

    it('never reads contacts.pipeline_stage_slug (the HOME studio\'s board)', async () => {
      const homeSaysTrialDone = { ...contact, pipeline_stage_slug: 'trial_done' }
      const db = studioDb({ pipelines: [ok([{ id: 'pl-hatch' }])], pipeline_stages: [ok([{ id: 'st-td' }])], deals: [ok([])] })
      expect(await steps.evaluateBranchPredicate(db, { contact: homeSaysTrialDone, predicate: pred, locationId: 'loc-hatch' })).toBe(false)
    })

    it('throws on any failed read (the runner retries) instead of guessing', async () => {
      const boom = { data: null, error: { message: 'boards-boom' } }
      await expect(steps.evaluateBranchPredicate(studioDb({ pipelines: [boom] }), { contact, predicate: pred, locationId: 'loc-hatch' }))
        .rejects.toThrow(/boards-boom/)
      await expect(steps.evaluateBranchPredicate(studioDb({ pipelines: [ok([{ id: 'p' }])], pipeline_stages: [{ data: null, error: { message: 'stages-boom' } }] }), { contact, predicate: pred, locationId: 'loc-hatch' }))
        .rejects.toThrow(/stages-boom/)
      await expect(steps.evaluateBranchPredicate(studioDb({ pipelines: [ok([{ id: 'p' }])], pipeline_stages: [ok([{ id: 's' }])], deals: [{ data: null, error: { message: 'deals-boom' } }] }), { contact, predicate: pred, locationId: 'loc-hatch' }))
        .rejects.toThrow(/deals-boom/)
    })

    it('throws without the sequence studio or without stages', async () => {
      await expect(steps.evaluateBranchPredicate(studioDb(), { contact, predicate: pred }))
        .rejects.toThrow(/studio/)
      await expect(steps.evaluateBranchPredicate(studioDb(), { contact, predicate: { type: 'in_pipeline_stage_at_studio', stages: [] }, locationId: 'loc-hatch' }))
        .rejects.toThrow(/stages/)
      await expect(steps.evaluateBranchPredicate(studioDb(), { contact, predicate: { type: 'in_pipeline_stage_at_studio' }, locationId: 'loc-hatch' }))
        .rejects.toThrow(/stages/)
    })
  })

  describe('whatsapp_reply_since_enrolment (TDSEQ.1)', () => {
    const pred = { type: 'whatsapp_reply_since_enrolment' }
    const waContact = { ...contact, wa_phone: '353871234567' }
    const enrolledAt = '2026-10-20T09:00:00.000Z'
    const ok = (data) => ({ data, error: null })
    const orgDb = (over = {}) => studioDb({
      locations: [ok({ id: 'loc-hatch', organization_id: 'org-1' }), ok([{ id: 'loc-hatch' }, { id: 'loc-still' }])],
      whatsapp_conversations: [ok([{ id: 'conv-hatch' }, { id: 'conv-still' }])],
      whatsapp_messages: [ok([{ id: 'm-1' }])],
      ...over,
    })

    it('is true when an INBOUND message landed on any organisation thread after enrolment', async () => {
      const db = orgDb()
      expect(await steps.evaluateBranchPredicate(db, { contact: waContact, predicate: pred, locationId: 'loc-hatch', enrolledAt })).toBe(true)
      expect(db.calls.locations[0]).toContainEqual(['eq', 'id', 'loc-hatch'])
      expect(db.calls.locations[1]).toContainEqual(['eq', 'organization_id', 'org-1'])
      const threads = db.calls.whatsapp_conversations[0]
      expect(threads).toContainEqual(['in', 'location_id', ['loc-hatch', 'loc-still']])
      expect(threads).toContainEqual(['or', 'contact_id.eq.c1,wa_phone.eq.353871234567'])
      const msgs = db.calls.whatsapp_messages[0]
      expect(msgs).toContainEqual(['in', 'conversation_id', ['conv-hatch', 'conv-still']])
      expect(msgs).toContainEqual(['eq', 'direction', 'inbound'])
      expect(msgs).toContainEqual(['gt', 'created_at', enrolledAt])
    })

    it('is false when no inbound message arrived since enrolment', async () => {
      const db = orgDb({ whatsapp_messages: [ok([])] })
      expect(await steps.evaluateBranchPredicate(db, { contact: waContact, predicate: pred, locationId: 'loc-hatch', enrolledAt })).toBe(false)
    })

    it('is false (no message read) when the contact has no thread in the organisation', async () => {
      const db = orgDb({ whatsapp_conversations: [ok([])] })
      expect(await steps.evaluateBranchPredicate(db, { contact: waContact, predicate: pred, locationId: 'loc-hatch', enrolledAt })).toBe(false)
      expect(db.calls.whatsapp_messages).toBeUndefined()
    })

    it('matches threads on contact_id alone when the contact has no usable wa_phone', async () => {
      const db = orgDb()
      await steps.evaluateBranchPredicate(db, { contact: { ...contact, wa_phone: null }, predicate: pred, locationId: 'loc-hatch', enrolledAt })
      expect(db.calls.whatsapp_conversations[0]).toContainEqual(['or', 'contact_id.eq.c1'])
      const odd = orgDb()
      await steps.evaluateBranchPredicate(odd, { contact: { ...contact, wa_phone: '1,location_id.neq.x' }, predicate: pred, locationId: 'loc-hatch', enrolledAt })
      expect(odd.calls.whatsapp_conversations[0]).toContainEqual(['or', 'contact_id.eq.c1'])
    })

    it('uses the studio alone when it has no organisation', async () => {
      const db = orgDb({ locations: [ok({ id: 'loc-hatch', organization_id: null })] })
      expect(await steps.evaluateBranchPredicate(db, { contact: waContact, predicate: pred, locationId: 'loc-hatch', enrolledAt })).toBe(true)
      expect(db.calls.locations).toHaveLength(1)
      expect(db.calls.whatsapp_conversations[0]).toContainEqual(['in', 'location_id', ['loc-hatch']])
    })

    it('throws on any failed read instead of reading it as "no reply"', async () => {
      const bad = (m) => ({ data: null, error: { message: m } })
      await expect(steps.evaluateBranchPredicate(orgDb({ locations: [bad('loc-boom')] }), { contact: waContact, predicate: pred, locationId: 'loc-hatch', enrolledAt }))
        .rejects.toThrow(/loc-boom/)
      await expect(steps.evaluateBranchPredicate(orgDb({ locations: [ok({ id: 'loc-hatch', organization_id: 'org-1' }), bad('org-boom')] }), { contact: waContact, predicate: pred, locationId: 'loc-hatch', enrolledAt }))
        .rejects.toThrow(/org-boom/)
      await expect(steps.evaluateBranchPredicate(orgDb({ whatsapp_conversations: [bad('conv-boom')] }), { contact: waContact, predicate: pred, locationId: 'loc-hatch', enrolledAt }))
        .rejects.toThrow(/conv-boom/)
      await expect(steps.evaluateBranchPredicate(orgDb({ whatsapp_messages: [bad('msg-boom')] }), { contact: waContact, predicate: pred, locationId: 'loc-hatch', enrolledAt }))
        .rejects.toThrow(/msg-boom/)
      await expect(steps.evaluateBranchPredicate(orgDb({ locations: [ok(null)] }), { contact: waContact, predicate: pred, locationId: 'loc-hatch', enrolledAt }))
        .rejects.toThrow(/studio/)
    })

    it('throws without the studio or the enrolment time', async () => {
      await expect(steps.evaluateBranchPredicate(orgDb(), { contact: waContact, predicate: pred, enrolledAt }))
        .rejects.toThrow(/studio/)
      await expect(steps.evaluateBranchPredicate(orgDb(), { contact: waContact, predicate: pred, locationId: 'loc-hatch' }))
        .rejects.toThrow(/enrol/)
      await expect(steps.evaluateBranchPredicate(orgDb(), { contact: waContact, predicate: pred, locationId: 'loc-hatch', enrolledAt: 'not-a-date' }))
        .rejects.toThrow(/enrol/)
    })

    it('processBranchStep hands the enrolment time through to the predicate', async () => {
      const db = orgDb()
      const target = await steps.processBranchStep(db, {
        step: { step_order: 5, config: { predicate: pred, then_step_order: 9, else_step_order: 6 } },
        contact: waContact,
        locationId: 'loc-hatch',
        enrolledAt,
      })
      expect(target).toBe(9)
      expect(db.calls.whatsapp_messages[0]).toContainEqual(['gt', 'created_at', enrolledAt])
    })
  })

  describe('field_in', () => {
    it('throws when field is not whitelisted', async () => {
      await expect(steps.evaluateBranchPredicate(mockDb(), {
        contact, predicate: { type: 'field_in', field: 'email', values: ['a@b.com'] },
      })).rejects.toThrow(/not allowed/)
    })

    it('throws when values is empty', async () => {
      await expect(steps.evaluateBranchPredicate(mockDb(), {
        contact, predicate: { type: 'field_in', field: 'pipeline_stage_slug', values: [] },
      })).rejects.toThrow(/non-empty array/)
    })

    it('returns true when contact[field] is in the values', async () => {
      expect(await steps.evaluateBranchPredicate(mockDb(), {
        contact, predicate: { type: 'field_in', field: 'pipeline_stage_slug', values: ['active_member', 'active_trial'] },
      })).toBe(true)
    })

    it('returns false when contact[field] is not in the values', async () => {
      expect(await steps.evaluateBranchPredicate(mockDb(), {
        contact, predicate: { type: 'field_in', field: 'pipeline_stage_slug', values: ['dormant', 'lapsed'] },
      })).toBe(false)
    })
  })
})

describe('processBranchStep — pointer + loop guard', () => {
  const contact = { id: 'c1', pipeline_stage_slug: 'active_member' }

  it('returns then_step_order when predicate matches', async () => {
    const result = await steps.processBranchStep(mockDb(), {
      step: {
        step_order: 3,
        config: {
          predicate: { type: 'field_equals', field: 'pipeline_stage_slug', value: 'active_member' },
          then_step_order: 5,
          else_step_order: 9,
        },
      },
      contact,
    })
    expect(result).toBe(5)
  })

  it('returns else_step_order when predicate does not match', async () => {
    const result = await steps.processBranchStep(mockDb(), {
      step: {
        step_order: 3,
        config: {
          predicate: { type: 'field_equals', field: 'pipeline_stage_slug', value: 'dormant' },
          then_step_order: 5,
          else_step_order: 9,
        },
      },
      contact,
    })
    expect(result).toBe(9)
  })

  it('falls back to step_order + 1 for then when then_step_order is missing', async () => {
    const result = await steps.processBranchStep(mockDb(), {
      step: {
        step_order: 7,
        config: { predicate: { type: 'field_equals', field: 'pipeline_stage_slug', value: 'active_member' } },
      },
      contact,
    })
    expect(result).toBe(8) // 7 + 1
  })

  it('falls back to step_order + 2 for else when else_step_order is missing', async () => {
    const result = await steps.processBranchStep(mockDb(), {
      step: {
        step_order: 7,
        config: { predicate: { type: 'field_equals', field: 'pipeline_stage_slug', value: 'dormant' } },
      },
      contact,
    })
    expect(result).toBe(9) // 7 + 2
  })

  it('throws when target step_order ≤ branch step_order (loop guard)', async () => {
    await expect(steps.processBranchStep(mockDb(), {
      step: {
        step_order: 5,
        config: {
          predicate: { type: 'field_equals', field: 'pipeline_stage_slug', value: 'active_member' },
          then_step_order: 3, // ← jumps backwards
        },
      },
      contact,
    })).rejects.toThrow(/refusing to loop backwards/)
  })

  it('throws when target step_order === branch step_order (also forbidden)', async () => {
    await expect(steps.processBranchStep(mockDb(), {
      step: {
        step_order: 5,
        config: {
          predicate: { type: 'field_equals', field: 'pipeline_stage_slug', value: 'active_member' },
          then_step_order: 5, // ← same step
        },
      },
      contact,
    })).rejects.toThrow(/loop backwards/)
  })
})

// ── webhook ─────────────────────────────────────────────────────

describe('webhookStep — security guards + method whitelist', () => {
  const ctx = {
    step: { step_order: 1, config: {} },
    contact: { id: 'c1' },
    sequence: { id: 's1', name: 'X' },
    enrollment: { id: 'e1' },
  }

  it('throws when url is missing', async () => {
    await expect(steps.webhookStep(null, { ...ctx, step: { config: {} } }))
      .rejects.toThrow(/config\.url is required/)
  })

  it('throws on plain http:// url (PII exfil guard)', async () => {
    await expect(steps.webhookStep(null, {
      ...ctx,
      step: { ...ctx.step, config: { url: 'http://evil.example/hook' } },
    })).rejects.toThrow(/must start with https:\/\//)
  })

  it('throws on unsupported method', async () => {
    await expect(steps.webhookStep(null, {
      ...ctx,
      step: { ...ctx.step, config: { url: 'https://example.com/h', method: 'CONNECT' } },
    })).rejects.toThrow(/method "CONNECT" not supported/)
  })

  it('throws on non-2xx response', async () => {
    global.fetch = vi.fn(async () => ({
      ok: false, status: 500, text: async () => 'oops',
    }))
    await expect(steps.webhookStep(null, {
      ...ctx,
      step: { ...ctx.step, config: { url: 'https://example.com/h' } },
    })).rejects.toThrow(/webhook returned 500/)
  })

  it('succeeds on 2xx', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, status: 200, text: async () => '' }))
    await expect(steps.webhookStep(null, {
      ...ctx,
      step: { ...ctx.step, config: { url: 'https://example.com/h' } },
    })).resolves.toBeUndefined()
  })

  it('GET method omits body', async () => {
    let observed
    global.fetch = vi.fn(async (url, init) => {
      observed = init
      return { ok: true, status: 200, text: async () => '' }
    })
    await steps.webhookStep(null, {
      ...ctx,
      step: { ...ctx.step, config: { url: 'https://example.com/h', method: 'GET' } },
    })
    expect(observed.body).toBeUndefined()
  })

  it('uses cfg.payload when provided (overrides default)', async () => {
    let observed
    global.fetch = vi.fn(async (url, init) => {
      observed = init
      return { ok: true, status: 200, text: async () => '' }
    })
    await steps.webhookStep(null, {
      ...ctx,
      step: { ...ctx.step, config: {
        url: 'https://example.com/h',
        payload: { custom: 'shape' },
      } },
    })
    expect(JSON.parse(observed.body)).toEqual({ custom: 'shape' })
  })
})

describe('webhookStep — only a public https address is dialled', () => {
  const run = (config) => steps.webhookStep(null, {
    step: { step_order: 1, config },
    contact: { id: 'c1' },
    sequence: { id: 's1', name: 'X' },
    enrollment: { id: 'e1' },
  })

  let realFetch
  beforeEach(() => {
    realFetch = global.fetch
    global.fetch = vi.fn(async () => new Response('', { status: 200 }))
  })
  afterEach(() => { global.fetch = realFetch })

  it.each([
    'https://10.0.0.5/x',
    'https://127.0.0.1/',
    'https://169.254.169.254/latest',
    'https://192.168.1.10:8443/h',
    'https://100.64.0.1/',
    'https://0.0.0.0/',
    'https://2130706433/',
    'https://0x7f.0.0.1/',
    'https://user@10.0.0.5/x',
    'https://[::1]/',
    'https://[fd00::1]/',
    'https://[fe80::1]/',
    'https://[::ffff:10.0.0.5]/',
  ])('refuses %s, an address that is not public, without dialling', async (url) => {
    await expect(run({ url, method: 'GET' })).rejects.toThrow(/public internet address/)
    expect(global.fetch).not.toHaveBeenCalled()
    expect(dnsLookup).not.toHaveBeenCalled()
  })

  it('refuses a name that resolves to a private address', async () => {
    dnsLookup.mockResolvedValue([{ address: '10.0.0.5', family: 4 }])
    await expect(run({ url: 'https://hooks.example.com/h' })).rejects.toThrow(/public internet address/)
    expect(dnsLookup).toHaveBeenCalledWith('hooks.example.com', { all: true })
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('refuses a name when any one of its addresses is not public', async () => {
    dnsLookup.mockResolvedValue([PUBLIC_ADDRESS, { address: 'fd00::1', family: 6 }])
    await expect(run({ url: 'https://hooks.example.com/h' })).rejects.toThrow(/public internet address/)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('refuses a name that resolves to nothing, or cannot be looked up', async () => {
    dnsLookup.mockResolvedValue([])
    await expect(run({ url: 'https://hooks.example.com/h' })).rejects.toThrow(/public internet address/)
    dnsLookup.mockRejectedValue(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }))
    await expect(run({ url: 'https://hooks.example.com/h' })).rejects.toThrow(/could not be looked up/)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('refuses a url that is https in name only', async () => {
    await expect(run({ url: 'https://' })).rejects.toThrow(/not a valid https url/)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('dials a name whose every address is public, and follows no redirect', async () => {
    dnsLookup.mockResolvedValue([PUBLIC_ADDRESS, { address: '2606:2800:21f:cb07:6820:80da:af6b:8b2c', family: 6 }])
    await run({ url: 'https://hooks.example.com/h?x=1' })
    expect(global.fetch).toHaveBeenCalledTimes(1)
    const [dialled, init] = global.fetch.mock.calls[0]
    expect(String(dialled)).toBe('https://hooks.example.com/h?x=1')
    expect(init.redirect).toBe('manual')
  })

  it('connects only to the addresses it judged, whatever the name answers later', async () => {
    agents.length = 0
    dnsLookup.mockResolvedValue([PUBLIC_ADDRESS])
    // The name changes its answer the moment the step has looked it up.
    global.fetch = vi.fn(async () => {
      dnsLookup.mockResolvedValue([{ address: '169.254.169.254', family: 4 }])
      return new Response('', { status: 200 })
    })
    await run({ url: 'https://hooks.example.com/h' })

    expect(agents).toHaveLength(1)
    const [, init] = global.fetch.mock.calls[0]
    expect(init.dispatcher).toBe(agents[0])
    // The socket asks this function where to connect, never DNS again.
    const socketLookup = agents[0].options?.connect?.lookup
    expect(typeof socketLookup).toBe('function')
    const answer = await new Promise((resolve, reject) => {
      socketLookup('hooks.example.com', { all: true }, (err, list) => (err ? reject(err) : resolve(list)))
    })
    expect(answer).toEqual([PUBLIC_ADDRESS])
    expect(dnsLookup).toHaveBeenCalledTimes(1)
    expect(agents[0].destroy).toHaveBeenCalled()
  })

  it.each([301, 302, 303, 307, 308])('fails the step on a %i redirect, and quotes nothing from it', async (status) => {
    global.fetch = vi.fn(async () => new Response('INTERNAL-MARKER', {
      status, headers: { location: 'http://127.0.0.1:18080/' },
    }))
    const failure = await run({ url: 'https://hooks.example.com/h' }).catch((e) => e)
    expect(failure).toBeInstanceOf(Error)
    expect(failure.message).toMatch(/redirect/)
    expect(failure.message).not.toMatch(/INTERNAL-MARKER|127\.0\.0\.1/)
    expect(global.fetch).toHaveBeenCalledTimes(1)
  })
})

describe('webhookStep — bounded in time and size', () => {
  const run = (config) => steps.webhookStep(null, {
    step: { step_order: 1, config },
    contact: { id: 'c1' },
    sequence: { id: 's1', name: 'X' },
    enrollment: { id: 'e1' },
  })
  // What the step has done so far: its error message, 'sent', or 'still waiting'.
  const watch = (step) => {
    const seen = { outcome: 'still waiting' }
    step.then(() => { seen.outcome = 'sent' }, (e) => { seen.outcome = e.message })
    return seen
  }
  // A body of `chunks` 64 KB pieces that counts how much of it was asked for.
  const bigBody = (chunks) => {
    const seen = { pulls: 0, cancelled: false }
    const stream = new ReadableStream({
      pull(controller) {
        seen.pulls += 1
        if (seen.pulls > chunks) controller.close()
        else controller.enqueue(new Uint8Array(64 * 1024).fill(120))
      },
      cancel() { seen.cancelled = true },
    }, { highWaterMark: 0 })
    return { stream, seen }
  }

  let realFetch
  beforeEach(() => { realFetch = global.fetch })
  afterEach(() => {
    global.fetch = realFetch
    vi.useRealTimers()
  })

  it('fails the step after ten seconds when the endpoint withholds its response', async () => {
    vi.useFakeTimers()
    // A response that never comes: only an abort ends it.
    global.fetch = vi.fn((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal.reason))
    }))
    const step = watch(run({ url: 'https://hooks.example.com/h' }))
    await vi.advanceTimersByTimeAsync(9_000)
    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(step.outcome).toBe('still waiting')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(step.outcome).toMatch(/webhook fetch failed: .*timed out/)
  })

  it('fails the step after ten seconds when the host lookup does not answer', async () => {
    vi.useFakeTimers()
    dnsLookup.mockReturnValue(new Promise(() => {}))
    global.fetch = vi.fn(async () => new Response('', { status: 200 }))
    const step = watch(run({ url: 'https://hooks.example.com/h' }))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(step.outcome).toMatch(/timed out/)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('reads only the start of an error body', async () => {
    const { stream, seen } = bigBody(200)
    global.fetch = vi.fn(async () => new Response(stream, { status: 500 }))
    const failure = await run({ url: 'https://hooks.example.com/h' }).catch((e) => e)
    expect(failure.message).toMatch(/^webhook returned 500: x{200}$/)
    expect(seen.pulls).toBeLessThan(5)
    expect(seen.cancelled).toBe(true)
  })

  it('leaves the body of a success unread', async () => {
    const { stream, seen } = bigBody(200)
    global.fetch = vi.fn(async () => new Response(stream, { status: 200 }))
    await expect(run({ url: 'https://hooks.example.com/h' })).resolves.toBeUndefined()
    expect(seen.pulls).toBeLessThan(5)
    expect(seen.cancelled).toBe(true)
  })
})

// ── internal_task ───────────────────────────────────────────────

describe('internalTaskStep — validation', () => {
  it('throws when subject is missing', async () => {
    const db = mockDb()
    await expect(steps.internalTaskStep(db, {
      step: { config: {} },
      contact: { id: 'c1', location_id: 'loc-1' },
      sequence: null,
    })).rejects.toThrow(/subject is required/)
  })

  it('caps subject at 200 chars and note at 4000', async () => {
    const insertSpy = vi.fn().mockResolvedValue({})
    const db = { from: vi.fn(() => ({ insert: insertSpy })) }
    await steps.internalTaskStep(db, {
      step: {
        config: {
          subject: 'x'.repeat(300),
          note: 'y'.repeat(5000),
        },
      },
      contact: { id: 'c1', location_id: 'loc-1' },
      sequence: { id: 's1', location_id: 'loc-1' },
    })
    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({
      subject: 'x'.repeat(200),
      note: 'y'.repeat(4000),
    }))
  })

  it('uses the sequence location_id when present', async () => {
    const insertSpy = vi.fn().mockResolvedValue({})
    const db = { from: vi.fn(() => ({ insert: insertSpy })) }
    await steps.internalTaskStep(db, {
      step: { config: { subject: 'Call them' } },
      contact: { id: 'c1', location_id: 'loc-CONTACT' },
      sequence: { id: 's1', location_id: 'loc-SEQUENCE' },
    })
    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({
      location_id: 'loc-SEQUENCE',
    }))
  })
})

// ── move_pipeline_stage (RETIRED, FUNNEL.1) ──────────────────────
//
// Stage placement is classifier-derived; the handler must no-op (no
// deals write, ever) AND resolve so a legacy step row advances past
// the step. A throwing handler would wedge the enrolment on the same
// step forever — the SEQ-LOOP-FIX failed-advance incident class.
describe('movePipelineStageStep — retired: no-op + always advance', () => {
  it('never touches deals, logs a retired-step timeline entry, and resolves', async () => {
    const insertSpy = vi.fn().mockResolvedValue({})
    const dealsUpdateSpy = vi.fn()
    const db = {
      from: vi.fn((table) => {
        if (table === 'deals') return { update: dealsUpdateSpy }
        return { insert: insertSpy }
      }),
    }
    await expect(steps.movePipelineStageStep(db, {
      step: { config: { stage_slug: 'conversion_ready' } },
      contact: { id: 'c1', location_id: 'loc1' },
      sequence: { id: 's1', name: 'Trial engaged', location_id: 'loc1' },
    })).resolves.toBeUndefined()
    expect(dealsUpdateSpy).not.toHaveBeenCalled()
    expect(db.from).not.toHaveBeenCalledWith('deals')
    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({
      contact_id: 'c1',
      location_id: 'loc1',
      kind: 'event',
      type: 'pipeline',
      subject: expect.stringMatching(/retired \(FUNNEL\.1\)/),
      note: expect.stringContaining("'conversion_ready'"),
    }))
  })

  it('resolves even with an empty config AND a failing timeline insert (never wedge the runner)', async () => {
    const db = {
      from: vi.fn(() => ({ insert: vi.fn().mockRejectedValue(new Error('activities down')) })),
    }
    await expect(steps.movePipelineStageStep(db, {
      step: { config: {} },
      contact: { id: 'c1', location_id: 'loc1' },
      sequence: null,
    })).resolves.toBeUndefined()
  })
})

// ── glofoxProvisionStep (AUTOMATIONS Phase 1) ────────────────────

describe('glofoxProvisionStep', () => {
  it('calls findOrCreate in create-and-trial mode with source=automation at the sequence location', async () => {
    const calls = []
    const fake = async (args) => { calls.push(args); return { status: 'created' } }
    await glofoxProvisionStep({}, {
      contact: { id: 'c1', location_id: 'loc-from-contact', email: 'a@b.com', first_name: 'A', last_name: 'B' },
      sequence: { id: 's1', location_id: 'loc-1' },
      _findOrCreateGlofoxMember: fake,
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      locationId: 'loc-1',
      createIfMissing: true,
      attachTrial: true,
      source: 'automation',
    })
    expect(calls[0].contact.id).toBe('c1')
  })

  it('falls back to the contact location when the sequence has none', async () => {
    const calls = []
    const fake = async (args) => { calls.push(args); return { status: 'linked' } }
    await glofoxProvisionStep({}, {
      contact: { id: 'c1', location_id: 'loc-contact', email: 'a@b.com' },
      sequence: {},
      _findOrCreateGlofoxMember: fake,
    })
    expect(calls[0].locationId).toBe('loc-contact')
  })

  it('does not throw when findOrCreate reports a failed status', async () => {
    const fake = async () => ({ status: 'failed', error: 'missing first_name or last_name' })
    await expect(glofoxProvisionStep({}, {
      contact: { id: 'c2', location_id: 'loc-1', email: 'x@y.com' },
      sequence: { id: 's1', location_id: 'loc-1' },
      _findOrCreateGlofoxMember: fake,
    })).resolves.toBeUndefined()
  })
})

// SEQ-LOOP-FIX (2026-07-02) — send-step handlers must return OUR send-log
// row uuid, never a provider id. sequence_enrollments.last_step_send_id is a
// uuid column; returning Meta's "wamid.…" (or a Twilio "SM…" sid) made the
// runner's cursor-advance update fail with 22P02 — silently — so the claim
// lease expired and the step RE-SENT every ~10 minutes (live double-send).
describe('send-step return ids are row uuids, never provider ids (re-send loop guard)', () => {
  const WA_TEMPLATE = { id: 't1', status: 'APPROVED', location_id: 'loc-1', name: 'book_first_visit', language: 'en', components: [] }

  function sendStepDb({ msgRowResult, activityRowId } = {}) {
    return {
      from: (table) => {
        if (table === 'whatsapp_templates') return { select: () => ({ eq: () => ({ single: async () => ({ data: WA_TEMPLATE }) }) }) }
        if (table === 'whatsapp_messages') return { insert: () => ({ select: () => ({ single: async () => (msgRowResult ?? { data: { id: 'aaaaaaaa-0000-0000-0000-000000000001' } }) }) }) }
        if (table === 'locations') return { select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'loc-1', name: 'Stillorgan', twilio_alpha_sender_id: 'UN1T' } }) }) }) }
        if (table === 'activities') return { insert: () => ({ select: () => ({ single: async () => ({ data: { id: activityRowId ?? 'bbbbbbbb-0000-0000-0000-000000000002' } }) }) }) }
        throw new Error(`unexpected table ${table}`)
      },
      rpc: async () => ({}),
    }
  }

  it('whatsapp step returns the whatsapp_messages row id, NOT the Meta wamid', async () => {
    const wa = await import('@/lib/whatsapp')
    wa.sendTemplateMessage.mockResolvedValue({ messageId: 'wamid.PROVIDER==' })
    wa.buildTemplateComponents.mockReturnValue([])
    wa.getOrCreateConversation.mockResolvedValue('conv-1')
    const out = await steps.sendWhatsappStep(sendStepDb(), {
      step: { id: 'step-1', whatsapp_template_id: 't1', whatsapp_variables: {} },
      sequence: { id: 'seq-1', location_id: 'loc-1' },
      contact: { id: 'c1', wa_phone: '353860000000', whatsapp_marketing: true, wa_status: 'active', contact_location_preferences: [{ location_id: 'loc-1', whatsapp_marketing: true, email_marketing: true, sms_marketing: true }] },
    })
    expect(out).toBe('aaaaaaaa-0000-0000-0000-000000000001')
    expect(String(out)).not.toContain('wamid')
  })

  it('whatsapp step returns null when the message-log insert yields no row (never the wamid)', async () => {
    const wa = await import('@/lib/whatsapp')
    wa.sendTemplateMessage.mockResolvedValue({ messageId: 'wamid.PROVIDER==' })
    wa.buildTemplateComponents.mockReturnValue([])
    wa.getOrCreateConversation.mockResolvedValue('conv-1')
    const out = await steps.sendWhatsappStep(sendStepDb({ msgRowResult: { data: null, error: { message: 'insert failed' } } }), {
      step: { id: 'step-1', whatsapp_template_id: 't1', whatsapp_variables: {} },
      sequence: { id: 'seq-1', location_id: 'loc-1' },
      contact: { id: 'c1', wa_phone: '353860000000', whatsapp_marketing: true, wa_status: 'active', contact_location_preferences: [{ location_id: 'loc-1', whatsapp_marketing: true, email_marketing: true, sms_marketing: true }] },
    })
    expect(out).toBeNull()
  })
})

// ── COMMS-AUDIT 2026-07-10 (SEQ batch) — WhatsApp step consent gate,
// location routing, and graceful skips ────────────────────────────
//
// Production incident this locks down: 11 of 17 enrollments of the live
// "New Lead – First Class Booking Nudge" sequence were auto-paused because
// a contact with no wa_phone made sendWhatsappStep THROW — error_count hit
// MAX_ERRORS and the enrolment wedged. Per-contact data/consent conditions
// must be recorded SKIPS (resolve null → the scheduler advances the cursor
// exactly once through its normal path), never errors. Sequence-config
// faults (missing/unapproved template) still throw — the operator must fix
// those, and the error path is how they surface.
describe('sendWhatsappStep — send-time consent gate + graceful skips (COMMS-AUDIT)', () => {
  const WA_TEMPLATE = { id: 't1', status: 'APPROVED', location_id: 'loc-1', name: 'book_first_visit', language: 'en', components: [] }
  const step = { id: 'step-1', step_order: 2, whatsapp_template_id: 't1', whatsapp_variables: {} }
  const sequence = { id: 'seq-1', name: 'New Lead – First Class Booking Nudge', location_id: 'loc-1' }
  const consentedContact = {
    id: 'c1', location_id: 'loc-1', wa_phone: '353860000000',
    whatsapp_marketing: true, wa_status: 'active',
    // LOCCOMMS.5 — steps gate on the row for sequence.location_id.
    contact_location_preferences: [{ location_id: 'loc-1', email_marketing: true, sms_marketing: true, whatsapp_marketing: true }],
  }

  function consentDb({ failActivityInsert = false } = {}) {
    const activityInserts = []
    const rpcCalls = []
    return {
      activityInserts,
      rpcCalls,
      from(table) {
        if (table === 'activities') {
          return {
            insert: (row) => {
              if (failActivityInsert) return Promise.reject(new Error('activities down'))
              activityInserts.push(row)
              return Promise.resolve({ error: null })
            },
          }
        }
        if (table === 'whatsapp_templates') return { select: () => ({ eq: () => ({ single: async () => ({ data: WA_TEMPLATE }) }) }) }
        if (table === 'whatsapp_messages') return { insert: () => ({ select: () => ({ single: async () => ({ data: { id: 'aaaaaaaa-0000-0000-0000-000000000001' } }) }) }) }
        // TENANT.8 (item 3b) — sendWhatsappStep now fetches the sequence's
        // location for the bundle gate. `features: {}` = every bundle/key on.
        if (table === 'locations') return { select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'loc-1', features: {} } }) }) }) }
        throw new Error(`unexpected table ${table}`)
      },
      rpc(name) { rpcCalls.push(name); return Promise.resolve({ data: null, error: null }) },
    }
  }

  let wa
  beforeEach(async () => {
    wa = await import('@/lib/whatsapp')
    wa.sendTemplateMessage.mockReset()
    wa.sendTemplateMessage.mockResolvedValue({ messageId: 'wamid.X==' })
    wa.buildTemplateComponents.mockReset()
    wa.buildTemplateComponents.mockReturnValue([])
    wa.getOrCreateConversation.mockResolvedValue('conv-1')
    // PAYLINK.6 — buildTemplateComponents/renderTemplateBody's call args are
    // asserted below; without a reset each test's call index would include
    // every prior test's calls (mockReturnValue alone doesn't clear history).
    wa.renderTemplateBody.mockClear()
    // PAYLINK.7 — logWarn is asserted below; clear so a prior test's calls
    // don't leak into the assertion.
    logWarn.mockClear()
  })

  it('missing wa_phone → recorded skip (resolves null, nothing sent, no throw)', async () => {
    const db = consentDb()
    const out = await steps.sendWhatsappStep(db, {
      step, sequence, contact: { ...consentedContact, wa_phone: null },
    })
    expect(out).toBeNull()
    expect(wa.sendTemplateMessage).not.toHaveBeenCalled()
    expect(db.activityInserts).toHaveLength(1)
    expect(db.activityInserts[0]).toMatchObject({
      contact_id: 'c1',
      location_id: 'loc-1',
    })
    expect(db.activityInserts[0].subject).toMatch(/skipped/i)
    expect(`${db.activityInserts[0].subject} ${db.activityInserts[0].note}`).toMatch(/whatsapp phone/i)
  })

  it('per-location whatsapp consent not true → recorded skip (mirrors the broadcast gate)', async () => {
    // LOCCOMMS.5 — the gate moved from the denormalised global column to the
    // row for sequence.location_id. Same intent, expressed where consent now
    // actually lives.
    for (const whatsapp_marketing of [false, null, undefined]) {
      const db = consentDb()
      const out = await steps.sendWhatsappStep(db, {
        step, sequence, contact: {
          ...consentedContact,
          contact_location_preferences: [{ location_id: 'loc-1', whatsapp_marketing, email_marketing: true, sms_marketing: true }],
        },
      })
      expect(out).toBeNull()
      expect(db.activityInserts).toHaveLength(1)
    }
    expect(wa.sendTemplateMessage).not.toHaveBeenCalled()
  })

  it.each(['opted_out', 'blocked', 'undeliverable'])(
    'wa_status %s → recorded skip (a mid-sequence STOP must never get another WA step)',
    async (wa_status) => {
      const db = consentDb()
      const out = await steps.sendWhatsappStep(db, {
        step, sequence, contact: { ...consentedContact, wa_status },
      })
      expect(out).toBeNull()
      expect(wa.sendTemplateMessage).not.toHaveBeenCalled()
      expect(db.activityInserts).toHaveLength(1)
      expect(`${db.activityInserts[0].subject} ${db.activityInserts[0].note}`).toContain(wa_status)
    },
  )

  it('a skip does not bump the per-step sent metric', async () => {
    const db = consentDb()
    await steps.sendWhatsappStep(db, {
      step, sequence, contact: { ...consentedContact, wa_phone: null },
    })
    expect(db.rpcCalls).toEqual([])
  })

  it('a skip still resolves even when the activities insert fails (never wedge the runner)', async () => {
    const db = consentDb({ failActivityInsert: true })
    await expect(steps.sendWhatsappStep(db, {
      step, sequence, contact: { ...consentedContact, wa_phone: null },
    })).resolves.toBeNull()
  })

  it('consented contact sends, routed from the sequence location (locationId opt → whatsapp_numbers row, not env fallback)', async () => {
    const db = consentDb()
    const out = await steps.sendWhatsappStep(db, { step, sequence, contact: consentedContact })
    expect(out).toBe('aaaaaaaa-0000-0000-0000-000000000001')
    expect(wa.sendTemplateMessage).toHaveBeenCalledWith(
      '353860000000',
      'book_first_visit',
      'en',
      [],
      { locationId: 'loc-1' },
    )
    // STEPSENTRPC.1 — no per-step counter RPC (increment_step_sent never existed).
    expect(db.rpcCalls).toEqual([])
  })

  it('a missing template still throws (sequence-config fault → operator must fix; error path is correct)', async () => {
    const db = {
      from: (table) => {
        if (table === 'whatsapp_templates') return { select: () => ({ eq: () => ({ single: async () => ({ data: null }) }) }) }
        if (table === 'locations') return { select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'loc-1', features: {} } }) }) }) }
        throw new Error(`unexpected table ${table}`)
      },
      rpc: async () => ({}),
    }
    await expect(steps.sendWhatsappStep(db, { step, sequence, contact: consentedContact }))
      .rejects.toThrow(/template not found/)
  })

  describe('PIPEBUILD.1b — unapproved template', () => {
    const tplDb = (tpl) => ({
      from: (table) => {
        if (table === 'whatsapp_templates') return { select: () => ({ eq: () => ({ single: async () => ({ data: tpl }) }) }) }
        if (table === 'locations') return { select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'loc-1', features: {} } }) }) }) }
        throw new Error(`unexpected table ${table}`)
      },
      rpc: async () => ({}),
    })
    const run = (tpl) => steps.sendWhatsappStep(tplDb(tpl), { step, sequence, contact: consentedContact })

    it('pendingTemplateThrowsDeferral', async () => {
      const err = await run({ id: 't1', name: 'tpl', status: 'PENDING', location_id: 'loc-1' }).catch(e => e)
      expect(err).toBeInstanceOf(TemplateNotApprovedDeferral)
      expect(err.status).toBe('PENDING')
    })
    it('pausedByMetaThrowsDeferral', async () => {
      const err = await run({ id: 't1', name: 'tpl', status: 'PAUSED', location_id: 'loc-1' }).catch(e => e)
      expect(err).toBeInstanceOf(TemplateNotApprovedDeferral)
      expect(err.status).toBe('PAUSED')
    })
    it('rejectedTemplateThrowsStampedError', async () => {
      const err = await run({ id: 't1', name: 'tpl', status: 'REJECTED', location_id: 'loc-1' }).catch(e => e)
      expect(err).not.toBeInstanceOf(TemplateNotApprovedDeferral)
      expect(err).toBeInstanceOf(Error)
      expect(err.message.startsWith(templateStamp(step.whatsapp_template_id))).toBe(true)
    })
    // PIPEBUILD.1g — another studio's template errors whatever its status: a
    // PENDING one must not wait 48 h for an approval that cannot wake it.
    it('pendingTemplateFromAnotherStudioThrowsStampedError', async () => {
      const err = await run({ id: 't1', name: 'tpl', status: 'PENDING', location_id: 'loc-OTHER' }).catch(e => e)
      expect(err).not.toBeInstanceOf(TemplateNotApprovedDeferral)
      expect(err).toBeInstanceOf(Error)
      expect(err.message).toBe(`${templateStamp(step.whatsapp_template_id)}WhatsApp template belongs to a different location than the sequence.`)
    })
  })

  it('PAYLINK.6 — a pay-link template with no link on the run is a recorded skip, not a send', async () => {
    const db = consentDb()
    const payStep = { ...step, whatsapp_variables: { '1': 'first_name', '2': 'pay_amount', url_button: 'pay_link_suffix' } }
    const out = await steps.sendWhatsappStep(db, {
      step: payStep, sequence, contact: consentedContact,
      enrollment: { id: 'e1', source_type: 'invoice_past_due', metadata: { payment: { invoice_id: 'inv-1', link: null, link_suffix: null, amount: '', error: 'not_retriable' } } },
    })
    expect(out).toBeNull()
    expect(wa.sendTemplateMessage).not.toHaveBeenCalled()
    expect(`${db.activityInserts[0].subject} ${db.activityInserts[0].note}`).toMatch(/no payment link/i)
  })

  it('PAYLINK.6 — a link with no amount is also a recorded skip (the approved body reads "payment of {{2}}")', async () => {
    const db = consentDb()
    const payStep = { ...step, whatsapp_variables: { '1': 'first_name', '2': 'pay_amount', url_button: 'pay_link_suffix' } }
    const out = await steps.sendWhatsappStep(db, {
      step: payStep, sequence, contact: consentedContact,
      enrollment: { id: 'e1', source_type: 'invoice_past_due', metadata: { payment: { invoice_id: 'inv-1', link: 'https://pay.test/inv-1', link_suffix: 'inv-1', amount: '', error: null } } },
    })
    expect(out).toBeNull()
    expect(wa.sendTemplateMessage).not.toHaveBeenCalled()
    expect(`${db.activityInserts[0].subject} ${db.activityInserts[0].note}`).toMatch(/no payment amount/i)
  })

  it('PAYLINK.6 — with a link on the run the payment rides into buildTemplateComponents and renderTemplateBody opts', async () => {
    const db = consentDb()
    const payStep = { ...step, whatsapp_variables: { '1': 'first_name', '2': 'pay_amount', url_button: 'pay_link_suffix' } }
    const payment = { invoice_id: 'inv-1', link: 'https://pay.test/inv-1', link_suffix: 'inv-1', amount: '€209', retriable: true }
    await steps.sendWhatsappStep(db, {
      step: payStep, sequence, contact: consentedContact,
      enrollment: { id: 'e1', source_type: 'invoice_past_due', metadata: { payment } },
    })
    expect(wa.sendTemplateMessage).toHaveBeenCalledTimes(1)
    expect(wa.buildTemplateComponents.mock.calls[0][4]).toMatchObject({ payment })
    expect(wa.renderTemplateBody.mock.calls[0][3]).toMatchObject({ payment })
  })

  it('PAYLINK.6 — a template that does not use the pay-link button ignores the run entirely (no skip)', async () => {
    const db = consentDb()
    await steps.sendWhatsappStep(db, {
      step, sequence, contact: consentedContact,
      enrollment: { id: 'e1', source_type: 'invoice_past_due', metadata: { payment: { invoice_id: 'inv-1', link: null, link_suffix: null, amount: '' } } },
    })
    expect(wa.sendTemplateMessage).toHaveBeenCalledTimes(1)
  })

  it('PAYLINK.6b — a dunning enrolment with no metadata at all still skips the pay-link step (every in-flight run on deploy day)', async () => {
    const db = consentDb()
    const payStep = { ...step, whatsapp_variables: { '1': 'first_name', '2': 'pay_amount', url_button: 'pay_link_suffix' } }
    const out = await steps.sendWhatsappStep(db, {
      step: payStep, sequence, contact: consentedContact,
      enrollment: { id: 'e1', source_type: 'invoice_past_due' },
    })
    expect(out).toBeNull()
    expect(wa.sendTemplateMessage).not.toHaveBeenCalled()
    expect(`${db.activityInserts[0].subject} ${db.activityInserts[0].note}`).toMatch(/no payment link/i)
  })

  it('PAYLINK.6b — a pay-link step with no pay_amount in its mapping sends even with an empty amount on the run', async () => {
    const db = consentDb()
    const payStep = { ...step, whatsapp_variables: { '1': 'first_name', url_button: 'pay_link_suffix' } }
    const out = await steps.sendWhatsappStep(db, {
      step: payStep, sequence, contact: consentedContact,
      enrollment: { id: 'e1', source_type: 'invoice_past_due', metadata: { payment: { invoice_id: 'inv-1', link: 'https://pay.test/inv-1', link_suffix: 'inv-1', amount: '' } } },
    })
    expect(out).not.toBeNull()
    expect(wa.sendTemplateMessage).toHaveBeenCalledTimes(1)
  })

  it('PAYLINK.6b — any dynamic-URL-button template whose resolved components carry no url button is a skip, never a throw', async () => {
    // A template unrelated to the pay-link feature that still ends its URL
    // button link in a variable — the node editor wiped `variables`, or a
    // whitespace typo means `campaign_code` never resolves. buildTemplateComponents
    // is mocked in this describe, so the omission (what the REAL function does
    // when a mapped field is empty) is simulated directly on the mock's return.
    const dynUrlTemplate = {
      id: 't1', status: 'APPROVED', location_id: 'loc-1', name: 'promo_link', language: 'en',
      components: [
        { type: 'BODY', text: 'Hi {{1}}' },
        { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'View', url: 'https://example.com/{{1}}', example: ['x'] }] },
      ],
    }
    const db = {
      activityInserts: [],
      from(table) {
        if (table === 'activities') {
          return { insert: (row) => { db.activityInserts.push(row); return Promise.resolve({ error: null }) } }
        }
        if (table === 'whatsapp_templates') return { select: () => ({ eq: () => ({ single: async () => ({ data: dynUrlTemplate }) }) }) }
        if (table === 'locations') return { select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'loc-1', features: {} } }) }) }) }
        throw new Error(`unexpected table ${table}`)
      },
      rpc: async () => ({ data: null, error: null }),
    }
    // No 'button' entry in the mock's return — mirrors what the real
    // buildTemplateComponents does when the mapped field resolves empty.
    wa.buildTemplateComponents.mockReturnValue([{ type: 'body', parameters: [{ type: 'text', text: 'Richard' }] }])
    const dynStep = { ...step, whatsapp_template_id: 't1', whatsapp_variables: { '1': 'first_name', url_button: 'campaign_code' } }
    const out = await steps.sendWhatsappStep(db, { step: dynStep, sequence, contact: consentedContact })
    expect(out).toBeNull()
    expect(wa.sendTemplateMessage).not.toHaveBeenCalled()
    expect(`${db.activityInserts[0].subject} ${db.activityInserts[0].note}`).toMatch(/no value for the template's link button/i)
    expect(logWarn).toHaveBeenCalledWith(
      'sequences', 'WhatsApp step skipped: dynamic URL button has no value',
      { sequenceId: sequence.id, stepId: dynStep.id, contactId: consentedContact.id },
    )
  })

  it('PAYLINK.7 — positive control: a resolved url button on a dynamic-URL template SENDS (pins the other half of the gate)', async () => {
    // Same dynamic-URL template fixture as the skip test above, but this
    // time buildTemplateComponents DOES resolve a url button — the send
    // must go through, never a skip.
    const dynUrlTemplate = {
      id: 't1', status: 'APPROVED', location_id: 'loc-1', name: 'promo_link', language: 'en',
      components: [
        { type: 'BODY', text: 'Hi {{1}}' },
        { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'View', url: 'https://example.com/{{1}}', example: ['x'] }] },
      ],
    }
    const db = {
      activityInserts: [],
      from(table) {
        if (table === 'activities') {
          return { insert: (row) => { db.activityInserts.push(row); return Promise.resolve({ error: null }) } }
        }
        if (table === 'whatsapp_templates') return { select: () => ({ eq: () => ({ single: async () => ({ data: dynUrlTemplate }) }) }) }
        if (table === 'whatsapp_messages') return { insert: () => ({ select: () => ({ single: async () => ({ data: { id: 'aaaaaaaa-0000-0000-0000-000000000002' } }) }) }) }
        if (table === 'locations') return { select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'loc-1', features: {} } }) }) }) }
        throw new Error(`unexpected table ${table}`)
      },
      rpc: async () => ({ data: null, error: null }),
    }
    wa.buildTemplateComponents.mockReturnValue([{ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'abc' }] }])
    const dynStep = { ...step, whatsapp_template_id: 't1', whatsapp_variables: { '1': 'first_name', url_button: 'campaign_code' } }
    const out = await steps.sendWhatsappStep(db, { step: dynStep, sequence, contact: consentedContact })
    expect(out).not.toBeNull()
    expect(wa.sendTemplateMessage).toHaveBeenCalledTimes(1)
    expect(db.activityInserts).toHaveLength(0)
  })
})

// ── COMMS-AUDIT 2026-07-10 (SEQ batch) — email step: broadcast stream
// + campaign-parity marketing consent gate ────────────────────────
describe('sendEmailStep — marketing consent + broadcast stream (COMMS-AUDIT)', () => {
  const step = { id: 'st-9', step_order: 1, subject: 'Welcome', html_content: '<p>Hi {{first_name}}</p>' }
  const sequence = { id: 'seq-9', name: 'Welcome flow', location_id: 'loc-1' }
  const consentedContact = {
    id: 'c9', location_id: 'loc-1', email: 'a@b.ie',
    email_marketing: true, email_status: 'active',
    // LOCCOMMS.5 — steps gate on the row for sequence.location_id.
    contact_location_preferences: [{ location_id: 'loc-1', email_marketing: true, sms_marketing: true, whatsapp_marketing: true }],
  }

  function emailDb({ failActivityInsert = false, settings } = {}) {
    const activityInserts = []
    const rpcCalls = []
    const tablesRead = []
    return {
      activityInserts,
      rpcCalls,
      tablesRead,
      from(table) {
        tablesRead.push(table)
        if (table === 'activities') {
          return {
            insert: (row) => {
              if (failActivityInsert) return Promise.reject(new Error('activities down'))
              activityInserts.push(row)
              return Promise.resolve({ error: null })
            },
          }
        }
        // COMMSFIX.E.4 — sendEmailStep resolves the location name for the
        // {{location_name}} merge tag (parity with the SMS step).
        if (table === 'locations') return { select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'loc-1', name: 'Stillorgan', ...(settings ? { settings } : {}) } }) }) }) }
        throw new Error(`unexpected table ${table}`)
      },
      rpc(name) { rpcCalls.push(name); return Promise.resolve({ data: null, error: null }) },
    }
  }

  let pm
  beforeEach(async () => {
    pm = await import('@/lib/postmark')
    pm.sendMarketingEmail.mockReset()
    pm.sendTransactionalEmail.mockReset()
    // PAYLINK.7b — mockReset (not mockClear) so a PAYLINK.7 test's real-
    // implementation override from the previous run can never survive into
    // this one; re-arm the identity stub every test dep on it (all of them
    // except the two PAYLINK.7 tests, which swap it back to the real
    // implementation for themselves only).
    pm.applyMergeTags.mockReset()
    pm.applyMergeTags.mockImplementation((s) => s)
    pm.sendMarketingEmail.mockResolvedValue({ messageId: 'cccccccc-0000-0000-0000-000000000003' })
  })

  it('COMMSFIX.E.4 — passes location_name to the merge for BOTH subject and body (the SMS step already did)', async () => {
    // Six shipped templates sign customer emails 'UN1T {{location_name}}'
    // — without the extra, applyMergeTags substitutes '' and members got
    // 'UN1T ' (trailing space, no studio name).
    const db = emailDb()
    await steps.sendEmailStep(db, { enrollment: { id: 'e9' }, step, sequence, contact: consentedContact })
    // The subject is merged as plain text ({ html: false }); the body is not.
    expect(pm.applyMergeTags).toHaveBeenCalledWith(
      step.subject, consentedContact,
      expect.objectContaining({ location_name: 'Stillorgan' }),
      { html: false },
    )
    expect(pm.applyMergeTags).toHaveBeenCalledWith(
      step.html_content, consentedContact,
      expect.objectContaining({
        location_name: 'Stillorgan',
        unsubscribe_url: expect.stringContaining('/unsubscribe/'),
      }),
    )
  })

  // W1.S1a — {{company_name}} renders the sequence location's configured
  // brand (getLocationBranding, mocked above as 'UN1T'), on the subject AND
  // the body, so the shipped templates' "Welcome to {{company_name}}" names
  // the sending studio's brand, never a fixed gym.
  it('W1.S1a — {{company_name}} renders the location brand on subject and body', async () => {
    const { getLocationBranding } = await import('@/lib/location-branding')
    getLocationBranding.mockResolvedValueOnce({ companyName: 'UN1T Stillorgan', shortName: 'UN1T', locationName: 'Stillorgan' })
    const db = emailDb()
    await steps.sendEmailStep(db, { enrollment: { id: 'e9' }, step, sequence, contact: consentedContact })
    expect(getLocationBranding).toHaveBeenCalledWith(db, sequence.location_id)
    const brand = expect.objectContaining({ company_name: 'UN1T Stillorgan', location_name: 'Stillorgan' })
    expect(pm.applyMergeTags).toHaveBeenCalledWith(step.subject, consentedContact, brand, { html: false })
    expect(pm.applyMergeTags).toHaveBeenCalledWith(step.html_content, consentedContact, brand)
  })

  // SEQSENDER.1 (mig 555) — a sequence may name its own sender.
  it('SEQSENDER.1 — sends with no `from` when the sequence names no sender (every pre-existing sequence)', async () => {
    const db = emailDb()
    await steps.sendEmailStep(db, { enrollment: { id: 'e9' }, step, sequence, contact: consentedContact })
    const arg = pm.sendMarketingEmail.mock.calls[0][0]
    expect(arg.from).toBeUndefined()
    expect(arg.replyTo).toBeUndefined()
  })

  // W1.E2 — the sequence's from_name is a DISPLAY NAME; `from` is never built
  // here. FROMDOMAIN — sequence.from_email is handed to sendMarketingEmail as
  // the REQUESTED address, which uses it only on the org's verified domain
  // (pinned in postmark-tenant-send.test.js).
  it('SEQSENDER.1 / W1.E2 / FROMDOMAIN — passes from_name as the display name, from_email as the requested address, reply_to through', async () => {
    const db = emailDb()
    await steps.sendEmailStep(db, {
      enrollment: { id: 'e9' },
      step,
      sequence: { ...sequence, from_name: 'Alex Example', from_email: 'alex@example.test', reply_to: 'alex@example.test' },
      contact: consentedContact,
    })
    expect(pm.sendMarketingEmail).toHaveBeenCalledWith(expect.objectContaining({
      fromName: 'Alex Example',
      fromEmail: 'alex@example.test',
      replyTo: 'alex@example.test',
    }))
    expect(pm.sendMarketingEmail.mock.calls[0][0].from).toBeUndefined()
  })

  it('FROMDOMAIN — no from_email → no requested address (the resolver\'s own goes out)', async () => {
    const db = emailDb()
    await steps.sendEmailStep(db, { enrollment: { id: 'e9' }, step, sequence, contact: consentedContact })
    expect(pm.sendMarketingEmail.mock.calls[0][0].fromEmail).toBeUndefined()
  })

  it('W1.E2 — a bare from_email with no from_name sends with no from and no fromName (the resolver\'s brand; FROMDOMAIN judges the address)', async () => {
    const db = emailDb()
    await steps.sendEmailStep(db, {
      enrollment: { id: 'e9' },
      step,
      sequence: { ...sequence, from_email: 'alex@example.test' },
      contact: consentedContact,
    })
    const arg = pm.sendMarketingEmail.mock.calls[0][0]
    expect(arg.from).toBeUndefined()
    expect(arg.fromName).toBeUndefined()
    expect(arg.fromEmail).toBe('alex@example.test')
  })

  it('W1.E2 — from_name WITHOUT from_email is still the display name (it needs no address of its own)', async () => {
    const db = emailDb()
    await steps.sendEmailStep(db, {
      enrollment: { id: 'e9' },
      step,
      sequence: { ...sequence, from_name: 'Alex Example' },
      contact: consentedContact,
    })
    expect(pm.sendMarketingEmail.mock.calls[0][0].fromName).toBe('Alex Example')
    expect(pm.sendMarketingEmail.mock.calls[0][0].from).toBeUndefined()
  })

  it('sends via sendMarketingEmail (broadcast stream), NOT sendTransactionalEmail, with unsubscribe URL + atomic sequence attribution', async () => {
    const db = emailDb()
    const out = await steps.sendEmailStep(db, { enrollment: { id: 'e9' }, step, sequence, contact: consentedContact })
    expect(out).toBe('cccccccc-0000-0000-0000-000000000003')
    expect(pm.sendTransactionalEmail).not.toHaveBeenCalled()
    expect(pm.sendMarketingEmail).toHaveBeenCalledTimes(1)
    expect(pm.sendMarketingEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'a@b.ie',
      locationId: 'loc-1',
      contactId: 'c9',
      unsubscribeUrl: 'https://crm.test/unsubscribe/c9',
      sourceType: 'sequence',
      sequenceId: 'seq-9',
      sequenceStepId: 'st-9',
    }))
    // STEPSENTRPC.1 — no per-step counter RPC (increment_step_sent never existed).
    expect(db.rpcCalls).toEqual([])
  })

  it('per-location email consent not true → recorded skip (broadcast and sequence paths must agree)', async () => {
    // LOCCOMMS.5 — see the WhatsApp equivalent above.
    for (const email_marketing of [false, null, undefined]) {
      const db = emailDb()
      const out = await steps.sendEmailStep(db, {
        enrollment: { id: 'e9' }, step, sequence,
        contact: {
          ...consentedContact,
          contact_location_preferences: [{ location_id: 'loc-1', email_marketing, whatsapp_marketing: true, sms_marketing: true }],
        },
      })
      expect(out).toBeNull()
      expect(db.activityInserts).toHaveLength(1)
      expect(db.activityInserts[0].subject).toMatch(/skipped/i)
      expect(db.rpcCalls).toEqual([])
    }
    expect(pm.sendMarketingEmail).not.toHaveBeenCalled()
  })

  it.each(['bounced', 'complained'])(
    'email_status %s → recorded skip, not an error (a mid-sequence bounce must not pause the enrolment)',
    async (email_status) => {
      const db = emailDb()
      const out = await steps.sendEmailStep(db, {
        enrollment: { id: 'e9' }, step, sequence,
        contact: { ...consentedContact, email_status },
      })
      expect(out).toBeNull()
      expect(pm.sendMarketingEmail).not.toHaveBeenCalled()
      expect(db.activityInserts).toHaveLength(1)
      expect(`${db.activityInserts[0].subject} ${db.activityInserts[0].note}`).toContain(email_status)
    },
  )

  it('email_status unsubscribed (retired, mig 492) does NOT suppress — the per-location gate above is the consent check', async () => {
    // The value is reputation-only residue; a contact carrying it who holds
    // per-location consent (e.g. re-opted-in at this location) must get the
    // step. Suppressing here recreated the cross-location over-blocking mig
    // 492 removed.
    const db = emailDb()
    const out = await steps.sendEmailStep(db, {
      enrollment: { id: 'e9' }, step, sequence,
      contact: { ...consentedContact, email_status: 'unsubscribed' },
    })
    expect(out).toBe('cccccccc-0000-0000-0000-000000000003')
    expect(pm.sendMarketingEmail).toHaveBeenCalledTimes(1)
  })

  it('email_suppressed_at set (repeat-bounce suppression, NOENGSUP.1) → recorded skip, mirrors the campaign audience gate', async () => {
    const db = emailDb()
    const out = await steps.sendEmailStep(db, {
      enrollment: { id: 'e9' }, step, sequence,
      contact: { ...consentedContact, email_suppressed_at: '2026-07-01T00:00:00.000Z' },
    })
    expect(out).toBeNull()
    expect(pm.sendMarketingEmail).not.toHaveBeenCalled()
    expect(db.activityInserts).toHaveLength(1)
    expect(`${db.activityInserts[0].subject} ${db.activityInserts[0].note}`).toMatch(/repeat bounces/i)
    expect(db.rpcCalls).toEqual([])
  })

  it('email_suppressed_at null → sends normally (suppression is the exception, not the rule)', async () => {
    const db = emailDb()
    const out = await steps.sendEmailStep(db, {
      enrollment: { id: 'e9' }, step, sequence,
      contact: { ...consentedContact, email_suppressed_at: null },
    })
    expect(out).toBe('cccccccc-0000-0000-0000-000000000003')
    expect(pm.sendMarketingEmail).toHaveBeenCalledTimes(1)
  })

  // W1.L3a — the unsubscribe + preference links in a sequence email are minted
  // on the SEQUENCE LOCATION's tenant host (resolveCustomerBaseUrl), so a
  // second gym's enrolled leads never see crm.repset.ie.
  it("W1.L3a — unsubscribe and preference links use the sequence location's tenant host", async () => {
    resolveCustomerBaseUrl.mockResolvedValueOnce('https://gym-a.repset.ie')
    const db = emailDb()
    await steps.sendEmailStep(db, { enrollment: { id: 'e9' }, step, sequence, contact: consentedContact })
    expect(resolveCustomerBaseUrl).toHaveBeenCalledWith(db, sequence.location_id)
    expect(pm.sendMarketingEmail).toHaveBeenCalledWith(expect.objectContaining({
      unsubscribeUrl: 'https://gym-a.repset.ie/unsubscribe/c9',
    }))
    expect(pm.applyMergeTags).toHaveBeenCalledWith(
      step.html_content, consentedContact,
      expect.objectContaining({
        unsubscribe_url: 'https://gym-a.repset.ie/unsubscribe/c9',
        preference_url: 'https://gym-a.repset.ie/preferences/c9',
      }),
    )
  })

  it('missing email still throws (unchanged contract)', async () => {
    await expect(steps.sendEmailStep(emailDb(), {
      enrollment: { id: 'e9' }, step, sequence,
      contact: { ...consentedContact, email: null },
    })).rejects.toThrow(/no email address/)
  })

  // UNSUBTOKEN.2 — no contact_preferences row means no unsubscribe_token, and
  // buildUnsubscribeUrl now returns null rather than the old contact.id
  // fallback (which minted a link /api/unsubscribe/[token] could never
  // resolve). A sequence email is MARKETING mail, so it must not go out
  // without a working opt-out. This is a recorded SKIP, not a throw: the
  // 2026-07-10 incident class is that per-contact faults which throw feed
  // error_count and auto-pause the whole enrolment for everyone else on it.
  it('no unsubscribe token → recorded skip, not a marketing email with a dead opt-out link', async () => {
    pm.buildUnsubscribeUrl.mockReturnValueOnce(null)
    const db = emailDb()
    const out = await steps.sendEmailStep(db, { enrollment: { id: 'e9' }, step, sequence, contact: consentedContact })
    expect(out).toBeNull()
    expect(pm.sendMarketingEmail).not.toHaveBeenCalled()
    expect(db.activityInserts).toHaveLength(1)
    expect(`${db.activityInserts[0].subject} ${db.activityInserts[0].note}`).toMatch(/unsubscribe/i)
    expect(db.rpcCalls).toEqual([])
  })

  it('the skip does not crash on the preference URL derivation', async () => {
    // The preference URL was built by string-splitting the unsubscribe URL
    // (`url.split('/unsubscribe/')[1]`), so a null URL would TypeError before
    // any gate could run — turning a recoverable skip into an enrolment-
    // pausing error.
    pm.buildUnsubscribeUrl.mockReturnValueOnce(null)
    await expect(steps.sendEmailStep(emailDb(), {
      enrollment: { id: 'e9' }, step, sequence, contact: consentedContact,
    })).resolves.toBeNull()
  })

  it('PAYLINK.7 — the run\'s payment renders into the email as amount phrase + CTA link', async () => {
    // applyMergeTags is mocked as an identity function in this describe
    // (see the top-of-file vi.mock, re-armed every test in the beforeEach
    // above) — swap in the real implementation for just this test so the
    // rendering asserted below is real, not a stub echo.
    const { applyMergeTags: realApplyMergeTags } = await vi.importActual('@/lib/postmark')
    pm.applyMergeTags.mockImplementation(realApplyMergeTags)
    const db = emailDb()
    const payStep = { ...step, html_content: '<p>Your membership payment{{pay_amount_phrase}} failed. To keep it, {{payment_cta}}.</p>' }
    await steps.sendEmailStep(db, {
      step: payStep, sequence, contact: consentedContact,
      enrollment: { id: 'e1', source_type: 'invoice_past_due', metadata: { payment: { invoice_id: 'inv-1', link: 'https://pay.test/inv-1', link_suffix: 'inv-1', amount: '€209', retriable: true } } },
    })
    // PAYLINK.7b — pins the SUBJECT half: sendEmailStep's first applyMergeTags
    // call is the subject, and it must carry pay_amount_phrase too (the body
    // assertions below only prove the BODY call received it).
    expect(pm.applyMergeTags).toHaveBeenNthCalledWith(
      1, payStep.subject, consentedContact,
      expect.objectContaining({ pay_amount_phrase: ' of €209' }),
      { html: false },
    )
    const sent = pm.sendMarketingEmail.mock.calls[0][0]
    expect(sent.htmlBody).toContain('payment of €209 failed')
    expect(sent.htmlBody).toContain('<a href="https://pay.test/inv-1">pay it now</a>, it takes a few seconds, or update your card in the Glofox app')
  })

  it('PAYLINK.7 — no payment on the run → the card-update wording, no empty link', async () => {
    const { applyMergeTags: realApplyMergeTags } = await vi.importActual('@/lib/postmark')
    pm.applyMergeTags.mockImplementation(realApplyMergeTags)
    const db = emailDb()
    const payStep = { ...step, html_content: '<p>Your membership payment{{pay_amount_phrase}} failed. To keep it, {{payment_cta}}.</p>' }
    await steps.sendEmailStep(db, { step: payStep, sequence, contact: consentedContact, enrollment: { id: 'e1', source_type: 'invoice_past_due', metadata: {} } })
    const sent = pm.sendMarketingEmail.mock.calls[0][0]
    expect(sent.htmlBody).toContain('Your membership payment failed. To keep it, update your card in the Glofox app.')
    expect(sent.htmlBody).not.toContain('href=""')
  })

  it('PAYLINK.7b — the subject never renders {{payment_cta}} as HTML, even with a link on the run', async () => {
    // The subject line is plain text (an inbox header, not a rendered body) —
    // sendEmailStep deliberately feeds payment_cta only to the BODY merge,
    // never the subject's. A subject carrying {{payment_cta}} must render the
    // tag as empty, not leak an <a> tag into an email client's subject line.
    const { applyMergeTags: realApplyMergeTags } = await vi.importActual('@/lib/postmark')
    pm.applyMergeTags.mockImplementation(realApplyMergeTags)
    const db = emailDb()
    const payStep = { ...step, subject: 'Payment failed{{pay_amount_phrase}} — {{payment_cta}}' }
    await steps.sendEmailStep(db, {
      step: payStep, sequence, contact: consentedContact,
      enrollment: { id: 'e1', source_type: 'invoice_past_due', metadata: { payment: { invoice_id: 'inv-1', link: 'https://pay.test/inv-1', link_suffix: 'inv-1', amount: '€209', retriable: true } } },
    })
    const sent = pm.sendMarketingEmail.mock.calls[0][0]
    expect(sent.subject).not.toContain('<a')
    expect(sent.subject).toBe('Payment failed of €209 — ')
  })

  it("a contact's name is text in the body (HTML-escaped) and as written in the subject", async () => {
    // A contact's name is what a person typed into a public form. In the HTML
    // body it must never become markup; the subject is a header, not HTML.
    const { applyMergeTags: realApplyMergeTags } = await vi.importActual('@/lib/postmark')
    pm.applyMergeTags.mockImplementation(realApplyMergeTags)
    const named = { ...consentedContact, first_name: '<a href=https://example.invalid/x>Tap</a>', name: "Pat & Jo O'Neill-Test" }
    const nameStep = { ...step, subject: 'For {{name}}', html_content: '<p>Hi {{first_name}}, {{name}}</p>' }
    await steps.sendEmailStep(emailDb(), { enrollment: { id: 'e9' }, step: nameStep, sequence, contact: named })
    const sent = pm.sendMarketingEmail.mock.calls[0][0]
    expect(sent.htmlBody).not.toContain('<a href=https://example.invalid')
    expect(sent.htmlBody).toContain('<p>Hi &lt;a href=https://example.invalid/x&gt;Tap&lt;/a&gt;, Pat &amp; Jo O&#039;Neill-Test</p>')
    expect(sent.subject).toBe("For Pat & Jo O'Neill-Test")
  })

  // ── TRIALABANDON.1 — the abandoned €39 checkout follow-up ────────
  describe('TRIALABANDON.1 — abandoned checkout run', () => {
    const PURCHASE = '11111111-2222-3333-4444-555555555555'
    const abandonedEnrol = (over = {}) => ({
      id: 'e-ab', source_type: 'paid_trial_checkout_abandoned',
      metadata: { trial_checkout: { purchase_id: PURCHASE, studio: 'stillorgan', provider: 'revolut', created_at: new Date(Date.now() - 70 * 60_000).toISOString(), resumable: true, ...over } },
    })
    const resumeStep = { ...step, html_content: '<p>Hi {{first_name}}, <a href="{{trial_resume_url}}">finish your trial at {{location_name}}</a></p>' }
    // emailDb plus the pre-send check's two tables.
    function abandonedDb({ purchases = [], exits = [] } = {}) {
      const db = emailDb()
      const inner = db.from.bind(db)
      db.exits = exits
      db.from = (table) => {
        if (table === 'trial_purchases') {
          const chain = {}
          for (const op of ['select', 'eq', 'or', 'gte']) chain[op] = () => chain
          chain.limit = async () => ({ data: purchases, error: null })
          return chain
        }
        if (table === 'sequence_enrollments') {
          const chain = { update: (patch) => { exits.push(patch); return chain }, eq: () => chain, in: () => chain, select: async () => ({ data: [{ id: 'e-ab' }], error: null }) }
          return chain
        }
        return inner(table)
      }
      return db
    }

    it('renders {{trial_resume_url}}: the studio, the open purchase and the email UTMs, HTML-escaped', async () => {
      const { applyMergeTags: realApplyMergeTags } = await vi.importActual('@/lib/postmark')
      pm.applyMergeTags.mockImplementation(realApplyMergeTags)
      await steps.sendEmailStep(abandonedDb(), { step: resumeStep, sequence, contact: { ...consentedContact, first_name: 'Ada' }, enrollment: abandonedEnrol() })
      const sent = pm.sendMarketingEmail.mock.calls[0][0]
      expect(sent.htmlBody).toContain(`<a href="https://crm.test/trial?studio=stillorgan&amp;purchase=${PURCHASE}&amp;utm_source=crm&amp;utm_medium=email&amp;utm_campaign=trial-abandoned">finish your trial at Stillorgan</a>`)
      expect(sent.htmlBody).toContain('Hi Ada,')
    })

    it('a closed or Hatch Street checkout links to the studio alone', async () => {
      const { applyMergeTags: realApplyMergeTags } = await vi.importActual('@/lib/postmark')
      pm.applyMergeTags.mockImplementation(realApplyMergeTags)
      await steps.sendEmailStep(abandonedDb(), { step: resumeStep, sequence, contact: consentedContact, enrollment: abandonedEnrol({ studio: 'hatch', provider: 'un1t_online', resumable: false }) })
      expect(pm.sendMarketingEmail.mock.calls[0][0].htmlBody).toContain('href="https://crm.test/trial?studio=hatch&amp;utm_source=crm&amp;utm_medium=email&amp;utm_campaign=trial-abandoned"')
    })

    it('the tag is empty on any other run', async () => {
      const { applyMergeTags: realApplyMergeTags } = await vi.importActual('@/lib/postmark')
      pm.applyMergeTags.mockImplementation(realApplyMergeTags)
      await steps.sendEmailStep(emailDb(), { step: resumeStep, sequence, contact: consentedContact, enrollment: { id: 'e1', source_type: 'contact_created' } })
      expect(pm.sendMarketingEmail.mock.calls[0][0].htmlBody).toContain('<a href="">')
    })

    it('is MARKETING mail: no email marketing consent at the studio is a recorded skip', async () => {
      const db = abandonedDb()
      const noConsent = { ...consentedContact, contact_location_preferences: [{ location_id: 'loc-1', email_marketing: false, sms_marketing: false, whatsapp_marketing: false }] }
      await expect(steps.sendEmailStep(db, { step: resumeStep, sequence, contact: noConsent, enrollment: abandonedEnrol() })).resolves.toBeNull()
      expect(pm.sendMarketingEmail).not.toHaveBeenCalled()
      expect(pm.sendTransactionalEmail).not.toHaveBeenCalled()
      expect(JSON.stringify(db.activityInserts[0])).toMatch(/no email marketing consent/)
    })

    it('someone who has paid since the checkout gets nothing: the run is exited and the step is a recorded skip', async () => {
      const db = abandonedDb({ purchases: [{ id: 'tp-paid' }] })
      await expect(steps.sendEmailStep(db, { step: resumeStep, sequence, contact: consentedContact, enrollment: abandonedEnrol() })).resolves.toBeNull()
      expect(pm.sendMarketingEmail).not.toHaveBeenCalled()
      expect(db.exits).toEqual([expect.objectContaining({ status: 'exited', exit_reason: 'trial_purchased', next_step_at: null })])
      expect(JSON.stringify(db.activityInserts[0])).toMatch(/bought the trial since the checkout/)
    })

    it('fails open: a purchase check that cannot run still sends', async () => {
      // emailDb has no trial_purchases table, so the check throws inside.
      await steps.sendEmailStep(emailDb(), { step: resumeStep, sequence, contact: consentedContact, enrollment: abandonedEnrol() })
      expect(pm.sendMarketingEmail).toHaveBeenCalledTimes(1)
    })
  })

  // ── UN1TWELCOME.3 — account-stream lane + app/logo merge tags ────
  describe('UN1TWELCOME.3 — account stream', () => {
    const welcomeEnrol = { id: 'e-w', source_type: 'un1t_account_created' }
    const noTokenNoConsent = {
      ...consentedContact,
      email_marketing: false,
      contact_location_preferences: [{ location_id: 'loc-1', email_marketing: false, sms_marketing: false, whatsapp_marketing: false }],
    }

    beforeEach(async () => {
      const { buildUnsubscribeUrl } = await import('@/lib/postmark')
      buildUnsubscribeUrl.mockClear()
      pm.sendTransactionalEmail.mockResolvedValue({ messageId: 'cccccccc-0000-0000-0000-000000000004' })
    })

    it('sends on the transactional stream: no footer, no marketing stamp, no unsubscribe token, consent false still sends', async () => {
      const { buildUnsubscribeUrl, appendUnsubscribeFooter } = await import('@/lib/postmark')
      buildUnsubscribeUrl.mockReturnValueOnce(null)
      appendUnsubscribeFooter.mockClear()
      const db = emailDb()
      const out = await steps.sendEmailStep(db, { enrollment: welcomeEnrol, step, sequence, contact: noTokenNoConsent })
      expect(out).toBe('cccccccc-0000-0000-0000-000000000004')
      expect(pm.sendMarketingEmail).not.toHaveBeenCalled()
      expect(pm.sendTransactionalEmail).toHaveBeenCalledTimes(1)
      expect(appendUnsubscribeFooter).not.toHaveBeenCalled()
      // stampMarketingTouch writes contacts; the account stream never touches it.
      expect(db.tablesRead).not.toContain('contacts')
      expect(db.activityInserts).toHaveLength(0)
      const arg = pm.sendTransactionalEmail.mock.calls[0][0]
      expect(arg).toMatchObject({
        to: 'a@b.ie', contactId: 'c9', locationId: 'loc-1', tag: 'seq-seq-9',
        replyTo: 'inbox@loc.test', sourceType: 'sequence', sequenceId: 'seq-9', sequenceStepId: 'st-9',
      })
    })

    it('gives the unsubscribe and preference tags empty extras', async () => {
      const db = emailDb()
      await steps.sendEmailStep(db, { enrollment: welcomeEnrol, step, sequence, contact: consentedContact })
      expect(pm.applyMergeTags).toHaveBeenCalledWith(
        step.html_content, consentedContact,
        expect.objectContaining({ unsubscribe_url: '', preference_url: '' }),
      )
    })

    it('a sequence reply_to wins over the location inbox', async () => {
      const db = emailDb()
      await steps.sendEmailStep(db, { enrollment: welcomeEnrol, step, sequence: { ...sequence, reply_to: 'hello@un1t.test' }, contact: consentedContact })
      expect(pm.sendTransactionalEmail.mock.calls[0][0].replyTo).toBe('hello@un1t.test')
    })

    it('the same sequence enrolled manually stays marketing: marketing stream, consent gate, footer', async () => {
      const { appendUnsubscribeFooter } = await import('@/lib/postmark')
      appendUnsubscribeFooter.mockClear()
      const db = emailDb()
      await steps.sendEmailStep(db, { enrollment: { id: 'e-m', source_type: 'manual' }, step, sequence, contact: consentedContact })
      expect(pm.sendMarketingEmail).toHaveBeenCalledTimes(1)
      expect(pm.sendTransactionalEmail).not.toHaveBeenCalled()
      expect(appendUnsubscribeFooter).toHaveBeenCalledTimes(1)
      const out = await steps.sendEmailStep(emailDb(), { enrollment: { id: 'e-m', source_type: 'manual' }, step, sequence, contact: noTokenNoConsent })
      expect(out).toBeNull()
    })

    it('still skips a contact who is not on the location list', async () => {
      const off = { ...consentedContact, contact_location_preferences: [] }
      const out = await steps.sendEmailStep(emailDb(), { enrollment: welcomeEnrol, step, sequence, contact: off })
      expect(out).toBeNull()
      expect(pm.sendTransactionalEmail).not.toHaveBeenCalled()
    })

    it('isAccountStreamEnrolment only matches the account-created source', () => {
      expect(steps.ACCOUNT_STREAM_SOURCE_TYPES).toEqual(['un1t_account_created'])
      expect(steps.isAccountStreamEnrolment({ source_type: 'un1t_account_created' })).toBe(true)
      expect(steps.isAccountStreamEnrolment({ source_type: 'invoice_past_due' })).toBe(false)
      expect(steps.isAccountStreamEnrolment(null)).toBe(false)
      expect(steps.TRANSACTIONAL_SOURCE_TYPES).toContain('un1t_account_created')
    })
  })

  describe('UN1TWELCOME.3 — {{app_download_links}} and {{studio_logo}}', () => {
    beforeEach(async () => {
      const { applyMergeTags: real } = await vi.importActual('@/lib/postmark')
      pm.applyMergeTags.mockImplementation(real)
      logWarn.mockClear()
    })

    it('renders the store buttons from the location settings', async () => {
      const settings = { un1t_online: { app_links: { ios_url: 'https://apps.apple.com/ie/app/un1t/id1' } } }
      const links = { ...step, html_content: '<p>{{app_download_links}}</p>' }
      await steps.sendEmailStep(emailDb({ settings }), { enrollment: { id: 'e1' }, step: links, sequence, contact: consentedContact })
      const html = pm.sendMarketingEmail.mock.calls[0][0].htmlBody
      expect(html).toContain('Download on the App Store')
      expect(html).not.toContain('{{app_download_links}}')
      expect(JSON.stringify(pm.sendMarketingEmail.mock.calls[0][0])).not.toContain('un1t_online')
    })

    it('with no links the tag renders empty and a warning is logged', async () => {
      const links = { ...step, html_content: '<p>A{{app_download_links}}B</p>' }
      await steps.sendEmailStep(emailDb(), { enrollment: { id: 'e1' }, step: links, sequence, contact: consentedContact })
      expect(pm.sendMarketingEmail.mock.calls[0][0].htmlBody).toBe('<p>AB</p>')
      expect(logWarn).toHaveBeenCalledWith('sequences', 'app_download_links empty: no app links set', { locationId: 'loc-1' })
    })

    it('no warning when the body does not use the tag', async () => {
      await steps.sendEmailStep(emailDb(), { enrollment: { id: 'e1' }, step, sequence, contact: consentedContact })
      expect(logWarn).not.toHaveBeenCalledWith('sequences', expect.stringContaining('app_download_links'), expect.anything())
    })

    it('{{studio_logo}} renders the branding logo as an image', async () => {
      const { getLocationBranding } = await import('@/lib/location-branding')
      getLocationBranding.mockResolvedValueOnce({ companyName: 'UN1T Hatch', logoUrl: 'https://cdn.test/logo.png' })
      const logo = { ...step, html_content: '<div>{{studio_logo}}</div>' }
      await steps.sendEmailStep(emailDb(), { enrollment: { id: 'e1' }, step: logo, sequence, contact: consentedContact })
      expect(pm.sendMarketingEmail.mock.calls[0][0].htmlBody).toContain('<img')
    })
  })

  // PAYLINK.7c — the two tests above swap in the REAL applyMergeTags for
  // themselves only; without this, that real implementation leaks past
  // this describe's last test into the describes below (which expect the
  // identity stub).
  afterEach(() => {
    pm.applyMergeTags.mockImplementation((s) => s)
  })
})

// ── TWILIO-RETIRE.1 — the SMS step is retired ───────────────────────
//
// SMS left with Twilio. A legacy 'sms' step row can still be reached (the DB
// CHECK admits it), so the runner hands it to retiredSmsStep: a recorded skip
// on the contact's timeline, then the enrolment advances like any other skip.
// It must never send, never read the location, never bump the sent metric and
// never throw — not even for the missing sms_body that used to be a config
// fault, because there is nothing left for an operator to fix but deleting it.
describe('retiredSmsStep — records a skip and advances (TWILIO-RETIRE.1)', () => {
  function skipDb() {
    const activityInserts = []
    const rpcCalls = []
    return {
      activityInserts,
      rpcCalls,
      from(table) {
        if (table === 'activities') {
          return { insert: (row) => { activityInserts.push(row); return Promise.resolve({ error: null }) } }
        }
        throw new Error(`unexpected table ${table}`)
      },
      rpc(name) { rpcCalls.push(name); return Promise.resolve({ data: null, error: null }) },
    }
  }
  const sequence = { id: 'seq-sms', name: 'Dunning chase', location_id: 'loc-1' }
  const contact = { id: 'c1', location_id: 'loc-1', phone: '+353860000000' }

  it.each([
    ['a configured legacy step', { id: 'st-sms', step_order: 3, sms_body: 'Hi {{first_name}}' }],
    ['a legacy step with no body', { id: 'st-sms', step_order: 3, sms_body: null }],
  ])('%s → one recorded skip, resolves null, no metric bump', async (_label, step) => {
    const db = skipDb()
    const out = await steps.retiredSmsStep(db, { step, sequence, contact })
    expect(out).toBeNull()
    expect(db.activityInserts).toHaveLength(1)
    expect(db.activityInserts[0].subject).toBe('Sequence SMS step skipped — the SMS channel has been retired')
    expect(db.rpcCalls).toEqual([])
  })
})
