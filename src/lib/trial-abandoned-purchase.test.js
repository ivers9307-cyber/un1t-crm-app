// TRIALABANDON.1 — the resume link, the purchase rule, the exit and the
// pre-send check behind the abandoned €39 checkout follow-up.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
import { logWarn } from '@/lib/log'
import { TRIAL_CHECKOUT_REUSE_MS, UN1T_TRIAL_RESUME_LINK_MS } from '@/lib/trial-checkout-window'
import {
  ABANDONED_TRIGGER, PURCHASED_EXIT_REASON, PURCHASE_ROW_FILTER, isPurchaseRow, trialCheckoutFromEnrollment,
  trialResumeLink, exitEnrolmentForPurchase, trialAbandonPresendGate,
  isResumeLinkAttribution, withoutResumeCampaign, recoverAttribution, RESUME_UTM_CAMPAIGN,
} from './trial-abandoned-purchase.js'

const NOW = Date.parse('2026-11-14T12:00:00Z')
const PURCHASE = '11111111-2222-3333-4444-555555555555'
const minsAgo = (m) => new Date(NOW - m * 60_000).toISOString()

beforeEach(() => { vi.clearAllMocks() })

describe('isPurchaseRow', () => {
  it('paid money, or a row on its way to the grant, is a purchase', () => {
    expect(isPurchaseRow({ status: 'granted', payment_status: 'paid' })).toBe(true)
    expect(isPurchaseRow({ status: 'needs_review', payment_status: 'paid' })).toBe(true)
    expect(isPurchaseRow({ status: 'queued' })).toBe(true)
    expect(isPurchaseRow({ status: 'processing' })).toBe(true)
  })
  it('an unpaid, failed, expired or help row is not', () => {
    for (const row of [
      { status: 'awaiting_payment', payment_status: 'pending' }, { status: 'payment_failed', payment_status: 'failed' },
      { status: 'expired' }, { status: 'help_requested' }, { status: 'handled' }, { status: 'failed' }, null,
    ]) expect(isPurchaseRow(row)).toBe(false)
  })
  it('the PostgREST filter states the same rule', () => {
    expect(PURCHASE_ROW_FILTER).toBe('payment_status.eq.paid,status.in.(queued,processing,granted)')
  })
})

describe('trialResumeLink', () => {
  const base = { baseUrl: 'https://un1tdublin.com', medium: 'email', nowMs: NOW }
  const open = { purchase_id: PURCHASE, studio: 'stillorgan', provider: 'revolut', created_at: minsAgo(70), resumable: true }

  it('an open Revolut checkout still inside its window carries the purchase', () => {
    expect(trialResumeLink({ ...base, checkout: open })).toEqual({
      url: `https://un1tdublin.com/trial?studio=stillorgan&purchase=${PURCHASE}&utm_source=crm&utm_medium=email`,
      suffix: `studio=stillorgan&purchase=${PURCHASE}&utm_source=crm&utm_medium=email`,
    })
  })

  it('past the reuse window the purchase is dropped: the studio alone', () => {
    const created = new Date(NOW - TRIAL_CHECKOUT_REUSE_MS).toISOString()
    expect(trialResumeLink({ ...base, checkout: { ...open, created_at: created } }).url)
      .toBe('https://un1tdublin.com/trial?studio=stillorgan&from=11111111-2222-3333-4444-555555555555&utm_source=crm&utm_medium=email')
  })

  it('a row that was already closed at enrolment never carries the purchase', () => {
    expect(trialResumeLink({ ...base, checkout: { ...open, resumable: false } }).url).not.toMatch(/purchase=/)
  })

  it('HATCHTRACK.1 — a Hatch Street row still awaiting payment carries the purchase for 24 hours (the page continues to payment from the id alone)', () => {
    const hatch = { ...open, studio: 'hatch', provider: 'un1t_online' }
    const link = trialResumeLink({ ...base, medium: 'whatsapp', checkout: hatch })
    expect(link.url).toBe(`https://un1tdublin.com/trial?studio=hatch&purchase=${hatch.purchase_id}&utm_source=crm&utm_medium=whatsapp`)
    expect(link.suffix).toBe(`studio=hatch&purchase=${hatch.purchase_id}&utm_source=crm&utm_medium=whatsapp`)
    // Far past a Revolut order's two hours, still inside the row's own life.
    const created = Date.parse(hatch.created_at)
    expect(trialResumeLink({ ...base, checkout: hatch, nowMs: created + UN1T_TRIAL_RESUME_LINK_MS - 1000 }).url).toMatch(/purchase=/)
    // Past it the page could only say "expired": the plain link.
    const late = trialResumeLink({ ...base, medium: 'whatsapp', checkout: hatch, nowMs: created + UN1T_TRIAL_RESUME_LINK_MS })
    expect(late.url).toBe('https://un1tdublin.com/trial?studio=hatch&from=11111111-2222-3333-4444-555555555555&utm_source=crm&utm_medium=whatsapp')
  })

  it('a Hatch row that was not open at enrolment, or a provider the page cannot resume, never carries the purchase', () => {
    expect(trialResumeLink({ ...base, checkout: { ...open, studio: 'hatch', provider: 'un1t_online', resumable: false } }).url).not.toMatch(/purchase=/)
    expect(trialResumeLink({ ...base, checkout: { ...open, provider: 'stripe_connect' } }).url).not.toMatch(/purchase=/)
    expect(trialResumeLink({ ...base, checkout: { ...open, provider: null } }).url).not.toMatch(/purchase=/)
  })

  it('the link names the purchase and nothing about the buyer', () => {
    const { url } = trialResumeLink({ ...base, checkout: { ...open, studio: 'hatch', provider: 'un1t_online', email: 'sam@example.com', phone: '0871234567', name: 'Sam' } })
    expect([...new URL(url).searchParams.keys()].sort()).toEqual(['purchase', 'studio', 'utm_medium', 'utm_source'])
  })

  it('an unknown studio is left off, and a malformed purchase id is never placed in the link', () => {
    expect(trialResumeLink({ ...base, checkout: { ...open, studio: null } }).url).toMatch(/\/trial\?purchase=/)
    expect(trialResumeLink({ ...base, checkout: { ...open, studio: 'a b&c' } }).url).not.toMatch(/studio=/)
    expect(trialResumeLink({ ...base, checkout: { ...open, purchase_id: 'x&y=1' } }).url).not.toMatch(/purchase=/)
  })

  it('no checkout on the run (any other trigger) renders nothing', () => {
    expect(trialResumeLink({ ...base, checkout: null })).toEqual({ url: '', suffix: '' })
    expect(trialResumeLink({ ...base, checkout: trialCheckoutFromEnrollment({ metadata: { payment: {} } }) })).toEqual({ url: '', suffix: '' })
  })

  it('a trailing slash on the base URL does not double up', () => {
    expect(trialResumeLink({ ...base, baseUrl: 'https://x.test/', checkout: { ...open, resumable: false } }).url).toMatch(/^https:\/\/x\.test\/trial\?/)
  })
})

// One table at a time: the gate reads trial_purchases, the exit updates
// sequence_enrollments.
function fakeDb({ purchases = [], readError = null, updateError = null, updated = [{ id: 'e1' }] } = {}) {
  const calls = []
  return {
    calls,
    from(table) {
      const st = { table, ops: [], patch: null }
      const chain = {}
      for (const op of ['select', 'eq', 'in', 'or', 'gte', 'limit']) chain[op] = (...a) => { st.ops.push([op, ...a]); return chain }
      chain.update = (patch) => { st.patch = patch; return chain }
      chain.then = (res, rej) => {
        calls.push(st)
        if (st.patch) return Promise.resolve(updateError ? { data: null, error: updateError } : { data: updated, error: null }).then(res, rej)
        return Promise.resolve(readError ? { data: null, error: readError } : { data: purchases, error: null }).then(res, rej)
      }
      return chain
    },
  }
}

describe('exitEnrolmentForPurchase', () => {
  it('exits an active or paused enrolment with the purchased reason and unschedules it', async () => {
    const db = fakeDb()
    expect(await exitEnrolmentForPurchase(db, 'e1', NOW)).toEqual({ ok: true, exited: true })
    const call = db.calls[0]
    expect(call.table).toBe('sequence_enrollments')
    expect(call.patch).toEqual({ status: 'exited', exit_reason: PURCHASED_EXIT_REASON, next_step_at: null, last_processed_at: new Date(NOW).toISOString() })
    expect(call.ops).toContainEqual(['eq', 'id', 'e1'])
    expect(call.ops).toContainEqual(['in', 'status', ['active', 'paused']])
  })
  it('an enrolment that already finished is not an error', async () => {
    expect(await exitEnrolmentForPurchase(fakeDb({ updated: [] }), 'e1', NOW)).toEqual({ ok: true, exited: false })
  })
  it('a failed write is reported, never thrown', async () => {
    expect(await exitEnrolmentForPurchase(fakeDb({ updateError: { code: 'X' } }), 'e1', NOW)).toEqual({ ok: false, exited: false })
  })
})

describe('trialAbandonPresendGate', () => {
  const ctx = (over = {}) => ({
    enrollment: { id: 'e1', source_type: ABANDONED_TRIGGER, metadata: { trial_checkout: { created_at: minsAgo(300) } } },
    contact: { id: 'c1' }, sequence: { location_id: 'loc-st' }, ...over,
  })

  it('does nothing, and reads nothing, for an enrolment of any other trigger', async () => {
    const db = fakeDb({ purchases: [{ id: 'tp' }] })
    expect(await trialAbandonPresendGate(db, ctx({ enrollment: { id: 'e1', source_type: 'paid_trial_checkout_purchased' } }))).toEqual({ proceed: true })
    expect(db.calls).toEqual([])
  })

  it('no purchase since the checkout: proceed', async () => {
    const db = fakeDb()
    expect(await trialAbandonPresendGate(db, ctx())).toEqual({ proceed: true })
    const read = db.calls[0]
    expect(read.table).toBe('trial_purchases')
    expect(read.ops).toContainEqual(['eq', 'location_id', 'loc-st'])
    expect(read.ops).toContainEqual(['eq', 'contact_id', 'c1'])
    expect(read.ops).toContainEqual(['or', PURCHASE_ROW_FILTER])
    expect(read.ops).toContainEqual(['gte', 'created_at', minsAgo(300)])
  })

  it('a purchase since the checkout: the enrolment is exited and the step is stopped', async () => {
    const db = fakeDb({ purchases: [{ id: 'tp' }] })
    expect(await trialAbandonPresendGate(db, ctx())).toEqual({ proceed: false, reason: 'bought the trial since the checkout' })
    expect(db.calls[1].patch).toMatchObject({ status: 'exited', exit_reason: PURCHASED_EXIT_REASON })
  })

  it('fails open: an unreadable purchase read sends anyway and is logged', async () => {
    expect(await trialAbandonPresendGate(fakeDb({ readError: { code: 'X' } }), ctx())).toEqual({ proceed: true })
    expect(logWarn).toHaveBeenCalled()
  })

  it('an exit that could not be written never reports a stop (no skip-one-send-the-next)', async () => {
    const db = fakeDb({ purchases: [{ id: 'tp' }], updateError: { code: 'X' } })
    expect(await trialAbandonPresendGate(db, ctx())).toEqual({ proceed: true })
  })

  it('never throws', async () => {
    const db = { from() { throw new Error('boom') } }
    expect(await trialAbandonPresendGate(db, ctx())).toEqual({ proceed: true })
  })
})

// RESUMESOURCE.1 — a sale recovered by the follow-up keeps the ad that brought the buyer.
describe('RESUMESOURCE.1 — the resume link is not an ad', () => {
  const link = { utm_source: 'crm', utm_medium: 'email' }
  const tiktok = { utm_source: 'tiktok', utm_medium: 'paid_social', utm_campaign: 'stillorgan-14-day-reset', utm_content: 'NoPlan', ad_provider: 'tiktok' }

  it('the link carries source and medium and no campaign tag', () => {
    const { url } = trialResumeLink({ baseUrl: 'https://un1tdublin.com', checkout: { studio: 'stillorgan' }, medium: 'email' })
    expect(url).toBe('https://un1tdublin.com/trial?studio=stillorgan&utm_source=crm&utm_medium=email')
    expect(url).not.toContain('utm_campaign')
  })
  it('knows a resume-link visit from any other', () => {
    expect(isResumeLinkAttribution(link)).toBe(true)
    expect(isResumeLinkAttribution({ utm_source: 'crm', utm_medium: 'whatsapp' })).toBe(true)
    for (const a of [{ utm_source: 'crm' }, { utm_source: 'crm', utm_medium: 'paid' }, { utm_source: 'email', utm_medium: 'email' }, tiktok, {}, null, undefined, [], 'crm']) expect(isResumeLinkAttribution(a)).toBe(false)
  })
  it('an email already sent: the old campaign tag and the Meta stamp it caused are dropped', () => {
    const old = { ...link, utm_campaign: RESUME_UTM_CAMPAIGN, ad_provider: 'meta', fbp: 'fb.1.2.3' }
    expect(withoutResumeCampaign(old)).toEqual({ ...link, fbp: 'fb.1.2.3' })
    // an ad id of the visit's own keeps its provider
    expect(withoutResumeCampaign({ ...old, ad_external_id: '120' })).toEqual({ ...link, ad_provider: 'meta', ad_external_id: '120', fbp: 'fb.1.2.3' })
    // anything that is not the resume link is untouched (same object back)
    const ad = { utm_source: 'ig', utm_campaign: RESUME_UTM_CAMPAIGN, ad_provider: 'meta' }
    expect(withoutResumeCampaign(ad)).toBe(ad)
    expect(withoutResumeCampaign(link)).toBe(link)
    expect(withoutResumeCampaign(null)).toBe(null)
  })
  it('a recovered sale takes back the tags of the checkout it follows up', () => {
    expect(recoverAttribution({ ...link, fbp: 'fb.9' }, { ...tiktok, fbp: 'fb.1', client_ip: '1.2.3.4' }))
      .toEqual({ ...tiktok, fbp: 'fb.9', recovered_via: 'email' })
    // an old email's link behaves the same
    expect(recoverAttribution({ ...link, utm_campaign: RESUME_UTM_CAMPAIGN, ad_provider: 'meta' }, tiktok)).toEqual({ ...tiktok, recovered_via: 'email' })
    expect(recoverAttribution({ utm_source: 'crm', utm_medium: 'whatsapp' }, { utm_source: 'meta', utm_campaign: 'c', ad_provider: 'meta', ad_external_id: '7' }))
      .toEqual({ utm_source: 'meta', utm_campaign: 'c', ad_provider: 'meta', ad_external_id: '7', recovered_via: 'whatsapp' })
  })
  it('with nothing to take back, the link stays the source and no ad is invented', () => {
    for (const prior of [null, undefined, {}, [], { fbp: 'fb.1' }, { utm_source: 'crm', utm_medium: 'email' }, { utm_source: 12 }]) {
      expect(recoverAttribution({ ...link, utm_campaign: RESUME_UTM_CAMPAIGN, ad_provider: 'meta' }, prior)).toEqual({ ...link, recovered_via: 'email' })
    }
  })
  it('a visit that did not come from the resume link is left alone', () => {
    expect(recoverAttribution(tiktok, { utm_source: 'meta', ad_provider: 'meta' })).toBe(tiktok)
    expect(recoverAttribution(undefined, tiktok)).toBe(undefined)
  })
  it('a link too old to reopen names the checkout as `from`, never as `purchase`', () => {
    const id = '44444444-4444-4444-8444-444444444444'
    const old = trialResumeLink({ baseUrl: 'https://un1tdublin.com', medium: 'email', nowMs: Date.parse('2027-01-10T00:00:00Z'), checkout: { studio: 'stillorgan', purchase_id: id, provider: 'revolut', resumable: true, created_at: '2027-01-01T00:00:00Z' } })
    expect(old.url).toBe(`https://un1tdublin.com/trial?studio=stillorgan&from=${id}&utm_source=crm&utm_medium=email`)
    const fresh = trialResumeLink({ baseUrl: 'https://un1tdublin.com', medium: 'email', nowMs: Date.parse('2027-01-01T00:05:00Z'), checkout: { studio: 'stillorgan', purchase_id: id, provider: 'revolut', resumable: true, created_at: '2027-01-01T00:00:00Z' } })
    expect(fresh.url).toContain(`purchase=${id}`)
    expect(fresh.url).not.toContain('from=')
    expect(trialResumeLink({ baseUrl: 'https://un1tdublin.com', medium: 'email', checkout: { studio: 'stillorgan', purchase_id: 'nope' } }).url).not.toContain('from=')
  })
})
