import { describe, it, expect } from 'vitest'
import {
  formatFeeAmount, formatEventDate, renderHireFeeReceiptEmail, renderHireFeeOutstandingEmail,
  hireFeeReceiptSubject, hireFeeOutstandingSubject, buildHireFeeOpsAlert,
} from './host-hire-fee-email'

const brand = { name: 'Acme Fitness', shortName: 'ACME' }
const base = { hostName: 'Sam', eventName: 'Spring <script>alert(1)</script> Run', eventDate: 'Saturday 5 December 2026', amountCents: 15000, currency: 'eur', brand }

describe('formatting', () => {
  it('formats euro with two decimals', () => {
    expect(formatFeeAmount(15000)).toBe('€150.00')
    expect(formatFeeAmount(12345, 'EUR')).toBe('€123.45')
  })
  it('formats a bare date as that calendar day in any zone', () => {
    expect(formatEventDate('2026-12-05', 'America/Los_Angeles')).toBe('Saturday 5 December 2026')
  })
  it('formats an instant in the studio zone', () => {
    expect(formatEventDate('2026-12-05T23:30:00Z', 'Australia/Sydney')).toBe('Sunday 6 December 2026')
  })
  it('returns empty for no or bad date', () => {
    expect(formatEventDate(null, 'Europe/Dublin')).toBe('')
    expect(formatEventDate('nope', 'Europe/Dublin')).toBe('')
  })
})

describe('receipt', () => {
  const html = renderHireFeeReceiptEmail(base)
  it('escapes the event name', () => {
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
  })
  it('shows amount, date and brand', () => {
    expect(html).toContain('€150.00')
    expect(html).toContain('Saturday 5 December 2026')
    expect(html).toContain('Acme Fitness')
    expect(html).toContain('ACME')
  })
  it('floors on a neutral name with no brand and hard-codes no gym', () => {
    const plain = renderHireFeeReceiptEmail({ ...base, brand: null })
    expect(plain).not.toMatch(/UN1T|CCF|Hatch|Stillorgan/i)
    expect(hireFeeReceiptSubject(brand)).toContain('Acme Fitness')
  })
})

describe('outstanding', () => {
  const url = 'https://host.example.com/host/billing'
  it.each(['no_card', 'declined', 'in_doubt_timeout'])('links to Billing and escapes (%s)', (reason) => {
    const html = renderHireFeeOutstandingEmail({ ...base, reason, billingUrl: url })
    expect(html).toContain(`href="${url}"`)
    expect(html).toContain('€150.00')
    expect(html).toContain('Saturday 5 December 2026')
    expect(html).not.toContain('<script>')
    expect(html).toContain('Billing page')
  })
  it('no_card reads right for a changed card and never says "you have no card"', () => {
    const html = renderHireFeeOutstandingEmail({ ...base, reason: 'no_card', billingUrl: url })
    expect(html).toContain('could not take the venue hire fee')
    expect(html).toContain('card on file')
    expect(html).not.toMatch(/you have no card/i)
  })
  it('declined says the card was declined', () => {
    const html = renderHireFeeOutstandingEmail({ ...base, reason: 'declined', billingUrl: url })
    expect(html).toContain('declined')
    expect(hireFeeOutstandingSubject('declined', brand)).toContain('declined')
  })
  it('in_doubt_timeout says the fee has not been taken', () => {
    const html = renderHireFeeOutstandingEmail({ ...base, reason: 'in_doubt_timeout', billingUrl: url })
    expect(html).toContain('has not been taken')
  })
})

describe('ops alert', () => {
  it('tells a person to check Stripe before retrying on in_doubt_timeout', () => {
    const a = buildHireFeeOpsAlert({ eventName: 'Run', amountCents: 15000, reason: 'in_doubt_timeout', feeId: 'f1' })
    expect(a.htmlBody).toContain('check the fee in Stripe before retrying')
    expect(a.pushBody).toContain('Stripe')
  })
  it('escapes the event name and failure message', () => {
    const a = buildHireFeeOpsAlert({ eventName: '<b>x</b>', amountCents: 100, reason: 'declined', feeId: 'f1', failureMessage: '<i>' })
    expect(a.htmlBody).not.toContain('<b>')
    expect(a.htmlBody).not.toContain('<i>')
  })
})
