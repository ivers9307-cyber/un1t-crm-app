// Monthly host statements (HOST-PORTAL.13, HOSTEARN.1) — month list, month
// window and CSV builder. The statement is cut from the same ledger the
// Earnings page sums (host-revenue.js), so these tests build rows the way the
// loader does and check the statement against the same summary.

import { describe, it, expect } from 'vitest'
import { statementMonths, monthWindow, buildStatementCsv, netBasisNote } from './host-statements.js'
import { buildHostLedger, summarizeHostLedger } from './host-revenue.js'
import { PLATFORM_NAME } from './brand-name.js'
import { DEFAULT_TZ } from '@shared/zoned-time'

const ZONE = DEFAULT_TZ
// A settled stripe_connect payment row: the buyer paid ticket + booking fee.
const paid = (over = {}) => ({
  id: 'p1', race_event_id: 'ev1', amount_cents: 4700, application_fee_cents: 200,
  net_to_host_cents: 4500, refunded_amount_cents: 0, status: 'completed',
  created_at: '2026-07-03T10:15:00.000Z', completed_at: '2026-07-03T10:16:00.000Z', ...over,
})
const names = { ev1: 'Spring Hyrox' }
const statement = (payments, month, { disputes = [], stripe = true, hostName = 'Acme Events', eventNameById = names } = {}) => {
  const summary = summarizeHostLedger(buildHostLedger(payments, disputes), [], monthWindow(month, ZONE))
  return { summary, csv: buildStatementCsv({ hostName, month, zone: ZONE, summary, eventNameById, stripe }) }
}

describe('monthWindow', () => {
  it('is the calendar month on the studio clock, not in UTC', () => {
    // Dublin is UTC+1 in July: the month starts at 23:00 UTC on 30 June.
    const w = monthWindow('2026-07', ZONE)
    expect(new Date(w.startMs).toISOString()).toBe('2026-06-30T23:00:00.000Z')
    expect(new Date(w.endMs).toISOString()).toBe('2026-07-31T23:00:00.000Z')
  })

  it('rolls December into the next year and refuses a malformed month', () => {
    const w = monthWindow('2026-12', ZONE)
    expect(new Date(w.endMs).toISOString()).toBe('2027-01-01T00:00:00.000Z')
    expect(monthWindow('2026-13', ZONE)).toBeNull()
    expect(monthWindow('garbage', ZONE)).toBeNull()
    expect(monthWindow(null, ZONE)).toBeNull()
  })
})

describe('statementMonths', () => {
  it('returns [] for no lines', () => {
    expect(statementMonths([], ZONE)).toEqual([])
    expect(statementMonths(null, ZONE)).toEqual([])
  })

  it('lists the months money moved in, newest first: completion and refund, never the entry date', () => {
    const { lines } = buildHostLedger([
      // Entered in May, paid in June, refunded in September.
      paid({ created_at: '2026-05-30T10:00:00Z', completed_at: '2026-06-02T10:00:00Z', refunded_amount_cents: 1000, refunded_at: '2026-09-09T10:00:00Z' }),
      paid({ id: 'p2', completed_at: '2026-06-20T10:00:00Z' }),
    ])
    expect(statementMonths(lines, ZONE)).toEqual(['2026-09', '2026-06'])
  })

  it('puts a payment completed just after local midnight in the local month, and skips unreadable times', () => {
    const { lines } = buildHostLedger([
      // 23:30 UTC on 30 June is 00:30 on 1 July in Dublin.
      paid({ completed_at: '2026-06-30T23:30:00Z' }),
      paid({ id: 'p2', completed_at: null, created_at: null }),
    ])
    expect(statementMonths(lines, ZONE)).toEqual(['2026-07'])
  })
})

describe('buildStatementCsv', () => {
  const HEADER = `Date,Event,Type,Gross ticket sales,Refunds,Disputes held,Payment processing fees,Net,Booking fee (paid by the buyer to ${PLATFORM_NAME})`

  it('renders the heading rows, one row per ledger line and a totals row made from the same summary (CRLF)', () => {
    const { csv, summary } = statement([
      paid({ provider_fee_cents: 93 }),
      paid({ id: 'p2', completed_at: '2026-07-20T09:00:00Z', provider_fee_cents: 93, refunded_amount_cents: 1000, refunded_at: '2026-07-21T09:00:00Z' }),
    ], '2026-07')
    const lines = csv.split('\r\n')
    expect(lines[0]).toBe('Statement for Acme Events')
    expect(lines[1]).toBe('Month,2026-07')
    expect(lines[2]).toBe(`Time zone,${ZONE}`)
    expect(lines[3]).toBe('')
    expect(lines[4]).toBe(HEADER)
    expect(lines[5]).toBe('2026-07-03,Spring Hyrox,Sale,45.00,,,0.93,44.07,2.00')
    expect(lines[6]).toBe('2026-07-20,Spring Hyrox,Sale,45.00,,,0.93,44.07,2.00')
    // A negative amount is a plain number, not a quoted "formula".
    expect(lines[7]).toBe('2026-07-21,Spring Hyrox,Refund,,10.00,,,-10.00,')
    expect(lines[8]).toBe('')
    expect(lines[9]).toBe('Totals,,,90.00,10.00,0.00,1.86,78.14,4.00')
    expect(lines[11]).toBe('"Net is after refunds, disputes held and payment processing fees."')
    expect(summary.totals.net_cents).toBe(7814)
  })

  it('leaves an unrecorded processing fee EMPTY, never 0.00, and says the net is before fees', () => {
    const { csv } = statement([paid()], '2026-07')
    const lines = csv.split('\r\n')
    expect(lines[5]).toBe('2026-07-03,Spring Hyrox,Sale,45.00,,,,45.00,2.00')
    expect(lines[7]).toBe('Totals,,,45.00,0.00,0.00,,45.00,2.00')
    expect(lines[9]).toContain('Net is before payment processing fees')
    expect(lines[9]).toContain('Stripe dashboard')
    // HOSTEARN.1 — the limits, said to the host.
    expect(lines[10]).toBe('"These figures come from the bookings and refunds made here. A refund made directly in Stripe, and Stripe\'s own dispute fees, can differ. Your Stripe dashboard is the record of your payouts."')
  })

  it('says how many fees are recorded when only some are', () => {
    const { csv } = statement([paid({ provider_fee_cents: 93 }), paid({ id: 'p2' })], '2026-07')
    expect(csv).toContain('Payment processing fees are recorded for 1 of 2 payments.')
    expect(csv.split('\r\n')[8]).toBe('Totals,,,90.00,0.00,0.00,0.93,89.07,4.00')
  })

  it('does not point a non-Stripe host at a Stripe dashboard', () => {
    const { csv } = statement([paid({ application_fee_cents: null, net_to_host_cents: null, amount_cents: 5000 })], '2026-07', { stripe: false })
    const lines = csv.split('\r\n')
    expect(lines[5]).toBe('2026-07-03,Spring Hyrox,Sale,50.00,,,,50.00,0.00')
    expect(csv).not.toContain('Stripe')
    expect(csv.split('\r\n')).toHaveLength(10)
  })

  it('puts a sale in the month it completed and its refund in the month it was refunded', () => {
    const rows = [paid({ created_at: '2026-06-28T10:00:00Z', completed_at: '2026-07-02T10:00:00Z', status: 'refunded', refunded_amount_cents: 4700, refunded_at: '2026-08-04T10:00:00Z' })]
    expect(statement(rows, '2026-06').csv.split('\r\n')[5]).toBe('')
    expect(statement(rows, '2026-07').csv.split('\r\n')[5]).toBe('2026-07-02,Spring Hyrox,Sale,45.00,,,,45.00,2.00')
    // A full refund costs the host the ticket: the booking fee goes back too.
    expect(statement(rows, '2026-08').csv.split('\r\n')[5]).toBe('2026-08-04,Spring Hyrox,Refund,,45.00,,,-45.00,')
  })

  it('lists a dispute held in the month it opened and a date change as its own type', () => {
    const { csv } = statement([
      paid(),
      paid({ id: 'p2', kind: 'move_gap', amount_cents: 1500, application_fee_cents: null, net_to_host_cents: 1500, completed_at: '2026-07-05T10:00:00Z' }),
    ], '2026-07', { disputes: [{ source_id: 'p1', amount_cents: 4700, status: 'needs_response', created_at: '2026-07-09T10:00:00Z' }] })
    const lines = csv.split('\r\n')
    expect(lines[6]).toBe('2026-07-05,Spring Hyrox,Date change,15.00,,,,15.00,0.00')
    expect(lines[7]).toBe('2026-07-09,Spring Hyrox,Dispute,,,47.00,,-47.00,')
    expect(lines[9]).toBe('Totals,,,60.00,0.00,47.00,,13.00,2.00')
  })

  it('dates a row on the studio calendar', () => {
    const { csv } = statement([paid({ completed_at: '2026-06-30T23:30:00Z' })], '2026-07')
    expect(csv.split('\r\n')[5].startsWith('2026-07-01,')).toBe(true)
  })

  it('applies the csvCell formula-injection guard to event names', () => {
    const { csv } = statement([paid()], '2026-07', { eventNameById: { ev1: '=SUM(A1:A9)' } })
    expect(csv.split('\r\n')[5]).toBe("2026-07-03,'=SUM(A1:A9),Sale,45.00,,,,45.00,2.00")
  })

  it('falls back to "Unknown event" and quotes host names containing commas', () => {
    const { csv } = statement([paid()], '2026-07', { eventNameById: {}, hostName: 'Acme, Ltd' })
    expect(csv.split('\r\n')[5]).toContain('Unknown event')
    expect(csv.split('\r\n')[0]).toBe('"Statement for Acme, Ltd"')
  })

  it('emits an empty statement (headings + zero totals) for a month with nothing in it', () => {
    const { csv } = statement([], '2026-07')
    const lines = csv.split('\r\n')
    expect(lines[4]).toBe(HEADER)
    expect(lines[6]).toBe('Totals,,,0.00,0.00,0.00,0.00,0.00,0.00')
  })
})

describe('netBasisNote', () => {
  it('names the basis in words', () => {
    expect(netBasisNote({ net_basis: 'after_fees' })).toMatch(/^Net is after/)
    expect(netBasisNote({ net_basis: 'before_fees' })).toMatch(/^Net is before payment processing fees/)
    expect(netBasisNote({ net_basis: 'partial_fees', fee_known_count: 2, fee_expected_count: 5 }, { stripe: true })).toContain('2 of 5')
    // No basis is not assumed to be the good one.
    expect(netBasisNote({})).toMatch(/^Net is before/)
  })
})
