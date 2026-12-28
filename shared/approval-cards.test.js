import { describe, it, expect } from 'vitest'
import { dayWords, approvalCardSummary, mergeTimeline, APPROVAL_KIND_LABELS } from './approval-cards.js'

describe('approvalCardSummary', () => {
  it('class_booking → class name + time', () => {
    expect(approvalCardSummary({
      kind: 'class_booking',
      details: { class_name: 'Core Fusion', class_time: 'Wed 9:30am' },
    })).toBe('Core Fusion · Wed 9:30am')
  })
  it('pause → date span + reason', () => {
    expect(approvalCardSummary({
      kind: 'pause',
      details: { start_date: '2026-08-01', end_date: '2026-09-01', reason: 'travel' },
    })).toMatch(/^1 Aug 2026 → 1 Sept? 2026 · travel$/)
  })
  it('event_cancellation → event name + date', () => {
    expect(approvalCardSummary({
      kind: 'event_cancellation',
      details: { event_name: 'Hyrox Sim', event_date: 'Sat 12 Jul' },
    })).toBe('Hyrox Sim · Sat 12 Jul')
  })
  it('falls back to the kind label when details are empty', () => {
    expect(approvalCardSummary({ kind: 'cancellation', details: {} }))
      .toBe(APPROVAL_KIND_LABELS.cancellation + ' request')
  })
  it('never throws on null input', () => {
    expect(() => approvalCardSummary(null)).not.toThrow()
  })
  // UN1TWRITE.8 — the record-only refund card never reads "Refund request request".
  it('refund_request → the reason in words and the amount, matching the /approvals subtitle', () => {
    expect(approvalCardSummary({ kind: 'refund_request', details: { reason: 'double_payment', amount_cents: 1500, currency: 'EUR' } }))
      .toBe('Double payment · €15')
    expect(approvalCardSummary({ kind: 'refund_request', details: { reason: 'late_cancel', amount_cents: 1250 } }))
      .toBe('Late cancel · €12.50')
    expect(approvalCardSummary({ kind: 'refund_request', details: { reason: 'member_request' } })).toBe('Member request')
  })
  it('refund_request with nothing known reads "Refund request", not "Refund request request"', () => {
    expect(approvalCardSummary({ kind: 'refund_request', details: {} })).toBe('Refund request')
  })
  it("labels refund_request 'Refund request'", () => {
    expect(APPROVAL_KIND_LABELS.refund_request).toBe('Refund request')
  })
})

describe('mergeTimeline', () => {
  const msg = (id, ts) => ({ id, sent_at: ts, body: 'x' })
  const req = (id, ts) => ({ id, created_at: ts, kind: 'class_booking', status: 'pending' })

  it('interleaves messages and requests chronologically ascending', () => {
    const out = mergeTimeline(
      [msg('m1', '2026-07-01T10:00:00Z'), msg('m2', '2026-07-01T12:00:00Z')],
      [req('r1', '2026-07-01T11:00:00Z')],
    )
    expect(out.map(i => i.key)).toEqual(['m:m1', 'a:r1', 'm:m2'])
  })

  it('same-timestamp: message renders before the approval it triggered', () => {
    const out = mergeTimeline([msg('m1', '2026-07-01T10:00:00Z')], [req('r1', '2026-07-01T10:00:00Z')])
    expect(out.map(i => i.kind)).toEqual(['message', 'approval'])
  })

  it('tags items with kind + stable key and carries the source object', () => {
    const out = mergeTimeline([msg('m1', '2026-07-01T10:00:00Z')], [])
    expect(out[0]).toMatchObject({ kind: 'message', key: 'm:m1' })
    expect(out[0].message.body).toBe('x')
  })

  it('handles empty/undefined inputs', () => {
    expect(mergeTimeline()).toEqual([])
    expect(mergeTimeline([], [])).toEqual([])
  })
})

// CANCEL-FORM.6 — form-originated cancellations carry a structured end date.
describe('CANCEL-FORM.6 — approvalCardSummary for form cancellations', () => {
  it('shows the reason and the requested end date', () => {
    expect(approvalCardSummary({ kind: 'cancellation', details: { reason: 'Too dear', requested_end_date: '2026-10-05' } }))
      .toBe('Too dear · ends 5 Oct 2026')
  })
  it('a Mia row with only a reason is unchanged', () => {
    expect(approvalCardSummary({ kind: 'cancellation', details: { reason: 'Moving away' } })).toBe('Moving away')
  })
})

describe('dayWords', () => {
  it('writes a calendar date in words, on the same day in every zone', () => {
    expect(dayWords('2026-10-05')).toBe('5 Oct 2026')
    expect(dayWords('2026-01-01')).toBe('1 Jan 2026')
  })
  it('gives back anything that is not a calendar date', () => {
    for (const v of ['next Friday', '2026-02-31', '2026-10-05T09:00:00Z', '', null, undefined]) expect(dayWords(v)).toBe(v)
  })
})
