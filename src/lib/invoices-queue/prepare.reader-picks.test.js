// The reader reads a document; it never chooses the Xero supplier or the Xero
// account. Those are a person's picks or the server's own match (the supplier
// rules), so a supplier or account named only by the reader's output is
// dropped and the row keeps its review reason: it cannot come out Ready.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createHash } from 'node:crypto'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'
import { prepareInvoiceRow } from './prepare.js'
import { isReady } from './readiness.js'

vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logWarn: vi.fn(), logError: vi.fn() }))
// The default Xero lookup must never run in a test: every test injects deps.xero.
vi.mock('@/lib/xero/client', () => ({ withFreshToken: vi.fn(async () => { throw new Error('no real Xero in tests') }) }))

const LOC = '11111111-1111-4111-8111-111111111111'
const CONTACT = 'c0000000-0000-4000-8000-000000000001'
const ACCOUNT = 'a0000000-0000-4000-8000-000000000001'
const NOW = new Date('2026-11-22T12:00:00.000Z')
const BYTES = Buffer.from('%PDF-1.4\nDummy invoice\n', 'latin1')
const HASH = createHash('sha256').update(BYTES).digest('hex')

const rate = (tax_type, effective_rate) => ({ location_id: LOC, tax_type, effective_rate, status: 'ACTIVE', can_apply_to_expenses: true })
const RATES = [rate('INPUT2', 23), rate('INPUT3', 13.5), rate('NONE', 0)]
const knownContact = { location_id: LOC, xero_contact_id: CONTACT, name: 'Dummy Known Ltd', email: 'accounts@example.test', status: 'ACTIVE', is_supplier: true }
const knownDefaults = (over = {}) => ({
  location_id: LOC, xero_contact_id: CONTACT, supplier_name: 'Dummy Known Ltd',
  default_xero_account_id: ACCOUNT, default_account_code: '400', default_category: null, default_tax_type: 'INPUT2', ...over,
})

const queueRow = (over = {}) => ({
  id: 'q2', location_id: LOC, status: 'received', source_type: 'supplier_email',
  attachment_bucket: 'invoices', attachment_path: 'inbound/q2.pdf', attachment_mime_type: 'application/pdf',
  content_hash: HASH, received_at: '2026-11-20T10:00:00.000Z', extracted_fields: null, review_reasons: [],
  not_invoice_reason: null, analysis_queued_at: '2026-11-20T10:00:01.000Z', analysis_claimed_at: '2026-11-20T10:00:02.000Z',
  ...over,
})
const read = (over = {}) => ({
  supplier_name: 'Dummy Unknown Ltd', invoice_number: 'T-1', invoice_date: '2026-11-01', currency: 'EUR',
  subtotal: 100, tax_amount: 23, total: 123, document_type: 'invoice', line_items: [], ...over,
})
const READER_PICKS = {
  account_code: '400',
  xero_account_id: 'dummy-acct',
  xero_contact_ref: { kind: 'new', name: 'Dummy Unknown Ltd' },
}

let db
const setup = (tables = {}) => {
  db = createFakeDb({ tables: { invoices_queue: [queueRow()], xero_tax_rates: RATES, ...tables } })
  db.storage = { from: () => ({ download: vi.fn(async () => ({ data: new Blob([BYTES]), error: null })) }) }
}
const stored = () => db.tables.invoices_queue[0]
const run = (fields) => prepareInvoiceRow(db, { ...stored() }, {
  extract: vi.fn(async () => ({ ok: true, fields, raw_response: '{}' })),
  xero: { findBill: vi.fn(async () => null) },
  now: () => NOW,
})

beforeEach(() => setup())

describe('prepareInvoiceRow: a supplier or account named only by the reader', () => {
  it('control: an unknown supplier with no picks is a new supplier', async () => {
    expect(await run(read({ account_code: '400' }))).toEqual({ outcome: 'prepared', reasons: ['new_supplier'] })
  })

  it('a new supplier and an account from the reader do not make the row Ready', async () => {
    const out = await run(read(READER_PICKS))
    expect(out).toEqual({ outcome: 'prepared', reasons: ['new_supplier'] })
    const row = stored()
    expect(row.status).toBe('extracted')
    expect(row.review_reasons).toEqual(['new_supplier'])
    expect(isReady(row.review_reasons)).toBe(false)
    expect(row.extracted_fields.xero_contact_ref).toBeUndefined()
    expect(row.extracted_fields.xero_account_id).toBeUndefined()
  })

  it('an existing Xero contact id from the reader is not a match either', async () => {
    const out = await run(read({ ...READER_PICKS, xero_contact_ref: { kind: 'existing', xero_contact_id: 'dummy-contact', name: 'Dummy Unknown Ltd' } }))
    expect(out.reasons).toEqual(['new_supplier'])
    expect(stored().extracted_fields.xero_contact_ref).toBeUndefined()
  })

  it('the reader\'s account code suggestion is still shown to the bookkeeper', async () => {
    await run(read(READER_PICKS))
    expect(stored().extracted_fields.account_code).toBe('400')
  })

  it('a supplier the server matched is booked with the server\'s picks, whatever the reader said', async () => {
    setup({ xero_contacts: [knownContact], xero_supplier_defaults: [knownDefaults()] })
    const out = await run(read({ supplier_name: 'Dummy Known Ltd', ...READER_PICKS, account_code: '999' }))
    expect(out).toEqual({ outcome: 'prepared', reasons: [] })
    expect(stored().extracted_fields).toMatchObject({
      xero_contact_ref: { kind: 'existing', xero_contact_id: CONTACT, name: 'Dummy Known Ltd' },
      xero_account_id: ACCOUNT,
      account_code: '400',
    })
  })

  it('a matched supplier with no remembered account still needs an account, even when the reader names one', async () => {
    setup({ xero_contacts: [knownContact] })
    const out = await run(read({ supplier_name: 'Dummy Known Ltd', xero_account_id: 'dummy-acct', account_code: '400' }))
    expect(out.reasons).toEqual(['no_account'])
    expect(stored().extracted_fields.xero_contact_ref).toMatchObject({ kind: 'existing', xero_contact_id: CONTACT })
    expect(stored().extracted_fields.xero_account_id).toBeUndefined()
  })
})
