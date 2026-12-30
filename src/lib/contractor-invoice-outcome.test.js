// CONTRINV.1 — what a contractor sees and is told, and the way back from accounts.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/contractor-invoice-email', () => ({ sendInvoiceApprovedEmail: vi.fn(), sendInvoiceDeclinedEmail: vi.fn() }))
vi.mock('@/lib/push-dedup', () => ({ sendPushOnce: vi.fn(async () => ({})), notifyUsersOnce: vi.fn(async () => ({})) }))
vi.mock('@/lib/audit', () => ({ logAuditEvent: vi.fn(async () => ({})) }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))

import { sendInvoiceApprovedEmail, sendInvoiceDeclinedEmail } from '@/lib/contractor-invoice-email'
import { sendPushOnce, notifyUsersOnce } from '@/lib/push-dedup'
import { logError } from '@/lib/log'
import { contractorView, reviewerLifecycle, rateNote, tellContractor, returnInvoiceFromAccounts } from './contractor-invoice-outcome.js'

const FULL = {
  id: 'inv1', contractor_id: 'c1', location_id: 'loc1', status: 'awaiting_accountant_review',
  period_start: '2026-10-01', period_end: '2026-10-31', invoice_amount: 1250, approved_at: '2026-11-02T10:00:00Z',
  already_paid_at: '2026-11-02T10:00:00Z', xero_synced_at: '2026-11-03T10:00:00Z', xero_email_message_id: 'x',
  scheduled_hours_at_review: 40, estimated_cost_at_review: 800, hourly_rate_at_review: 20,
  contractor: { id: 'c1', full_name: 'Sam Demo', email: 'sam@example.test', hourly_rate: 20 },
}

beforeEach(() => {
  vi.clearAllMocks()
  sendInvoiceApprovedEmail.mockResolvedValue({ messageId: 'm' })
  sendInvoiceDeclinedEmail.mockResolvedValue({ messageId: 'm' })
})

describe('contractorView', () => {
  it.each([
    ['submitted', 'Waiting'], ['approved', 'Approved'], ['awaiting_accountant_review', 'Approved'],
    ['declined', 'Rejected'], ['revoked', 'Withdrawn'],
  ])('%s reads %s', (status, label) => {
    expect(contractorView({ ...FULL, status }).lifecycle.label).toBe(label)
  })

  it('carries no rate, roster figure, Xero progress or already-paid mark', () => {
    const view = contractorView(FULL)
    expect(view.status).toBe('approved')
    expect(JSON.stringify(view)).not.toMatch(/rate|hours|cost|xero|already_paid|accountant/)
    expect(view.contractor).toEqual({ id: 'c1', full_name: 'Sam Demo', email: 'sam@example.test' })
  })
})

describe('reviewerLifecycle', () => {
  it('says already paid, and otherwise keeps the shared label', () => {
    expect(reviewerLifecycle({ status: 'approved', already_paid_at: 'x' }).label).toBe('Already paid')
    expect(reviewerLifecycle({ status: 'awaiting_accountant_review' }, { status: 'forwarded' }).label).toBe('Sent to Xero')
  })
})

describe('rateNote', () => {
  const figures = (over = {}) => ({ scheduled_hours: 40, hourly_rate: 20, comparison: { significant: true }, ...over })
  it('puts what the invoice works out at beside the rate on the profile', () => {
    expect(rateNote(figures(), 1000)).toMatch(/€25\.00 an hour .* profile says €20\.00/)
  })
  it('is quiet when the amount is close, or there are no hours to divide by', () => {
    expect(rateNote(figures({ comparison: { significant: false } }), 810)).toBeNull()
    expect(rateNote(figures({ scheduled_hours: 0 }), 1000)).toBeNull()
    expect(rateNote(null, 1000)).toBeNull()
  })
  it('says when no rate is set', () => {
    expect(rateNote(figures({ hourly_rate: null, comparison: { verdict: 'unknown' } }), 1000)).toMatch(/No hourly rate is set/)
  })
})

describe('tellContractor', () => {
  it('sends the email and a plain push, so nobody is emailed twice', async () => {
    expect(await tellContractor({}, FULL, 'approved')).toEqual({ emailed: true })
    expect(sendPushOnce).toHaveBeenCalledTimes(1)
    expect(notifyUsersOnce).not.toHaveBeenCalled()
    expect(sendPushOnce.mock.calls[0][3].body).not.toMatch(/payment|accountant|Xero/i)
  })
  it.each([['threw', () => Promise.reject(new Error('down'))], ['was skipped', async () => ({ skipped: true })]])(
    'falls back to the push that can email when the email %s', async (_n, impl) => {
      sendInvoiceDeclinedEmail.mockImplementation(impl)
      const inv = { ...FULL, decline_reason: 'Wrong month' }
      expect(await tellContractor({}, inv, 'declined')).toEqual({ emailed: false })
      expect(notifyUsersOnce.mock.calls[0][3]).toMatchObject({ title: 'Invoice rejected', body: 'October 2026: Wrong month', category: 'invoice_declined' })
    })
  it('never throws', async () => {
    sendPushOnce.mockRejectedValueOnce(new Error('down'))
    await expect(tellContractor({}, FULL, 'approved')).resolves.toEqual({ emailed: true })
  })
})

describe('returnInvoiceFromAccounts', () => {
  const row = { id: 'q1', location_id: 'loc1', status: 'data_approved', source_type: 'contractor_invoice', source_contractor_invoice_id: 'inv1', data_reviewed_at: '2026-11-03T00:00:00Z', data_reviewed_by: 'u9' }
  const user = { id: 'u1', full_name: 'Alex Demo', email: 'alex@example.test' }
  const seed = (status = 'awaiting_accountant_review') => createFakeDb({ tables: {
    contractor_invoices: [{ id: 'inv1', contractor_id: 'c1', location_id: 'loc1', status, period_start: '2026-10-01', invoice_amount: 1250 }],
    invoices_queue: [{ id: 'q1', location_id: 'loc1', status: 'rejected', reject_reason: 'Wrong total', rejected_stage: 'data' }],
  } })

  it('rejects the invoice with the reason and tells the contractor', async () => {
    const db = seed()
    expect(await returnInvoiceFromAccounts(db, { row, reason: 'Wrong total', user })).toEqual({ ok: true })
    expect(db.tables.contractor_invoices[0]).toMatchObject({ status: 'declined', decline_reason: 'Wrong total', reviewed_by: 'u1' })
    expect(sendInvoiceDeclinedEmail).toHaveBeenCalledWith('inv1')
  })
  it('leaves any other kind of queue row alone', async () => {
    const db = seed()
    await returnInvoiceFromAccounts(db, { row: { ...row, source_type: 'supplier_email', source_contractor_invoice_id: null }, reason: 'x', user })
    expect(db.tables.contractor_invoices[0].status).toBe('awaiting_accountant_review')
  })
  it('tells nobody when the invoice had already moved on', async () => {
    expect(await returnInvoiceFromAccounts(seed('declined'), { row, reason: 'x', user })).toEqual({ ok: true })
    expect(sendInvoiceDeclinedEmail).not.toHaveBeenCalled()
  })
  it('puts the queue row back when the invoice cannot be written', async () => {
    const db = seed()
    db.errors.contractor_invoices = { update: { message: 'boom' } }
    expect(await returnInvoiceFromAccounts(db, { row, reason: 'x', user })).toEqual({ ok: false })
    expect(db.tables.invoices_queue[0]).toMatchObject({ status: 'data_approved', reject_reason: null, rejected_stage: null, data_reviewed_by: 'u9' })
    expect(logError).toHaveBeenCalled()
    expect(sendInvoiceDeclinedEmail).not.toHaveBeenCalled()
  })
})
