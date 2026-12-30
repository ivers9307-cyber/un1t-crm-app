// CONTRINV.1 — "already paid": approved, told, and nothing sent to accounts.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'
import { person, LOC_A, LOC_B } from '../../../../../../tests/helpers/role-sweep-callers.js'

vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', async (importOriginal) => ({ ...(await importOriginal()), createServerClient: vi.fn() }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/contractor-invoices', async (importOriginal) => ({ ...(await importOriginal()), computeScheduledForPeriod: vi.fn() }))
vi.mock('@/lib/contractor-invoice-outcome', () => ({ tellContractor: vi.fn(async () => ({ emailed: true })) }))
vi.mock('@/lib/audit', () => ({ logAuditEvent: vi.fn(async () => ({})) }))

const { getCurrentUser } = await import('@/lib/auth')
const { createServerClient } = await import('@/lib/supabase')
const { computeScheduledForPeriod } = await import('@/lib/contractor-invoices')
const { tellContractor } = await import('@/lib/contractor-invoice-outcome')
const { POST } = await import('./route.js')

const INV = 'b1000000-0000-4000-8000-0000000000b4'
const approver = (loc, on = true) => person({ [loc]: { role: 'owner', permissions: { approvals_contractor_invoices: on } } }, loc)
const go = () => POST(new Request(`http://localhost/api/invoices/${INV}/already-paid`, { method: 'POST' }), { params: Promise.resolve({ id: INV }) })
let db
const invoice = () => db.tables.contractor_invoices[0]

beforeEach(() => {
  vi.clearAllMocks()
  computeScheduledForPeriod.mockResolvedValue({ scheduled_hours: 40, estimated_cost: 800, hourly_rate: 20 })
  db = createFakeDb({ tables: {
    contractor_invoices: [{ id: INV, contractor_id: 'c1', location_id: LOC_A, status: 'submitted', period_start: '2026-10-01', period_end: '2026-10-31', invoice_amount: 800 }],
    invoices_queue: [],
  } })
  createServerClient.mockReturnValue(db)
  getCurrentUser.mockResolvedValue(approver(LOC_A))
})

describe('POST /api/invoices/[id]/already-paid', () => {
  it('marks it, saves the figures, tells the contractor and queues nothing', async () => {
    expect((await go()).status).toBe(200)
    expect(invoice()).toMatchObject({ status: 'approved', reviewed_by: 'user-1', scheduled_hours_at_review: 40 })
    expect(invoice().already_paid_at).toBeTruthy()
    expect(tellContractor).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: INV }), 'approved')
    expect(db.tables.invoices_queue).toEqual([])
  })
  it('401 signed out', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await go()).status).toBe(401)
  })
  it.each([['at another studio', () => approver(LOC_B)], ['without the permission', () => approver(LOC_A, false)]])('404 for an owner %s', async (_n, who) => {
    getCurrentUser.mockResolvedValue(who())
    expect((await go()).status).toBe(404)
    expect(invoice().status).toBe('submitted')
  })
  it('409 once decided', async () => {
    invoice().status = 'awaiting_accountant_review'
    expect((await go()).status).toBe(409)
    expect(tellContractor).not.toHaveBeenCalled()
  })
  it('503 and nothing written when the roster cannot be read', async () => {
    computeScheduledForPeriod.mockRejectedValueOnce(new Error('down'))
    expect((await go()).status).toBe(503)
    expect(invoice().status).toBe('submitted')
  })
})
