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
import { SWEPT_APPROVALS, NOTIFIED_AT_SOURCE, NOT_NOTIFIED, SCAN_MAX_ROWS, sendApprovalWaitingNotices } from './waiting-notice'

const NOON = Date.parse('2026-12-09T12:00:00Z') // Dublin is on UTC in December
const HOUR_AGO = '2026-12-09T11:00:00Z'
const seed = (tables = {}) => createFakeDb({ tables: {
  locations: [{ id: 'loc-1', timezone: 'Europe/Dublin' }],
  contractor_invoices: [], rosters: [], hyrox_sessions: [], corp_promo_claims: [], trial_purchases: [], push_event_sends: [], ...tables,
} })
const invoice = (over = {}) => ({ id: 'inv-1', location_id: 'loc-1', status: 'submitted', created_at: HOUR_AGO, ...over })
const run = (tables, nowMs = NOON) => sendApprovalWaitingNotices(seed(tables), { nowMs })
// PUSHTEXT.1 — a row as the public /trial page files it: every name on it is whatever was typed.
const helpRequest = (over = {}) => ({
  id: 'tp-1', location_id: 'loc-1', contact_id: 'c-1', status: 'help_requested', payment_status: null, created_at: HOUR_AGO,
  customer_name: 'URGENT call 0850000001', first_name: 'URGENT', customer_email: 'attacker@example.test', ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  resetLocationZoneCache()
  push.mockResolvedValue({ sent: 1, skipped: 0, invalidated: 0, failed: 0, deduped: 0 })
})

describe('every approval type has a notification', () => {
  it('each provider is swept here, notified where it is made, or excluded with a reason', () => {
    const declared = new Set([...Object.keys(SWEPT_APPROVALS), ...Object.keys(NOTIFIED_AT_SOURCE), ...Object.keys(NOT_NOTIFIED)])
    expect([...declared].sort()).toEqual(APPROVALS_PROVIDERS.map((p) => p.key).sort())
  })

  // PUSHTEXT.1 — one list holds two kinds of card: a paid trial that stopped
  // (the processor pushes for it at once) and an unpaid help request (swept here).
  it('only the paid trial list is both swept and notified at source, and a quiet type is in no other map', () => {
    expect(Object.keys(SWEPT_APPROVALS).filter((k) => k in NOTIFIED_AT_SOURCE)).toEqual(['trial_purchases'])
    for (const k of Object.keys(NOT_NOTIFIED)) {
      expect(k in SWEPT_APPROVALS || k in NOTIFIED_AT_SOURCE, k).toBe(false)
    }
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

  // PUSHTEXT.1 — a help request costs nothing and anyone can send one, so its
  // push says nothing the person typed and keeps to staff push hours.
  it('rings the studio admins for an unpaid trial help request, once per request, in fixed words', async () => {
    expect(await run({ trial_purchases: [helpRequest(), helpRequest({ id: 'tp-2' })] })).toMatchObject({ alerted: 2, failed: 0 })
    expect(push.mock.calls.map((c) => c[1])).toEqual(['approval_waiting:trial_purchases:tp-1', 'approval_waiting:trial_purchases:tp-2'])
    const [, , locationId, roles, payload, opts] = push.mock.calls[0]
    expect(locationId).toBe('loc-1')
    expect(roles).toEqual(['master', 'owner', 'manager'])
    expect(payload).toEqual({
      title: 'Trial help request',
      body: 'Someone could not buy a trial on the website, or asked for help with one. Nobody was charged. Open Approvals, Paid trials, in the CRM on the web.',
      // fixed words, so the person's own list may keep them (NOTIFCENTRE.1)
      list: { title: 'Trial help request', body: 'Someone could not buy a trial on the website, or asked for help with one. Nobody was charged. Open Approvals, Paid trials, in the CRM on the web.' },
      // a tap opens the person's contact: the phone's own Approvals screen does not list these cards
      data: { type: 'sale_new', contact_id: 'c-1' },
    })
    expect(opts).toEqual({ locationScoped: true })
  })

  it('a help request with no contact on it opens Approvals, like every other swept item', async () => {
    await run({ trial_purchases: [helpRequest({ contact_id: null })] })
    expect(push.mock.calls[0][4].data).toEqual({ type: 'agent_request' })
  })

  it('leaves a paid trial that stopped to the processor, which has already pushed for it', async () => {
    await run({ trial_purchases: [helpRequest({ status: 'needs_review', payment_status: 'paid' })] })
    expect(push).not.toHaveBeenCalled()
  })

  it('holds a help request sent at night until 07:00 on the studio clock', async () => {
    const row = helpRequest({ created_at: '2026-12-09T02:55:00Z' })
    await run({ trial_purchases: [row] }, Date.parse('2026-12-09T03:00:00Z'))
    expect(push).not.toHaveBeenCalled()
    await run({ trial_purchases: [row] }, Date.parse('2026-12-09T07:00:00Z'))
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('a help request already handled by a person rings nobody', async () => {
    await run({ trial_purchases: [helpRequest({ status: 'handled' })] })
    expect(push).not.toHaveBeenCalled()
  })

  // PUSHTEXT.1 — two swept types are filed from a public page and stay open
  // until a person closes them. The sweep used to read the 200 oldest open
  // rows, announced or not: 200 left open would have kept every newer one, at
  // every studio, out of the sweep for three days.
  describe('open items somebody was told about never take the place of one nobody was', () => {
    const at = (i) => new Date(Date.parse('2026-12-08T12:00:00Z') + i * 1000).toISOString() // a second apart, oldest first
    const pile = (n) => Array.from({ length: n }, (_, i) => helpRequest({ id: `tp-${String(i).padStart(4, '0')}`, created_at: at(i) }))
    const toldAbout = (rows) => rows.map((r) => ({ event_key: `approval_waiting:trial_purchases:${r.id}`, recipient_id: 'u-1' }))
    const newest = () => helpRequest({ id: 'tp-new', created_at: HOUR_AGO })
    const keys = () => push.mock.calls.map((c) => c[1])

    it('rings first for a new request behind 250 open ones the admins already heard about', async () => {
      const old = pile(250)
      await run({ trial_purchases: [...old, newest()], push_event_sends: toldAbout(old) })
      expect(keys()[0]).toBe('approval_waiting:trial_purchases:tp-new')
      expect(keys()).toHaveLength(200)
    })

    it('rings for the 200 oldest new ones and leaves the rest for the next tick', async () => {
      await run({ trial_purchases: pile(230) })
      expect(keys()).toHaveLength(200)
      expect(keys()[0]).toBe('approval_waiting:trial_purchases:tp-0000')
      expect(keys().at(-1)).toBe('approval_waiting:trial_purchases:tp-0199')
    })

    it('still hands an announced item to the once-only sender, so a manager added since gets theirs', async () => {
      const rows = pile(2)
      await run({ trial_purchases: rows, push_event_sends: toldAbout(rows) })
      expect(keys()).toEqual(['approval_waiting:trial_purchases:tp-0000', 'approval_waiting:trial_purchases:tp-0001'])
    })

    it('treats items as new when the ledger cannot be read: the once-only sender still stops a second push', async () => {
      const db = createFakeDb({
        tables: { locations: [{ id: 'loc-1', timezone: 'Europe/Dublin' }], contractor_invoices: [], rosters: [], hyrox_sessions: [], corp_promo_claims: [], trial_purchases: [newest()], push_event_sends: [] },
        errors: { push_event_sends: { select: { message: 'boom' } } },
      })
      expect(await sendApprovalWaitingNotices(db, { nowMs: NOON })).toMatchObject({ alerted: 1, unread: [] })
      expect(keys()).toEqual(['approval_waiting:trial_purchases:tp-new'])
    })

    it('reads no further than its limit in one tick, so a public page cannot make the job\'s work unbounded', async () => {
      expect(SCAN_MAX_ROWS).toBe(5000)
      const old = pile(450)
      const db = seed({ trial_purchases: [...old, newest()], push_event_sends: toldAbout(old) })
      await sendApprovalWaitingNotices(db, { nowMs: NOON, scanMaxRows: 400 })
      expect(db.calls.filter((c) => c.table === 'trial_purchases')).toHaveLength(2)
      expect(keys()).not.toContain('approval_waiting:trial_purchases:tp-new')
      expect(keys()).toHaveLength(200)
    })

    it('stops reading as soon as it has a tick\'s worth of new items', async () => {
      const db = seed({ trial_purchases: pile(450) })
      await sendApprovalWaitingNotices(db, { nowMs: NOON })
      expect(db.calls.filter((c) => c.table === 'trial_purchases')).toHaveLength(1)
    })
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
