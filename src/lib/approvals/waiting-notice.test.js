// APPROVALPUSH.1 — everything that waits on /approvals tells somebody.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'

const push = vi.hoisted(() => vi.fn())
vi.mock('@/lib/push-dedup', () => ({ sendPushToRolesAtLocationOnce: push }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))

import { createFakeDb } from '../../../tests/helpers/fake-db.js'
import { resetLocationZoneCache } from '@/lib/location-time'
import { logError } from '@/lib/log'
import { APPROVALS_PROVIDERS } from './registry'
import { SWEPT_APPROVALS, NOTIFIED_AT_SOURCE, NOT_NOTIFIED, sendApprovalWaitingNotices } from './waiting-notice'

const NOON = Date.parse('2026-12-09T12:00:00Z') // Dublin is on UTC in December
const HOUR_AGO = '2026-12-09T11:00:00Z'
const seed = (tables = {}) => createFakeDb({ tables: {
  locations: [{ id: 'loc-1', timezone: 'Europe/Dublin' }],
  contractor_invoices: [], rosters: [], hyrox_sessions: [], corp_promo_claims: [], ...tables,
} })
const invoice = (over = {}) => ({ id: 'inv-1', location_id: 'loc-1', status: 'submitted', created_at: HOUR_AGO, ...over })
const run = (tables, nowMs = NOON) => sendApprovalWaitingNotices(seed(tables), { nowMs })

beforeEach(() => {
  vi.clearAllMocks()
  resetLocationZoneCache()
  push.mockResolvedValue({ sent: 1, skipped: 0, invalidated: 0, failed: 0, deduped: 0 })
})

describe('every approval type has a notification', () => {
  it('each provider is swept here, notified where it is made, or excluded with a reason', () => {
    const declared = [...Object.keys(SWEPT_APPROVALS), ...Object.keys(NOTIFIED_AT_SOURCE), ...Object.keys(NOT_NOTIFIED)]
    expect([...declared].sort()).toEqual(APPROVALS_PROVIDERS.map((p) => p.key).sort())
  })

  it('each file named as the source of a notification still sends one', () => {
    for (const [key, file] of Object.entries(NOTIFIED_AT_SOURCE)) {
      expect(readFileSync(file, 'utf8'), key).toMatch(/\b(sendPush|notifyUsers|notifyNewSale)\w*\(/)
    }
  })
})

describe('sendApprovalWaitingNotices', () => {
  it('tells the owner about a submitted contractor invoice, once per invoice, and opens Approvals', async () => {
    expect(await run({ contractor_invoices: [invoice()] })).toMatchObject({ alerted: 1, failed: 0 })
    const [, key, locationId, roles, payload, opts] = push.mock.calls[0]
    expect(key).toBe('approval_waiting:contractor_invoices:inv-1')
    expect(locationId).toBe('loc-1')
    expect(roles).toEqual(['master', 'owner'])
    expect(payload.title).toBe('Approval needed: contractor invoice')
    expect(payload.data).toEqual({ type: 'agent_request' })
    expect(payload.category).toBeUndefined()
    expect(opts).toEqual({ locationScoped: true })
  })

  it('leaves an invoice that is already decided alone', async () => {
    await run({ contractor_invoices: [invoice({ status: 'approved' })] })
    expect(push).not.toHaveBeenCalled()
  })

  it('tells owners about an over-budget roster', async () => {
    await run({ rosters: [{ id: 'r-1', location_id: 'loc-1', status: 'draft', created_at: HOUR_AGO }] })
    expect(push.mock.calls[0][1]).toBe('approval_waiting:rosters:r-1')
    expect(push.mock.calls[0][3]).toEqual(['master', 'owner'])
  })

  it('rings once for a week of Hyrox drafts, not once per session', async () => {
    const s = (id, week_no) => ({ id, block_id: 'b-1', week_no, location_id: 'loc-1', status: 'draft', created_at: HOUR_AGO })
    await run({ hyrox_sessions: [s('h-1', 3), s('h-2', 3), s('h-3', 4)] })
    expect(push.mock.calls.map((c) => c[1])).toEqual([
      'approval_waiting:hyrox_sessions:b-1:3', 'approval_waiting:hyrox_sessions:b-1:4',
    ])
    expect(push.mock.calls[0][3]).toContain('head_coach')
  })

  it('tells admins about a promo claim that needs a hand, without naming the customer', async () => {
    await run({ corp_promo_claims: [{ id: 'cl-1', location_id: 'loc-1', status: 'help_requested', first_name: 'Ava', created_at: HOUR_AGO }] })
    const payload = push.mock.calls[0][4]
    expect(push.mock.calls[0][3]).toEqual(['master', 'owner', 'manager'])
    expect(`${payload.title} ${payload.body}`).not.toContain('Ava')
  })

  it('waits for the morning: nothing at 23:00 on the studio clock, sent at 07:00', async () => {
    const row = invoice({ created_at: '2026-12-09T22:30:00Z' })
    await run({ contractor_invoices: [row] }, Date.parse('2026-12-09T23:00:00Z'))
    expect(push).not.toHaveBeenCalled()
    await run({ contractor_invoices: [row] }, Date.parse('2026-12-10T07:00:00Z'))
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('does not ring for items older than three days, so switching this on is quiet', async () => {
    await run({ contractor_invoices: [invoice({ created_at: '2026-12-05T11:00:00Z' })] })
    expect(push).not.toHaveBeenCalled()
  })

  it('counts a push that reached nobody because it broke', async () => {
    push.mockResolvedValue({ sent: 0, skipped: 0, invalidated: 0, failed: 2, deduped: 0 })
    expect(await run({ contractor_invoices: [invoice()] })).toMatchObject({ alerted: 0, failed: 1 })
  })

  it('one unreadable table does not silence the others, and is reported', async () => {
    const db = seed({ rosters: [{ id: 'r-1', location_id: 'loc-1', status: 'draft', created_at: HOUR_AGO }] })
    const from = db.from.bind(db)
    db.from = (t) => { if (t === 'contractor_invoices') throw new Error('down'); return from(t) }
    expect(await sendApprovalWaitingNotices(db, { nowMs: NOON })).toMatchObject({ alerted: 1, unread: ['contractor_invoices'] })
    expect(logError).toHaveBeenCalled()
  })
})
