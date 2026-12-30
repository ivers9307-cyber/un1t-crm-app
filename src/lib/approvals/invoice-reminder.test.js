// CONTRINV.1 — waiting contractor invoices ring again weekly until decided.
import { describe, it, expect, vi, beforeEach } from 'vitest'
const push = vi.hoisted(() => vi.fn())
vi.mock('@/lib/push-dedup', () => ({ sendPushToRolesAtLocationOnce: push }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))

import { createFakeDb } from '../../../tests/helpers/fake-db.js'
import { resetLocationZoneCache } from '@/lib/location-time'
import { sendInvoiceReminders } from './invoice-reminder.js'

const NOON = Date.parse('2026-12-09T12:00:00Z') // a Wednesday; Dublin is on UTC
const ago = (days) => new Date(NOON - days * 86_400_000).toISOString()
const inv = (id, days, over = {}) => ({ id, location_id: 'loc-1', status: 'submitted', submitted_at: ago(days), ...over })
const seed = (rows) => createFakeDb({ tables: {
  locations: [{ id: 'loc-1', timezone: 'Europe/Dublin' }, { id: 'loc-2', timezone: 'Europe/Dublin' }],
  contractor_invoices: rows,
} })

beforeEach(() => {
  vi.clearAllMocks()
  resetLocationZoneCache()
  push.mockResolvedValue({ sent: 1, skipped: 0, invalidated: 0, failed: 0, deduped: 0 })
})

describe('sendInvoiceReminders', () => {
  it('sends one push for the whole pile, with counts only', async () => {
    expect(await sendInvoiceReminders(seed([inv('a', 120), inv('b', 91), inv('c', 8)]), { nowMs: NOON })).toEqual({ reminded: 1, failed: 0 })
    expect(push).toHaveBeenCalledTimes(1)
    const [, key, loc, roles, payload] = push.mock.calls[0]
    expect(key).toBe('approval_reminder:contractor_invoices:loc-1:2026-W50')
    expect(loc).toBe('loc-1')
    expect(roles).toEqual(['master', 'owner'])
    expect(payload.body).toBe('3 contractor invoices are waiting for you to approve or decline them. The oldest has waited 120 days.')
  })
  it('uses a new key the week after, so it rings again', async () => {
    const db = seed([inv('a', 120)])
    await sendInvoiceReminders(db, { nowMs: NOON })
    await sendInvoiceReminders(db, { nowMs: NOON + 7 * 86_400_000 })
    expect(push.mock.calls.map((c) => c[1].slice(-3))).toEqual(['W50', 'W51'])
  })
  it('keeps studios apart', async () => {
    await sendInvoiceReminders(seed([inv('a', 9), inv('b', 9, { location_id: 'loc-2' })]), { nowMs: NOON })
    expect(push.mock.calls.map((c) => c[2]).sort()).toEqual(['loc-1', 'loc-2'])
  })
  it('is quiet for decided or recent invoices, and at night', async () => {
    await sendInvoiceReminders(seed([inv('a', 6), inv('b', 30, { status: 'approved' })]), { nowMs: NOON })
    await sendInvoiceReminders(seed([inv('a', 30)]), { nowMs: Date.parse('2026-12-09T23:00:00Z') })
    expect(push).not.toHaveBeenCalled()
  })
  it('throws on a failed read, so the job reports it', async () => {
    const db = seed([])
    db.errors.contractor_invoices = { select: { message: 'boom' } }
    await expect(sendInvoiceReminders(db, { nowMs: NOON })).rejects.toBeTruthy()
  })
})
