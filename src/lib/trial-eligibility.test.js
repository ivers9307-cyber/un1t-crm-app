// TRIALSTUDIO.3 — the eligibility reads behind the public /trial routes.
// Stillorgan refuses a buyer with any trial history before money is taken;
// Hatch Street refuses only a buyer with an active membership. A read that
// fails is { ok: false }, never a verdict.
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))

import { logWarn } from '@/lib/log'
import { stillorganTrialHistory, hatchActiveMembership, reasonsText } from './trial-eligibility'

const LOC = 'loc-stillorgan'
const CONTACT = { id: 'c1', glofox_member_id: 'g1', glofox_membership_status: 'lead', glofox_membership_plan: null }
// WAYSIN.2 — the studio's Glofox promo plans come from corp_promos.
const NEWSTART_PROMO = { id: 'p1', location_id: LOC, key: 'stillorgan-newstart', name: 'New Start', platform: 'glofox', credits: 3, expires_in_days: 7, live: true, tag: 't', lead_source: 'corp_promo', glofox_membership_id: 'm', glofox_plan_code: 'c', glofox_plan_name: 'New Start Free Trial' }

// A db whose from(table) returns a chainable builder answering per table.
// rows[table] is the array the read resolves to; failing[table] makes it
// resolve with an error. Every chained call is recorded per table.
function makeDb({ rows = {}, failing = [] } = {}) {
  const calls = []
  const db = {
    from: (table) => {
      const log = { table, ops: [] }
      calls.push(log)
      const result = failing.includes(table)
        ? { data: null, error: { message: 'boom' } }
        : { data: rows[table] ?? [], error: null }
      const chain = {
        select: (...a) => { log.ops.push(['select', ...a]); return chain },
        eq: (...a) => { log.ops.push(['eq', ...a]); return chain },
        is: (...a) => { log.ops.push(['is', ...a]); return chain },
        in: (...a) => { log.ops.push(['in', ...a]); return chain },
        limit: (...a) => { log.ops.push(['limit', ...a]); return chain },
        order: (...a) => { log.ops.push(['order', ...a]); return chain },
        range: (...a) => { log.ops.push(['range', ...a]); return chain },
        then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
      }
      return chain
    },
  }
  return { db, calls }
}

describe('stillorganTrialHistory', () => {
  it('a contact with no signals and empty reads is eligible', async () => {
    const { db } = makeDb()
    expect(await stillorganTrialHistory(db, { locationId: LOC, contact: CONTACT })).toEqual({ ok: true, hadTrial: false, reasons: [] })
  })

  it.each([['trial'], ['no_sale_trial']])('membership status %s is a trial', async (status) => {
    const { db } = makeDb()
    const r = await stillorganTrialHistory(db, { locationId: LOC, contact: { ...CONTACT, glofox_membership_status: status } })
    expect(r).toEqual({ ok: true, hadTrial: true, reasons: [`membership_status=${status}`] })
  })

  it('a plan named "The UN1T Trial" counts; "Monthly Unlimited" does not', async () => {
    const { db } = makeDb()
    const yes = await stillorganTrialHistory(db, { locationId: LOC, contact: { ...CONTACT, glofox_membership_plan: 'The UN1T Trial' } })
    expect(yes).toEqual({ ok: true, hadTrial: true, reasons: ['membership_plan_trial'] })
    const no = await stillorganTrialHistory(db, { locationId: LOC, contact: { ...CONTACT, glofox_membership_plan: 'Monthly Unlimited' } })
    expect(no).toEqual({ ok: true, hadTrial: false, reasons: [] })
  })

  it('NEWSTART.1g: a trial status under the New Start plan is not a prior trial, though its name says Trial (case and spaces ignored)', async () => {
    const { db } = makeDb({ rows: { corp_promos: [NEWSTART_PROMO] } })
    for (const plan of ['New Start Free Trial', '  new start free trial ']) {
      const r = await stillorganTrialHistory(db, { locationId: LOC, contact: { ...CONTACT, glofox_membership_status: 'trial', glofox_membership_plan: plan } })
      expect(r).toEqual({ ok: true, hadTrial: false, reasons: [] })
    }
  })

  it('NEWSTART.1g: the Reset trial plan still counts, and New Start does not hide other signals', async () => {
    const { db } = makeDb()
    const reset = await stillorganTrialHistory(db, { locationId: LOC, contact: { ...CONTACT, glofox_membership_status: 'trial', glofox_membership_plan: 'The UN1T 14 Day Reset Trial' } })
    expect(reset).toEqual({ ok: true, hadTrial: true, reasons: ['membership_status=trial', 'membership_plan_trial'] })
    const { db: db2 } = makeDb({ rows: { glofox_trial_claims: [{ id: 'cl1' }], corp_promos: [NEWSTART_PROMO] } })
    const other = await stillorganTrialHistory(db2, { locationId: LOC, contact: { ...CONTACT, glofox_member_id: 'gm1', glofox_membership_status: 'trial', glofox_membership_plan: 'New Start Free Trial' } })
    expect(other.hadTrial).toBe(true)
    expect(other.reasons).toEqual(['glofox_trial_claim'])
  })

  it('WAYSIN.2: with no Glofox promo at the studio the New Start plan is just a trial plan', async () => {
    const { db } = makeDb()
    const r = await stillorganTrialHistory(db, { locationId: LOC, contact: { ...CONTACT, glofox_membership_status: 'trial', glofox_membership_plan: 'New Start Free Trial' } })
    expect(r.hadTrial).toBe(true)
  })

  it('WAYSIN.2: the promo plans are read for this studio only, and only when the contact has a plan', async () => {
    const { db, calls } = makeDb({ rows: { corp_promos: [NEWSTART_PROMO] } })
    await stillorganTrialHistory(db, { locationId: LOC, contact: CONTACT })
    expect(calls.some((c) => c.table === 'corp_promos')).toBe(false)
    await stillorganTrialHistory(db, { locationId: LOC, contact: { ...CONTACT, glofox_membership_plan: 'Monthly' } })
    const read = calls.find((c) => c.table === 'corp_promos')
    expect(read.ops).toContainEqual(['eq', 'location_id', LOC])
  })

  it('WAYSIN.2: an unreadable corp_promos read is ok:false, never a verdict', async () => {
    const { db } = makeDb({ failing: ['corp_promos'] })
    const r = await stillorganTrialHistory(db, { locationId: LOC, contact: { ...CONTACT, glofox_membership_status: 'trial', glofox_membership_plan: 'New Start Free Trial' } })
    expect(r).toEqual({ ok: false, reason: 'corp_promos_unreadable' })
  })

  it('a live glofox_trial_claims row counts', async () => {
    const { db, calls } = makeDb({ rows: { glofox_trial_claims: [{ id: 'cl1' }] } })
    const r = await stillorganTrialHistory(db, { locationId: LOC, contact: CONTACT })
    expect(r).toEqual({ ok: true, hadTrial: true, reasons: ['glofox_trial_claim'] })
    const ops = calls.find((c) => c.table === 'glofox_trial_claims').ops
    expect(ops).toContainEqual(['eq', 'glofox_member_id', 'g1'])
    expect(ops).toContainEqual(['is', 'released_at', null])
  })

  it('a released claim does not count', async () => {
    // The read filters released_at is null, so a released claim never comes
    // back; the filter is what is pinned here.
    const { db, calls } = makeDb({ rows: { glofox_trial_claims: [] } })
    const r = await stillorganTrialHistory(db, { locationId: LOC, contact: CONTACT })
    expect(r.hadTrial).toBe(false)
    expect(calls.find((c) => c.table === 'glofox_trial_claims').ops).toContainEqual(['is', 'released_at', null])
  })

  it('a glofox_push_events created row counts; needs_review does not', async () => {
    const { db, calls } = makeDb({ rows: { glofox_push_events: [{ id: 'e1' }] } })
    const r = await stillorganTrialHistory(db, { locationId: LOC, contact: CONTACT })
    expect(r).toEqual({ ok: true, hadTrial: true, reasons: ['glofox_push_created'] })
    const ops = calls.find((c) => c.table === 'glofox_push_events').ops
    expect(ops).toContainEqual(['eq', 'contact_id', 'c1'])
    expect(ops).toContainEqual(['eq', 'status', 'created'])
    // needs_review is never asked for: the read is pinned to status 'created'.
    expect(ops.some((o) => o.includes('needs_review'))).toBe(false)
  })

  it('a granted paid trial counts', async () => {
    const { db, calls } = makeDb({ rows: { trial_purchases: [{ id: 'tp1' }] } })
    const r = await stillorganTrialHistory(db, { locationId: LOC, contact: CONTACT })
    // (This fake answers both trial_purchases reads with the row.)
    expect(r).toMatchObject({ ok: true, hadTrial: true })
    expect(r.reasons).toContain('paid_trial_granted')
    const ops = calls.find((c) => c.table === 'trial_purchases').ops
    expect(ops).toContainEqual(['eq', 'contact_id', 'c1'])
    expect(ops).toContainEqual(['eq', 'status', 'granted'])
  })

  // Final-review F4 — a first paid trial still on its way: never charge twice.
  it('a paid trial still queued, processing or in review counts (paid_trial_pending), scoped and limited', async () => {
    const calls = []
    const db = {
      from: (table) => {
        const log = { table, ops: [] }
        calls.push(log)
        const chain = {
          select: (...a) => { log.ops.push(['select', ...a]); return chain },
          eq: (...a) => { log.ops.push(['eq', ...a]); return chain },
          is: (...a) => { log.ops.push(['is', ...a]); return chain },
          in: (...a) => { log.ops.push(['in', ...a]); return chain },
          limit: (...a) => { log.ops.push(['limit', ...a]); return chain },
          // Only the pending read (payment_status = paid) finds a row.
          then: (resolve, reject) => Promise.resolve({
            data: table === 'trial_purchases' && log.ops.some((o) => o[0] === 'eq' && o[1] === 'payment_status') ? [{ id: 'tp-pending' }] : [],
            error: null,
          }).then(resolve, reject),
        }
        return chain
      },
    }
    const r = await stillorganTrialHistory(db, { locationId: LOC, contact: CONTACT })
    expect(r).toEqual({ ok: true, hadTrial: true, reasons: ['paid_trial_pending'] })
    const pending = calls.filter((c) => c.table === 'trial_purchases').find((c) => c.ops.some((o) => o[1] === 'payment_status'))
    expect(pending.ops).toContainEqual(['eq', 'location_id', LOC])
    expect(pending.ops).toContainEqual(['eq', 'contact_id', 'c1'])
    expect(pending.ops).toContainEqual(['eq', 'payment_status', 'paid'])
    expect(pending.ops).toContainEqual(['in', 'status', ['queued', 'processing', 'needs_review']])
    expect(pending.ops).toContainEqual(['limit', 1])
  })

  it('a failed pending read is ok:false, never hadTrial', async () => {
    let n = 0
    const db = {
      from: () => {
        const chain = {
          select: () => chain, eq: () => chain, is: () => chain, in: () => chain, limit: () => chain,
          then: (resolve, reject) => Promise.resolve(++n === 3 ? { data: null, error: { message: 'boom' } } : { data: [], error: null }).then(resolve, reject),
        }
        return chain
      },
    }
    // No member id, so no claim read: push, granted, then pending (the 3rd).
    const r = await stillorganTrialHistory(db, { locationId: LOC, contact: { ...CONTACT, glofox_member_id: null } })
    expect(r).toEqual({ ok: false, reason: 'trial_purchases_unreadable' })
  })

  it('sibling-studio history does not count (every read filters on the Stillorgan location id)', async () => {
    const { db, calls } = makeDb()
    await stillorganTrialHistory(db, { locationId: LOC, contact: CONTACT })
    // TRIALHAND.1 — a third trial_purchases read: the refunded purchases.
    expect(calls.map((c) => c.table).sort()).toEqual(['glofox_push_events', 'glofox_trial_claims', 'trial_purchases', 'trial_purchases', 'trial_purchases'])
    for (const c of calls) expect(c.ops, c.table).toContainEqual(['eq', 'location_id', LOC])
    // Every existence read stops at one row; the refunded read is a short, bounded scan.
    const isRefundedRead = (c) => c.ops.some((o) => o[0] === 'eq' && o[1] === 'status' && o[2] === 'refunded')
    for (const c of calls.filter((x) => !isRefundedRead(x))) expect(c.ops, c.table).toContainEqual(['limit', 1])
    expect(calls.filter(isRefundedRead)).toHaveLength(1)
    expect(calls.find(isRefundedRead).ops).toContainEqual(['limit', 20])
  })

  // TRIALHAND.1 — a paid trial that Glofox refused as "once per person" and a
  // person then refunded: the row is closed, but what Glofox said stands. The
  // door stays shut, so the next attempt is stopped BEFORE money is taken.
  describe('a refunded purchase (TRIALHAND.1)', () => {
    // Only the refunded read (status = refunded) finds rows.
    function dbWithRefunded(rows, { fail = false } = {}) {
      const calls = []
      const db = {
        from: (table) => {
          const log = { table, ops: [] }
          calls.push(log)
          const chain = {}
          for (const op of ['select', 'eq', 'is', 'in', 'limit']) chain[op] = (...a) => { log.ops.push([op, ...a]); return chain }
          chain.then = (resolve, reject) => {
            const refundedRead = table === 'trial_purchases' && log.ops.some((o) => o[0] === 'eq' && o[1] === 'status' && o[2] === 'refunded')
            const result = !refundedRead ? { data: [], error: null } : fail ? { data: null, error: { message: 'boom' } } : { data: rows, error: null }
            return Promise.resolve(result).then(resolve, reject)
          }
          return chain
        },
      }
      return { db, calls }
    }
    const ONCE = { id: 'tp-r1', last_error: 'grant_refused: THIS_MEMBERSHIP_CAN_ONLY_BE_PURCHASES_ONCE', grant: { stage: 'purchasing', ok: false, error: 'THIS_MEMBERSHIP_CAN_ONLY_BE_PURCHASES_ONCE', refund: { by: 'u1', at: '2026-12-27T10:00:00Z' } } }

    it('refused by Glofox as once per person, then refunded: still a past trial (glofox_bought_once), read for this contact at this studio', async () => {
      const { db, calls } = dbWithRefunded([ONCE])
      const r = await stillorganTrialHistory(db, { locationId: LOC, contact: CONTACT })
      expect(r).toEqual({ ok: true, hadTrial: true, reasons: ['glofox_bought_once'] })
      const read = calls.find((c) => c.table === 'trial_purchases' && c.ops.some((o) => o[1] === 'status' && o[2] === 'refunded'))
      expect(read.ops).toContainEqual(['select', 'id, last_error, "grant"'])
      expect(read.ops).toContainEqual(['eq', 'location_id', LOC])
      expect(read.ops).toContainEqual(['eq', 'contact_id', 'c1'])
      expect(read.ops).toContainEqual(['limit', 20])
    })

    it('it is found among other refunded purchases, whatever order they come in', async () => {
      const other = { id: 'tp-r0', last_error: 'grant_unverified', grant: { stage: 'purchasing', ok: null } }
      for (const rows of [[other, ONCE], [ONCE, other]]) {
        const { db } = dbWithRefunded(rows)
        expect((await stillorganTrialHistory(db, { locationId: LOC, contact: CONTACT })).reasons).toEqual(['glofox_bought_once'])
      }
    })

    it.each([
      ['another Glofox refusal', { id: 'x', last_error: 'grant_refused: NO_CREDITS', grant: { ok: false, error: 'NO_CREDITS' } }],
      ['no clear answer from Glofox', { id: 'x', last_error: 'grant_unverified', grant: { ok: null } }],
      ['no reason on the row', { id: 'x', last_error: null, grant: null }],
    ])('a refund after %s does not shut the door: they may buy again', async (_label, row) => {
      const { db } = dbWithRefunded([row])
      expect(await stillorganTrialHistory(db, { locationId: LOC, contact: CONTACT })).toEqual({ ok: true, hadTrial: false, reasons: [] })
    })

    it('a refunded read that fails is ok:false, never a verdict', async () => {
      const { db } = dbWithRefunded([ONCE], { fail: true })
      expect(await stillorganTrialHistory(db, { locationId: LOC, contact: CONTACT })).toEqual({ ok: false, reason: 'trial_purchases_unreadable' })
    })
  })

  it('a contact with no Glofox member id skips the claim read', async () => {
    const { db, calls } = makeDb()
    await stillorganTrialHistory(db, { locationId: LOC, contact: { ...CONTACT, glofox_member_id: null } })
    expect(calls.some((c) => c.table === 'glofox_trial_claims')).toBe(false)
  })

  it.each([['glofox_trial_claims'], ['glofox_push_events'], ['trial_purchases']])('a failed %s read is ok:false, never hadTrial', async (table) => {
    const { db } = makeDb({ failing: [table] })
    const r = await stillorganTrialHistory(db, { locationId: LOC, contact: CONTACT })
    expect(r).toEqual({ ok: false, reason: `${table}_unreadable` })
    expect(logWarn).toHaveBeenCalledWith('trial-eligibility', expect.any(String), expect.not.objectContaining({ email: expect.anything() }))
  })

  it('a thrown read is ok:false too', async () => {
    const db = { from: () => { throw new Error('connection reset') } }
    const r = await stillorganTrialHistory(db, { locationId: LOC, contact: CONTACT })
    expect(r.ok).toBe(false)
  })

  it('collects every reason', async () => {
    const { db } = makeDb({ rows: { glofox_trial_claims: [{ id: 'a' }], glofox_push_events: [{ id: 'b' }], trial_purchases: [{ id: 'c' }] } })
    const r = await stillorganTrialHistory(db, { locationId: LOC, contact: { ...CONTACT, glofox_membership_status: 'trial', glofox_membership_plan: '2 Week Trial' } })
    expect(r.reasons).toEqual(['membership_status=trial', 'membership_plan_trial', 'glofox_trial_claim', 'glofox_push_created', 'paid_trial_granted', 'paid_trial_pending'])
  })
})

describe('hatchActiveMembership', () => {
  it('an empty read is not an active member', async () => {
    const { db } = makeDb()
    expect(await hatchActiveMembership(db, { locationId: 'loc-hatch', contactId: 'c1' })).toEqual({ ok: true, active: false, reasons: [] })
  })

  it('an active subscription refuses, scoped to the location and the active statuses', async () => {
    const { db, calls } = makeDb({ rows: { un1t_subscriptions: [{ status: 'trialing' }] } })
    const r = await hatchActiveMembership(db, { locationId: 'loc-hatch', contactId: 'c1' })
    expect(r).toEqual({ ok: true, active: true, reasons: ['un1t_subscription=trialing'] })
    const ops = calls.find((c) => c.table === 'un1t_subscriptions').ops
    expect(ops).toContainEqual(['eq', 'location_id', 'loc-hatch'])
    expect(ops).toContainEqual(['eq', 'contact_id', 'c1'])
    expect(ops).toContainEqual(['in', 'status', ['active', 'trialing', 'past_due']])
  })

  it('an active membership on the relationship row refuses, scoped to the location (ORGCONTACTS.7)', async () => {
    const { db, calls } = makeDb({ rows: { contact_studios: [{ id: 'cs1' }] } })
    const r = await hatchActiveMembership(db, { locationId: 'loc-hatch', contactId: 'c1' })
    expect(r).toEqual({ ok: true, active: true, reasons: ['contact_membership_active'] })
    const ops = calls.find((c) => c.table === 'contact_studios').ops
    expect(ops).toContainEqual(['eq', 'location_id', 'loc-hatch'])
    expect(ops).toContainEqual(['eq', 'contact_id', 'c1'])
    expect(ops).toContainEqual(['eq', 'membership_status', 'active'])
    expect(calls.find((c) => c.table === 'contact_memberships')).toBeUndefined()
  })

  it('a cancelled subscription and an ended membership do not refuse (the filters exclude them)', async () => {
    // Cancelled rows never come back from the status-filtered reads.
    const { db } = makeDb({ rows: { un1t_subscriptions: [], contact_studios: [] } })
    const r = await hatchActiveMembership(db, { locationId: 'loc-hatch', contactId: 'c1' })
    expect(r.active).toBe(false)
  })

  it.each([['un1t_subscriptions'], ['contact_studios']])('a failed %s read is ok:false', async (table) => {
    const { db } = makeDb({ failing: [table] })
    expect(await hatchActiveMembership(db, { locationId: 'loc-hatch', contactId: 'c1' })).toEqual({ ok: false, reason: `${table}_unreadable` })
  })
})

describe('reasonsText', () => {
  it('formats reasons for last_error', () => {
    expect(reasonsText(['a', 'b'], 'trial_used')).toBe('trial_used: a, b')
    expect(reasonsText(['a'], 'active_member')).toBe('active_member: a')
  })
})
