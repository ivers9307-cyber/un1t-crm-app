import { describe, it, expect, vi } from 'vitest'
import { trialPurchasesProvider, toItem, reviewWhy, splitReviewError, grantMayHaveLanded } from './trial-purchases'

function dbReturning(rows, count = rows.length) {
  const calls = []
  const chain = {
    select: vi.fn(function (cols, opts) { calls.push(['select', cols, opts]); return chain }),
    eq: vi.fn(function (c, v) { calls.push(['eq', c, v]); return chain }),
    in: vi.fn(function (c, v) { calls.push(['in', c, v]); return chain }),
    or: vi.fn(function (f) { calls.push(['or', f]); return chain }),
    order: vi.fn(function (c, o) { calls.push(['order', c, o]); return chain }),
    limit: vi.fn(() => chain),
    then: (res) => res(Promise.resolve({ data: rows, count, error: null })),
  }
  return { db: { from: vi.fn(() => chain) }, calls }
}

const ROW = {
  id: 'tp1', customer_name: 'Richard I', customer_email: 'r@example.com', customer_phone: '+353…',
  product_name: 'The 14 Day Reset', amount_cents: 3900, currency: 'EUR', duration_days: 14,
  paid_at: '2026-10-21T22:06:32Z', created_at: '2026-10-21T22:00:00Z', status: 'needs_review', last_error: 'grant_refused: NO_CREDITS',
  grant: { stage: 'purchasing', ok: false }, glofox_member_id: 'gm1', contact_id: 'c1', attempts: 1,
  location_id: 'loc1', location: { id: 'loc1', name: 'Stillorgan' },
}

describe('trialPurchasesProvider (PAIDTRIAL.2)', () => {
  it('declares the web-only surface on the offer_purchases grant', () => {
    expect(trialPurchasesProvider.key).toBe('trial_purchases')
    expect(trialPurchasesProvider.permissionKey).toBe('approvals_offer_purchases')
    expect(trialPurchasesProvider.noPhoneSurface).toBe(true)
  })

  it('lists both kinds at the active studio only', async () => {
    const { db, calls } = dbReturning([ROW])
    const res = await trialPurchasesProvider.fetchPending(db, { activeLocation: { id: 'loc1' } })
    expect(res.count).toBe(1)
    expect(res.items[0]).toMatchObject({ id: 'tp1', title: 'Richard I', meta: 'Stillorgan', amount: 39, currency: 'EUR' })
    expect(res.items[0].subtitle).toContain('14 Day Reset')
    // Every help request; a needs_review row only when paid (final review M3).
    expect(calls).toContainEqual(['or', 'status.eq.help_requested,and(status.eq.needs_review,payment_status.eq.paid)'])
    expect(calls.some((c) => c[0] === 'in' && c[1] === 'status')).toBe(false)
    expect(calls.some((c) => c[0] === 'eq' && c[1] === 'payment_status')).toBe(false)
    expect(calls).toContainEqual(['eq', 'location_id', 'loc1'])
    expect(calls).toContainEqual(['order', 'created_at', { ascending: false }])
  })

  it('lists help_requested rows as kind help with their reasons, and still lists needs_review as grant', async () => {
    const HELP = {
      ...ROW, id: 'tp2', status: 'help_requested', paid_at: null, payment_status: null,
      last_error: 'trial_used: membership_status=trial, glofox_trial_claim', grant: null,
    }
    const { db } = dbReturning([ROW, HELP])
    const res = await trialPurchasesProvider.fetchPending(db, { activeLocation: { id: 'loc1' } })
    expect(res.count).toBe(2)
    const [grant, help] = res.items
    expect(grant.kind).toBe('grant')
    expect(grant.submittedAt).toBe('2026-10-21T22:06:32Z')
    expect(help.kind).toBe('help')
    expect(help.reasons).toEqual(['membership_status=trial', 'glofox_trial_claim'])
    expect(help.why).toBe('The buyer already had a trial here and asked for help.')
    expect(help.submittedAt).toBe('2026-10-21T22:00:00Z')
  })

  it('a help row with no detail, or an unknown prefix, still yields a sentence and a reasons array', () => {
    const item = toItem({ ...ROW, status: 'help_requested', last_error: 'un1t_checkout_refused' })
    expect(item.reasons).toEqual([])
    expect(item.why).toBe('un1t.online refused the checkout.')
    expect(toItem({ ...ROW, status: 'help_requested', last_error: 'weird: a, b' }).why).toBe('Stopped with: weird')
    expect(toItem({ ...ROW, status: 'help_requested', last_error: null }).reasons).toEqual([])
  })

  // Final review M4 — a help row whose re-run found nothing says so.
  it('a help row with none_found reads "found no trial history" / "no active membership", never "already had"', () => {
    const t = { ...ROW, status: 'help_requested', last_error: 'trial_used: none_found' }
    expect(reviewWhy(t)).toBe('The buyer asked for help on the trial page; the CRM found no trial history.')
    expect(toItem(t).why).toBe('The buyer asked for help on the trial page; the CRM found no trial history.')
    const m = { ...ROW, status: 'help_requested', last_error: 'active_member: none_found' }
    expect(reviewWhy(m)).toBe('The buyer asked for help on the trial page; the CRM found no active membership.')
    expect(toItem(m).why).toBe('The buyer asked for help on the trial page; the CRM found no active membership.')
    // A real reason keeps its sentence.
    expect(toItem({ ...t, last_error: 'trial_used: none_found, glofox_trial_claim' }).why).toBe('The buyer already had a trial here and asked for help.')
    expect(toItem({ ...t, last_error: 'un1t_checkout_refused: none_found' }).why).toBe('un1t.online refused the checkout.')
  })

  it('no active studio → nothing, no query', async () => {
    const { db } = dbReturning([ROW])
    expect(await trialPurchasesProvider.fetchPending(db, {})).toEqual({ count: 0, items: [] })
    expect(await trialPurchasesProvider.countPending(db, {})).toBe(0)
    expect(db.from).not.toHaveBeenCalled()
  })

  it('counts both kinds', async () => {
    const { db, calls } = dbReturning([], 3)
    expect(await trialPurchasesProvider.countPending(db, { activeLocation: { id: 'loc1' } })).toBe(3)
    // Every help request; a needs_review row only when paid (final review M3).
    expect(calls).toContainEqual(['or', 'status.eq.help_requested,and(status.eq.needs_review,payment_status.eq.paid)'])
    expect(calls.some((c) => c[0] === 'in' && c[1] === 'status')).toBe(false)
    expect(calls.some((c) => c[0] === 'eq' && c[1] === 'payment_status')).toBe(false)
    expect(calls).toContainEqual(['eq', 'location_id', 'loc1'])
  })

  it('explains the reason in operator words, with Glofox\'s detail', () => {
    expect(splitReviewError('grant_refused: NO_CREDITS')).toEqual({ reason: 'grant_refused', detail: 'NO_CREDITS' })
    expect(splitReviewError('glofox_not_configured')).toEqual({ reason: 'glofox_not_configured', detail: '' })
    expect(reviewWhy(ROW)).toBe('Glofox refused the plan purchase. (NO_CREDITS)')
    expect(reviewWhy({ last_error: null })).toBe('The plan was not put on the account.')
    expect(reviewWhy({ last_error: 'something_else' })).toBe('Stopped with: something_else')
  })

  it('flags a purchase Glofox may already hold (marker without outcome, or outcome unknown)', () => {
    expect(grantMayHaveLanded({ grant: { stage: 'purchasing', at: 'x' } })).toBe(true)
    expect(grantMayHaveLanded({ grant: { stage: 'purchasing', ok: null, outcome_unknown: true } })).toBe(true)
    expect(grantMayHaveLanded({ grant: { stage: 'purchasing', ok: false } })).toBe(false)
    expect(grantMayHaveLanded({ grant: null })).toBe(false)
    expect(toItem(ROW).mayHaveLanded).toBe(false)
  })
})

// STUCKTRIAL.1 — the plan and the class are both put on by hand in Glofox.
describe('the class the buyer picked', () => {
  const picked = { ...ROW, class_name: 'TETRA', class_starts_at: '2026-07-05T08:00:00Z', location: { id: 'loc1', name: 'Stillorgan', timezone: 'Europe/Dublin' } }
  it('is on the item with its day and time on the studio clock', () => {
    expect(toItem(picked).chosenClass).toBe('TETRA, Sun 5 Jul, 09:00')
  })
  it('is null when they picked none', () => {
    expect(toItem(ROW).chosenClass).toBeNull()
  })
  it('is read from the row', async () => {
    const { db, calls } = dbReturning([picked])
    await trialPurchasesProvider.fetchPending(db, { activeLocation: { id: 'loc1' } })
    const cols = calls.find((c) => c[0] === 'select')[1]
    for (const col of ['class_name', 'class_starts_at', 'timezone']) expect(cols).toContain(col)
  })
})
