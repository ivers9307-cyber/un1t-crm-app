// A Glofox invoice or service id is global, but the row kept for it belongs
// to the studio that recorded it. A webhook authenticated for one studio may
// create and update only its own rows: a row another studio holds is left
// exactly as it was, nothing is written for the event, and it is logged.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logInfo: vi.fn(), logError: vi.fn() }))

import { logError } from '@/lib/log'
import { applyInvoiceWebhook, upsertGlofoxInvoice, parseInvoicePayload } from './glofox-invoices.js'
import { applyServiceWebhook } from './glofox-services.js'

const L1 = 'a0000000-0000-0000-0000-000000000001'
const L2 = 'b0000000-0000-0000-0000-000000000002'
const C1 = 'c0000000-0000-0000-0000-0000000000a1'
const C1B = 'c0000000-0000-0000-0000-0000000000a2'
const C2 = 'c0000000-0000-0000-0000-0000000000b1'

const contacts = () => [
  { id: C1, location_id: L1, email: 'c1@example.test', glofox_membership_state: 'active' },
  { id: C1B, location_id: L1, email: 'c1b@example.test', glofox_membership_state: 'active' },
  { id: C2, location_id: L2, email: 'c2@example.test', glofox_membership_state: 'active' },
]
const invoiceRow = (over = {}) => ({
  id: 'inv-1', location_id: L2, contact_id: C2, status: 'PAST_DUE', amount_cents: 5000,
  currency: 'eur', invoice_date: '2026-11-01T00:00:00.000Z', ...over,
})
const invoiceEvent = (over = {}) => ({
  Payload: { id: 'inv-1', status: 'PAID', total: 0, user: { email: 'c1@example.test' }, ...over },
})
const serviceRow = (over = {}) => ({
  id: 'svc-1', location_id: L2, contact_id: C2, status: 'active', paused: false, ...over,
})
const pausedServiceEvent = (over = {}) => ({
  payload: {
    id: 'svc-1', member_ids: ['m-1'], status: 'active',
    pause: { start_date: '2026-12-01T00:00:00Z', resume_date: '2026-12-20T00:00:00Z', duration_unit: 'day', duration_amount: 19 },
    ...over,
  },
})

const invoice = (db, id = 'inv-1') => db.tables.glofox_invoices.find((r) => r.id === id)
const service = (db, id = 'svc-1') => db.tables.glofox_services.find((r) => r.id === id)
const contact = (db, id) => db.tables.contacts.find((r) => r.id === id)

beforeEach(() => vi.clearAllMocks())

describe('applyInvoiceWebhook: an invoice id another studio holds', () => {
  it('leaves the other studio\'s row as it was and records nothing', async () => {
    const db = createFakeDb({ tables: { contacts: contacts(), glofox_invoices: [invoiceRow()] } })
    const out = await applyInvoiceWebhook(db, L1, C1, invoiceEvent())
    expect(out.ok).toBe(false)
    expect(out.reason).toBe('invoice_held_by_another_studio')
    expect(invoice(db)).toMatchObject({ location_id: L2, contact_id: C2, status: 'PAST_DUE', amount_cents: 5000 })
    expect(db.tables.glofox_invoices).toHaveLength(1)
    // Nothing was recorded, so no lifetime value is rewritten from it.
    expect(db.calls.some((c) => c.table === 'contacts' && c.op === 'update')).toBe(false)
    expect(logError).toHaveBeenCalled()
  })

  it('the studio that holds the row still updates it', async () => {
    const db = createFakeDb({ tables: { contacts: contacts(), glofox_invoices: [invoiceRow()] } })
    const out = await applyInvoiceWebhook(db, L2, C2, invoiceEvent({ total: 5000, user: { email: 'c2@example.test' } }))
    expect(out).toMatchObject({ ok: true, invoice_id: 'inv-1', invoice_status: 'PAID' })
    expect(invoice(db)).toMatchObject({ location_id: L2, contact_id: C2, status: 'PAID', amount_cents: 5000 })
    expect(contact(db, C2).lifetime_value_cents).toBe(5000)
    expect(logError).not.toHaveBeenCalled()
  })

  it('an id nobody holds is recorded for the studio the webhook was for', async () => {
    const db = createFakeDb({ tables: { contacts: contacts(), glofox_invoices: [invoiceRow()] } })
    const out = await applyInvoiceWebhook(db, L1, C1, invoiceEvent({ id: 'inv-2', total: 1200 }))
    expect(out.ok).toBe(true)
    expect(invoice(db, 'inv-2')).toMatchObject({ location_id: L1, contact_id: C1, status: 'PAID', amount_cents: 1200 })
    expect(invoice(db)).toMatchObject({ location_id: L2, contact_id: C2, status: 'PAST_DUE' })
  })

  it('a row of the same studio may change contact (a merged or re-matched member)', async () => {
    const db = createFakeDb({ tables: { contacts: contacts(), glofox_invoices: [invoiceRow({ location_id: L1, contact_id: C1 })] } })
    const out = await applyInvoiceWebhook(db, L1, C1B, invoiceEvent({ user: { email: 'c1b@example.test' } }))
    expect(out.ok).toBe(true)
    expect(invoice(db)).toMatchObject({ location_id: L1, contact_id: C1B, status: 'PAID' })
  })

  it('a row with no studio is taken by the studio whose webhook names it', async () => {
    const db = createFakeDb({ tables: { contacts: contacts(), glofox_invoices: [invoiceRow({ location_id: null, contact_id: null })] } })
    const out = await applyInvoiceWebhook(db, L1, C1, invoiceEvent())
    expect(out.ok).toBe(true)
    expect(invoice(db)).toMatchObject({ location_id: L1, contact_id: C1, status: 'PAID' })
  })

  it('a failed read of the existing row writes nothing (never an unchecked write)', async () => {
    const db = createFakeDb({
      tables: { contacts: contacts(), glofox_invoices: [invoiceRow()] },
      errors: { glofox_invoices: { select: { message: 'boom' } } },
    })
    const out = await applyInvoiceWebhook(db, L1, C1, invoiceEvent())
    expect(out).toMatchObject({ ok: false, reason: 'invoice_write_failed' })
    expect(invoice(db)).toMatchObject({ location_id: L2, contact_id: C2, status: 'PAST_DUE' })
  })
})

describe('upsertGlofoxInvoice (the import calls it directly)', () => {
  it('refuses a row another studio holds', async () => {
    const db = createFakeDb({ tables: { contacts: contacts(), glofox_invoices: [invoiceRow()] } })
    const parsed = parseInvoicePayload(invoiceEvent())
    const out = await upsertGlofoxInvoice(db, L1, C1, parsed, invoiceEvent())
    expect(out).toMatchObject({ ok: false, heldByAnotherStudio: true })
    expect(invoice(db)).toMatchObject({ location_id: L2, contact_id: C2, status: 'PAST_DUE' })
  })
})

describe('applyServiceWebhook: a service id another studio holds', () => {
  it('leaves the other studio\'s row as it was and does not touch any contact', async () => {
    const db = createFakeDb({ tables: { contacts: contacts(), glofox_services: [serviceRow()] } })
    const out = await applyServiceWebhook(db, L1, C1, pausedServiceEvent())
    expect(out.ok).toBe(false)
    expect(out.reason).toBe('service_held_by_another_studio')
    expect(service(db)).toMatchObject({ location_id: L2, contact_id: C2, paused: false, status: 'active' })
    expect(contact(db, C1).glofox_membership_state).toBe('active')
    expect(contact(db, C2).glofox_membership_state).toBe('active')
    expect(db.calls.some((c) => c.table === 'contacts' && c.op === 'update')).toBe(false)
    expect(logError).toHaveBeenCalled()
  })

  it('the studio that holds the row still updates it and pauses its member', async () => {
    const db = createFakeDb({ tables: { contacts: contacts(), glofox_services: [serviceRow()] } })
    const out = await applyServiceWebhook(db, L2, C2, pausedServiceEvent())
    expect(out).toMatchObject({ ok: true, service_id: 'svc-1', paused: true, state_change: { from: 'active', to: 'paused' } })
    expect(service(db)).toMatchObject({ location_id: L2, contact_id: C2, paused: true })
    expect(contact(db, C2).glofox_membership_state).toBe('paused')
  })

  it('an id nobody holds is recorded for the studio the webhook was for', async () => {
    const db = createFakeDb({ tables: { contacts: contacts(), glofox_services: [serviceRow()] } })
    const out = await applyServiceWebhook(db, L1, C1, pausedServiceEvent({ id: 'svc-2' }))
    expect(out.ok).toBe(true)
    expect(service(db, 'svc-2')).toMatchObject({ location_id: L1, contact_id: C1, paused: true })
    expect(service(db)).toMatchObject({ location_id: L2, contact_id: C2, paused: false })
  })
})
