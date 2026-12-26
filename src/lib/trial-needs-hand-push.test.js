// TRIALHAND.1 — the push that tells a studio's owners and managers a paid
// trial is waiting on a person. What it pins: one push per purchase, only for
// money that is in and a plan that is not, only inside staff push hours at the
// studio's own clock (a later tick sends what the night held back), on the
// "customer needs a person" category, to owners and managers, and nothing it
// cannot read is guessed.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))

import { sweepTrialNeedsHandPushes, buildTrialNeedsHandPayload, trialNeedsHandKey, TRIAL_NEEDS_HAND_ROLES } from './trial-needs-hand-push'
import { AGENT_HANDOFF_PUSH_CATEGORY } from '@/lib/agent/core'
import { getNotificationCategory } from '@/lib/notifications-registry'
import { MOBILE_PERMISSIONS } from '@shared/permissions'
import { logError, logWarn } from '@/lib/log'

const LOC = '11111111-1111-4111-8111-111111111111'
const NY = '22222222-2222-4222-8222-222222222222'
const TP = '33333333-3333-4333-8333-333333333333'
const CONTACT = '44444444-4444-4444-8444-444444444444'
// 27 Dec 2026, a winter day: Dublin is on UTC.
const at = (hhmm) => Date.parse(`2026-12-27T${hhmm}:00.000Z`)
const NOON = at('12:00')
const minutesBefore = (ms, m) => new Date(ms - m * 60_000).toISOString()

const purchase = (over = {}) => ({
  id: TP, location_id: LOC, contact_id: CONTACT, status: 'needs_review', payment_status: 'paid',
  first_name: 'Ava', customer_name: 'Ava Byrne', customer_email: 'ava@example.test',
  product_name: 'The 14 Day Reset', amount_cents: 3900, currency: 'EUR',
  last_error: 'grant_refused: THIS_MEMBERSHIP_CAN_ONLY_BE_PURCHASES_ONCE',
  updated_at: minutesBefore(NOON, 3),
  ...over,
})
const seed = ({ purchases = [purchase()], sends = [], errors } = {}) => createFakeDb({
  tables: {
    trial_purchases: purchases,
    push_event_sends: sends,
    locations: [{ id: LOC, name: 'Stillorgan', timezone: 'Europe/Dublin' }, { id: NY, name: 'New York', timezone: 'America/New_York' }],
  },
  errors,
})

let send
beforeEach(() => {
  vi.clearAllMocks()
  send = vi.fn(async () => ({ sent: 1, skipped: 0, invalidated: 0, failed: 0, deduped: 0 }))
})

describe('sweepTrialNeedsHandPushes', () => {
  it('tells the studio\'s owners and managers once, on the "customer needs a person" category, judged at that studio', async () => {
    const res = await sweepTrialNeedsHandPushes(seed(), { nowMs: NOON, send })
    expect(res).toMatchObject({ ok: true, checked: 1, sent: 1, quiet: 0, already: 0, failed: 0 })
    expect(send).toHaveBeenCalledTimes(1)
    const [, key, locationId, roles, payload, opts] = send.mock.calls[0]
    expect(key).toBe(`trial_needs_hand:${TP}`)
    expect(key).toBe(trialNeedsHandKey(TP))
    expect(locationId).toBe(LOC)
    expect(roles).toEqual(['owner', 'manager'])
    expect(roles).toBe(TRIAL_NEEDS_HAND_ROLES)
    expect(opts).toEqual({ locationScoped: true })
    expect(payload.category).toBe(AGENT_HANDOFF_PUSH_CATEGORY)
    expect(payload.data).toEqual({ type: 'trial_needs_hand', contact_id: CONTACT })
  })

  it('says who paid, how much, for what and where to go, and never an email address or a phone number', () => {
    const p = buildTrialNeedsHandPayload({ productName: 'The 14 Day Reset', amountCents: 3900, currency: 'EUR', buyerFirstName: 'Ava', locationName: 'Stillorgan', contactId: CONTACT })
    expect(p.title).toBe('Paid trial needs a person · Stillorgan')
    expect(p.body).toBe('Ava paid €39 for The 14 Day Reset but it is not on their account. Open Approvals on the web, then Paid trials.')
    // No name on the row, no studio name read: still a sentence.
    const bare = buildTrialNeedsHandPayload({ productName: '', amountCents: 3950, currency: 'EUR', buyerFirstName: '', locationName: '', contactId: null })
    expect(bare.title).toBe('Paid trial needs a person')
    expect(bare.body).toBe('A buyer paid €39.50 for a trial but it is not on their account. Open Approvals on the web, then Paid trials.')
    expect(bare.data).toEqual({ type: 'trial_needs_hand' })
  })

  it('a purchase already told about is not told again, even after a retry was refused a second time', async () => {
    const db = seed({
      purchases: [purchase({ updated_at: minutesBefore(NOON, 1) })],
      sends: [{ event_key: trialNeedsHandKey(TP), recipient_id: '55555555-5555-4555-8555-555555555555' }],
    })
    const res = await sweepTrialNeedsHandPushes(db, { nowMs: NOON, send })
    expect(res).toMatchObject({ ok: true, checked: 1, sent: 0, already: 1 })
    expect(send).not.toHaveBeenCalled()
  })

  it.each([
    ['not paid', { payment_status: 'pending' }],
    ['a help request nobody paid for', { status: 'help_requested', payment_status: null }],
    ['back with the processor', { status: 'queued' }],
    ['granted', { status: 'granted' }],
    ['closed as refunded', { status: 'refunded' }],
  ])('a row that is %s gets no push', async (_label, over) => {
    const res = await sweepTrialNeedsHandPushes(seed({ purchases: [purchase(over)] }), { nowMs: NOON, send })
    expect(res).toMatchObject({ ok: true, checked: 0, sent: 0 })
    expect(send).not.toHaveBeenCalled()
  })

  it('a purchase that stopped more than a day ago is left to the Approvals tab and the alert email', async () => {
    const res = await sweepTrialNeedsHandPushes(seed({ purchases: [purchase({ updated_at: minutesBefore(NOON, 24 * 60 + 5) })] }), { nowMs: NOON, send })
    expect(res).toMatchObject({ ok: true, checked: 0, sent: 0 })
    expect(send).not.toHaveBeenCalled()
  })

  it('outside 07:00 to 22:00 at the studio nothing is sent, and the morning tick sends it', async () => {
    const stuckAt = at('22:05') - 24 * 3_600_000 // 22:05 the evening before
    const db = seed({ purchases: [purchase({ updated_at: new Date(stuckAt).toISOString() })] })
    const night = await sweepTrialNeedsHandPushes(db, { nowMs: at('06:58'), send })
    expect(night).toMatchObject({ ok: true, checked: 1, sent: 0, quiet: 1 })
    expect(send).not.toHaveBeenCalled()
    const morning = await sweepTrialNeedsHandPushes(db, { nowMs: at('07:00'), send })
    expect(morning).toMatchObject({ ok: true, checked: 1, sent: 1, quiet: 0 })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('the hours are the studio\'s own clock, not the server\'s', async () => {
    // 12:00 in Dublin is 07:00 in New York (inside); 11:00 UTC is 06:00 there (outside).
    const db = seed({ purchases: [purchase({ location_id: NY, updated_at: minutesBefore(at('11:00'), 3) })] })
    expect(await sweepTrialNeedsHandPushes(db, { nowMs: at('11:00'), send })).toMatchObject({ sent: 0, quiet: 1 })
    expect(await sweepTrialNeedsHandPushes(db, { nowMs: NOON, send })).toMatchObject({ sent: 1, quiet: 0 })
    expect(send.mock.calls[0][4].title).toBe('Paid trial needs a person · New York')
  })

  it('a studio whose saved timezone is not a real one is judged on the default clock, with one warning', async () => {
    const db = createFakeDb({ tables: {
      trial_purchases: [purchase(), purchase({ id: '66666666-6666-4666-8666-666666666666' })],
      push_event_sends: [],
      locations: [{ id: LOC, name: 'Stillorgan', timezone: 'Mars/Phobos' }],
    } })
    expect(await sweepTrialNeedsHandPushes(db, { nowMs: NOON, send })).toMatchObject({ ok: true, sent: 2, quiet: 0 })
    expect(logWarn).toHaveBeenCalledTimes(1)
  })

  it('a send that reached nobody or failed is counted, never called sent, and never throws', async () => {
    send.mockResolvedValueOnce({ sent: 0, skipped: 0, invalidated: 0, failed: 2, deduped: 0 })
    expect(await sweepTrialNeedsHandPushes(seed(), { nowMs: NOON, send })).toMatchObject({ ok: true, sent: 0, failed: 1 })
    send.mockResolvedValueOnce({ sent: 0, skipped: 0, invalidated: 0, failed: 0, recipients_failed: 1 })
    expect(await sweepTrialNeedsHandPushes(seed(), { nowMs: NOON, send })).toMatchObject({ ok: true, sent: 0, failed: 1 })
    send.mockRejectedValueOnce(new Error('expo down'))
    expect(await sweepTrialNeedsHandPushes(seed(), { nowMs: NOON, send })).toMatchObject({ ok: true, sent: 0, failed: 1 })
    // Nobody at the studio has the app: nothing to retry, not a failure.
    send.mockResolvedValueOnce({ sent: 0, skipped: 2, invalidated: 0, failed: 0, deduped: 0 })
    expect(await sweepTrialNeedsHandPushes(seed(), { nowMs: NOON, send })).toMatchObject({ ok: true, sent: 0, failed: 0, undelivered: 1 })
  })

  it('purchases that cannot be read: not ok, nothing sent', async () => {
    const res = await sweepTrialNeedsHandPushes(seed({ errors: { trial_purchases: { select: { message: 'boom' } } } }), { nowMs: NOON, send })
    expect(res).toMatchObject({ ok: false, sent: 0 })
    expect(send).not.toHaveBeenCalled()
    expect(logError).toHaveBeenCalled()
  })

  it('studios that cannot be read: the hours cannot be judged, so nothing is sent and the next tick tries again', async () => {
    const res = await sweepTrialNeedsHandPushes(seed({ errors: { locations: { select: { message: 'boom' } } } }), { nowMs: NOON, send })
    expect(res).toMatchObject({ ok: false, sent: 0 })
    expect(send).not.toHaveBeenCalled()
  })

  // This sweep runs every two minutes. The sender fails OPEN when it cannot
  // write its own record (it sends without one), which is right for a single
  // event and would be a push every two minutes here. So a record this sweep
  // cannot read holds the tick: a delay the next tick ends, never a storm.
  it('an unreadable record of earlier sends holds the tick: nothing is sent, the run is not ok, and the next tick sends', async () => {
    const res = await sweepTrialNeedsHandPushes(seed({ errors: { push_event_sends: { select: { message: 'boom' } } } }), { nowMs: NOON, send })
    expect(res).toMatchObject({ ok: false, checked: 1, sent: 0, failed: 0 })
    expect(send).not.toHaveBeenCalled()
    expect(logError).toHaveBeenCalledWith('trial-needs-hand-push', expect.stringMatching(/earlier sends unreadable/), expect.any(Object))
    // Readable again two minutes later: told once.
    expect(await sweepTrialNeedsHandPushes(seed(), { nowMs: NOON + 120_000, send })).toMatchObject({ ok: true, sent: 1 })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('a sender that answers nothing at all is a failed send, not "nobody to tell"', async () => {
    send.mockResolvedValueOnce(undefined)
    expect(await sweepTrialNeedsHandPushes(seed(), { nowMs: NOON, send })).toMatchObject({ ok: true, sent: 0, failed: 1, undelivered: 0 })
  })

  it('nothing waiting is a clean run', async () => {
    expect(await sweepTrialNeedsHandPushes(seed({ purchases: [] }), { nowMs: NOON, send })).toEqual({ ok: true, checked: 0, sent: 0, quiet: 0, already: 0, failed: 0, undelivered: 0 })
    expect(send).not.toHaveBeenCalled()
  })
})

// The push rides the "customer needs a person" switch, so the two places a
// person reads what that switch covers must name it: the notifications page
// and the hint beside the switch itself. Otherwise someone who turns it off
// for Mia's handoffs loses this alert without being told.
describe('the switch this push rides says so', () => {
  it('the notifications page names the paid trial and who is told', () => {
    const entry = getNotificationCategory(AGENT_HANDOFF_PUSH_CATEGORY)
    expect(entry.description).toMatch(/paid trial/i)
    expect(entry.trigger.source).toMatch(/process-trial-purchases/)
    expect(entry.recipients.detail).toMatch(/paid trial/i)
  })

  it('the hint beside the switch names it too', () => {
    const entry = MOBILE_PERMISSIONS.find((perm) => perm.key === `notify_${AGENT_HANDOFF_PUSH_CATEGORY}`)
    expect(entry.hint).toMatch(/paid trial/i)
  })
})
