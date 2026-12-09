// MIA-BOARD.2 — the approvals clock. The queue had no aging and no expiry:
// a member's cancellation sat pending 13 days, and on 23 Aug two funnel
// bookings were approved at 8:26pm for classes that ran that MORNING — the
// executor booked them into Glofox anyway and sent confirmations (the 23 Aug
// incident). Two behaviours, one sweep:
//   escalate — any pending row older than 24h re-alerts managers, once
//   expire   — a pending class_booking whose class has started flips to
//              'expired' and alerts STAFF ONLY
// Cancellations and pauses NEVER expire — stale intent is still intent.
//
// MIA-EXPIRY-QUIET.1 (Richard, 2026-08-31) — a missed approval must never
// message the member. An automated apology for a class we let slip lands as
// a second failure; the team is told instead and follows up as a human.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/push', () => ({ sendPushToRolesAtLocation: vi.fn(async () => ({ sent: 1 })) }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))
// MIA-EXPIRY-QUIET.1 — the sweep no longer imports notify at all. The mock
// stays so 'never messages the member' has a spy that would catch a
// re-introduced customer send.
vi.mock('./notify', () => ({
  sendAgentThreadMessage: vi.fn(async () => ({ sent: true })),
}))
// APPROVALSOON.1 — the still-waiting alert has its own tests
// (approvals-soon.test.js). Here it is a spy: the sweep runs it, reports its
// counts and survives it.
vi.mock('./approvals-soon', () => ({
  sendSoonAlerts: vi.fn(async () => ({ alerted: 0, failed: 0, zones_unread: 0 })),
}))

import { classifyApprovalAging, runApprovalsSlaSweep, APPROVAL_ESCALATE_AFTER_HOURS, SLA_ALERT_RETRY_HOURS } from './approvals-sla'
import { sendPushToRolesAtLocation } from '@/lib/push'
import { logWarn, logError } from '@/lib/log'
import { sendAgentThreadMessage } from './notify'
import { sendSoonAlerts } from './approvals-soon'

const H = 3_600_000
const NOW = Date.parse('2026-08-25T12:00:00Z')

describe('classifyApprovalAging', () => {
  const pendingBooking = {
    kind: 'class_booking',
    status: 'pending',
    createdAtMs: NOW - 2 * H,
    slaEscalatedAt: null,
    startsAtMs: NOW + 6 * H,
    nowMs: NOW,
  }

  it('expires a pending booking whose class has started', () => {
    expect(classifyApprovalAging({ ...pendingBooking, startsAtMs: NOW - 1 * H })).toBe('expire')
  })

  it('a booking with no machine-readable start time can only escalate', () => {
    expect(classifyApprovalAging({ ...pendingBooking, startsAtMs: null, createdAtMs: NOW - 30 * H })).toBe('escalate')
    expect(classifyApprovalAging({ ...pendingBooking, startsAtMs: null })).toBe(null)
  })

  it('escalates any pending row older than the window, once', () => {
    expect(classifyApprovalAging({ ...pendingBooking, createdAtMs: NOW - 25 * H })).toBe('escalate')
    expect(classifyApprovalAging({ ...pendingBooking, createdAtMs: NOW - 25 * H, slaEscalatedAt: '2026-08-24T13:00:00Z' })).toBe(null)
  })

  it('a cancellation never expires, even long past, but does escalate', () => {
    const cancel = { kind: 'cancellation', status: 'pending', createdAtMs: NOW - 300 * H, slaEscalatedAt: null, startsAtMs: null, nowMs: NOW }
    expect(classifyApprovalAging(cancel)).toBe('escalate')
  })

  it('expire wins over escalate when both apply', () => {
    expect(classifyApprovalAging({ ...pendingBooking, createdAtMs: NOW - 30 * H, startsAtMs: NOW - 1 * H })).toBe('expire')
  })

  it('non-pending rows are never touched', () => {
    expect(classifyApprovalAging({ ...pendingBooking, status: 'failed', startsAtMs: NOW - 1 * H })).toBe(null)
  })
})

describe('runApprovalsSlaSweep', () => {
  // C21 PUSHDONE.1 — the fake tells the owed-notice read (status=expired)
  // from the pending read, and can fail a write. `updates` records every
  // UPDATE with its filters, in order.
  // PUSHDONE.1a — `expired` is every status='expired' row in the table, and
  // the read returns only the rows its filters match (a `details->>key` eq
  // reads the JSON key as Postgres does: absent/null never equals a value).
  // A fake that ignored the filter would pass with the filter deleted.
  function sweepDb({ rows, claimMatches = true, expired = [], updateError = null, owedError = null, rowsError = null }) {
    const updates = []
    const matches = (row, eqs) => Object.entries(eqs).every(([col, val]) => {
      if (col === 'status') return true
      if (col.startsWith('details->>')) return row.details?.[col.slice('details->>'.length)] === val
      return row[col] === val
    })
    const before = (row, lts) => Object.entries(lts).every(([col, val]) => Date.parse(row[col]) < Date.parse(val))
    const db = {
      from(table) {
        const state = { eqs: {}, is: {}, lts: {} }
        const b = {
          select: () => b,
          update(patch) { state.patch = patch; updates.push({ table, patch, eqs: state.eqs, is: state.is }); return b },
          eq: (col, val) => { state.eqs[col] = val; if (col === 'status' && state.patch) state.claimed = claimMatches; return b },
          is: (col, val) => { state.is[col] = val; return b },
          not: () => b, in: () => b, lt: (col, val) => { state.lts[col] = val; return b },
          order: () => b, limit: () => b,
          maybeSingle: async () => ({ data: state.patch && state.claimed ? { id: 'r1' } : null, error: null }),
          then: (res, rej) => {
            let out
            if (state.patch) out = { data: null, error: updateError }
            else if (state.eqs.status === 'expired') out = owedError ? { data: null, error: owedError } : { data: expired.filter(r => matches(r, state.eqs) && before(r, state.lts)), error: null }
            else out = rowsError ? { data: null, error: rowsError } : { data: rows, error: null }
            return Promise.resolve(out).then(res, rej)
          },
        }
        return b
      },
    }
    return { db, updates }
  }

  const expiredRow = {
    id: 'r1',
    location_id: 'L1',
    kind: 'class_booking',
    status: 'pending',
    channel: 'whatsapp',
    conversation_id: 'conv1',
    created_at: new Date(NOW - 20 * H).toISOString(),
    sla_escalated_at: null,
    details: { class_name: 'FURY - HYBRID', class_time: 'Sun, 23 Aug, 09:00', starts_at: new Date(NOW - 4 * H).toISOString(), source: 'start_funnel' },
  }

  beforeEach(() => vi.clearAllMocks())

  // C31 PUSHNITS.1 — structured, never free text.
  it('a failed candidate read is logged with logError, not console free text', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { db, updates } = sweepDb({ rows: [expiredRow], rowsError: { code: 'XX000', message: 'down' } })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(out).toMatchObject({ expired: 0, escalated: 0, candidates_unread: 1 })
    expect(updates.filter(u => u.patch?.status === 'expired')).toEqual([])
    expect(logError).toHaveBeenCalledWith('approvals-sla', 'candidate read failed; retried next tick', expect.objectContaining({ err: 'down' }))
    expect(errSpy).not.toHaveBeenCalled()
    errSpy.mockRestore()
  })

  it('expires a past-start booking: atomic claim and a staff push', async () => {
    const { db, updates } = sweepDb({ rows: [expiredRow] })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(out.expired).toBe(1)
    const claim = updates.find(u => u.patch?.status === 'expired')
    expect(claim).toBeTruthy()
    expect(claim.patch.details.result).toMatchObject({ ok: false, reason: 'CLASS_ALREADY_STARTED' })
    expect(sendPushToRolesAtLocation).toHaveBeenCalledTimes(1)
  })

  // MIA-EXPIRY-QUIET.1 — the member hears nothing, even with a live thread.
  it('never messages the member, even when the thread is open', async () => {
    const { db } = sweepDb({ rows: [expiredRow] })
    await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(sendAgentThreadMessage).not.toHaveBeenCalled()
  })

  it('tells staff the member has not been contacted', async () => {
    const { db } = sweepDb({ rows: [expiredRow] })
    await runApprovalsSlaSweep(db, { nowMs: NOW })
    const [, , payload] = sendPushToRolesAtLocation.mock.calls[0]
    expect(payload.body).toMatch(/not been messaged/i)
    expect(payload.body).not.toMatch(/has been told/i)
  })

  it('a lost claim race sends nothing', async () => {
    const { db } = sweepDb({ rows: [expiredRow], claimMatches: false })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(out.expired).toBe(0)
    expect(sendAgentThreadMessage).not.toHaveBeenCalled()
    expect(sendPushToRolesAtLocation).not.toHaveBeenCalled()
  })

  it('a funnel row with no conversation still expires and still alerts staff', async () => {
    const { db } = sweepDb({ rows: [{ ...expiredRow, conversation_id: null }] })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(out.expired).toBe(1)
    expect(sendAgentThreadMessage).not.toHaveBeenCalled()
    expect(sendPushToRolesAtLocation).toHaveBeenCalledTimes(1)
  })

  it('escalates an old pending cancellation with a push and a stamp, never expiring it', async () => {
    const cancelRow = {
      ...expiredRow,
      kind: 'cancellation',
      details: { reason: 'moving away' },
      created_at: new Date(NOW - (APPROVAL_ESCALATE_AFTER_HOURS + 2) * H).toISOString(),
    }
    const { db, updates } = sweepDb({ rows: [cancelRow] })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(out.escalated).toBe(1)
    expect(out.expired).toBe(0)
    expect(updates.some(u => u.patch?.sla_escalated_at)).toBe(true)
    expect(updates.some(u => u.patch?.status === 'expired')).toBe(false)
    expect(sendPushToRolesAtLocation).toHaveBeenCalledTimes(1)
  })

  // ── C21 PUSHDONE.1 — "done" is recorded after the push, never before ──
  const escalateRow = {
    ...expiredRow,
    kind: 'cancellation',
    details: { reason: 'moving away' },
    created_at: new Date(NOW - (APPROVAL_ESCALATE_AFTER_HOURS + 2) * H).toISOString(),
  }
  const stampOf = (updates) => updates.find(u => u.patch?.sla_escalated_at)

  it('escalate: the push goes out BEFORE the stamp, and the stamp is a CAS on the null value', async () => {
    const { db, updates } = sweepDb({ rows: [escalateRow] })
    let stampedBeforeSend = null
    sendPushToRolesAtLocation.mockImplementationOnce(async () => { stampedBeforeSend = !!stampOf(updates); return { sent: 1 } })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(stampedBeforeSend).toBe(false)
    expect(stampOf(updates).is).toEqual({ sla_escalated_at: null })
    expect(out.escalated).toBe(1)
  })

  it('escalate: a push that reached nobody because it FAILED is not stamped, so the next tick retries', async () => {
    const { db, updates } = sweepDb({ rows: [escalateRow] })
    sendPushToRolesAtLocation.mockResolvedValueOnce({ sent: 0, skipped: 0, invalidated: 0, failed: 2 })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(stampOf(updates)).toBeUndefined()
    expect(out).toMatchObject({ escalated: 0, notice_failed: 1 })
    expect(logWarn).toHaveBeenCalledWith('approvals-sla', 'escalation reached nobody; not stamped, retried next tick',
      expect.objectContaining({ id: 'r1' }))
  })

  it('escalate: a throw is a failure too (not stamped)', async () => {
    const { db, updates } = sweepDb({ rows: [escalateRow] })
    sendPushToRolesAtLocation.mockRejectedValueOnce(new Error('expo down'))
    await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(stampOf(updates)).toBeUndefined()
  })

  it('escalate: nobody to tell (sent 0, failed 0) is settled and stamped, never retried', async () => {
    const { db, updates } = sweepDb({ rows: [escalateRow] })
    sendPushToRolesAtLocation.mockResolvedValueOnce({ sent: 0, skipped: 3, invalidated: 0, failed: 0 })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(stampOf(updates)).toBeTruthy()
    expect(out.escalated).toBe(1)
  })

  it('escalate: past the retry window a failing row is stamped anyway, at error level', async () => {
    const old = { ...escalateRow, created_at: new Date(NOW - (APPROVAL_ESCALATE_AFTER_HOURS + SLA_ALERT_RETRY_HOURS + 1) * H).toISOString() }
    const { db, updates } = sweepDb({ rows: [old] })
    sendPushToRolesAtLocation.mockResolvedValueOnce({ sent: 0, failed: 1, read_failed: 1 })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(stampOf(updates)).toBeTruthy()
    expect(out).toMatchObject({ escalated: 0, gave_up: 1 })
    expect(logError).toHaveBeenCalledWith('approvals-sla', 'escalation never reached a manager; gave up', expect.objectContaining({ id: 'r1' }))
  })

  it('escalate: a failed stamp is said at error level (managers may hear it twice; never lost)', async () => {
    const { db } = sweepDb({ rows: [escalateRow], updateError: { message: 'down' } })
    await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(logError).toHaveBeenCalledWith('approvals-sla', 'escalation stamp failed; managers may be alerted again next tick',
      expect.objectContaining({ id: 'r1', err: 'down' }))
  })

  it('expire: the claim itself carries the lease (expire_notice owed), settled to sent after a delivered push', async () => {
    const { db, updates } = sweepDb({ rows: [expiredRow] })
    await runApprovalsSlaSweep(db, { nowMs: NOW })
    const claim = updates.find(u => u.patch?.status === 'expired')
    expect(claim.patch.details.expire_notice).toBe('owed')
    const settle = updates.find(u => u.patch?.details?.expire_notice === 'sent')
    expect(settle).toBeTruthy()
    expect(settle.eqs).toMatchObject({ id: 'r1', status: 'expired' })
  })

  it('expire: a push that reached nobody leaves the notice owed (the row still expires)', async () => {
    const { db, updates } = sweepDb({ rows: [expiredRow] })
    sendPushToRolesAtLocation.mockResolvedValueOnce({ sent: 0, failed: 3 })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(out).toMatchObject({ expired: 1, notice_failed: 1 })
    expect(updates.some(u => ['sent', 'settled'].includes(u.patch?.details?.expire_notice))).toBe(false)
  })

  it('expire: nobody to tell settles the notice (not retried)', async () => {
    const { db, updates } = sweepDb({ rows: [expiredRow] })
    sendPushToRolesAtLocation.mockResolvedValueOnce({ sent: 0, skipped: 2, failed: 0 })
    await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(updates.some(u => u.patch?.details?.expire_notice === 'settled')).toBe(true)
  })

  const owedRow = {
    id: 'r9', location_id: 'L1', kind: 'class_booking',
    updated_at: new Date(NOW - 2 * H).toISOString(),
    details: { class_name: 'FURY', class_time: 'Sun 09:00', expired_at: new Date(NOW - 2 * H).toISOString(), expire_notice: 'owed' },
  }

  it('owed pass: a notice still owed from an earlier tick is re-sent and settled', async () => {
    const { db, updates } = sweepDb({ rows: [], expired: [owedRow] })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(sendPushToRolesAtLocation).toHaveBeenCalledTimes(1)
    expect(sendPushToRolesAtLocation.mock.calls[0][2].data).toEqual({ type: 'agent_request_expired', request_id: 'r9' })
    const settle = updates.find(u => u.patch?.details?.expire_notice === 'sent')
    expect(settle.eqs).toMatchObject({ id: 'r9', status: 'expired' })
    expect(settle.patch.details.class_name).toBe('FURY')
    expect(out.notices_retried).toBe(1)
  })

  // PUSHDONE.1a — a failed retry writes NOTHING, updated_at included: the
  // lease below reads updated_at, so touching it would push the retry out.
  it('owed pass: still failing → stays owed, and the row is not touched (updated_at unmoved)', async () => {
    const { db, updates } = sweepDb({ rows: [], expired: [owedRow] })
    sendPushToRolesAtLocation.mockResolvedValueOnce({ sent: 0, failed: 1 })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(updates).toEqual([])
    expect(out.notice_failed).toBe(1)
  })

  // PUSHDONE.1a — in-flight lease. The expire claim stamps updated_at and
  // then sends; a second, overlapping tick must not re-send that notice
  // while the first is mid-send. Rows touched in the last 5 minutes wait.
  it('owed pass: a row updated 1 minute ago is in flight and skipped', async () => {
    const fresh = { ...owedRow, updated_at: new Date(NOW - 60_000).toISOString() }
    const { db, updates } = sweepDb({ rows: [], expired: [fresh] })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(sendPushToRolesAtLocation).not.toHaveBeenCalled()
    expect(updates).toEqual([])
    expect(out.notices_retried).toBe(0)
  })

  it('owed pass: a row updated 10 minutes ago is past the lease and retried', async () => {
    const stale = { ...owedRow, updated_at: new Date(NOW - 10 * 60_000).toISOString() }
    const { db } = sweepDb({ rows: [], expired: [stale] })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(sendPushToRolesAtLocation).toHaveBeenCalledTimes(1)
    expect(out.notices_retried).toBe(1)
  })

  it('owed pass: past the retry window it gives up at error level, without sending', async () => {
    const stale = { ...owedRow, details: { ...owedRow.details, expired_at: new Date(NOW - (SLA_ALERT_RETRY_HOURS + 1) * H).toISOString() } }
    const { db, updates } = sweepDb({ rows: [], expired: [stale] })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(sendPushToRolesAtLocation).not.toHaveBeenCalled()
    expect(updates[0].patch.details.expire_notice).toBe('gave_up')
    expect(out.gave_up).toBe(1)
    expect(logError).toHaveBeenCalledWith('approvals-sla', 'expiry notice never reached a manager; gave up', expect.objectContaining({ id: 'r9' }))
  })

  // PUSHDONE.1a — only 'owed' is re-sent. A notice already settled, and every
  // row expired before C21 (no expire_notice at all), must never be re-sent:
  // without the filter, each tick would push every expired row in the table.
  it('owed pass: already-settled and legacy expired rows are never re-sent', async () => {
    const recent = new Date(NOW - 2 * H).toISOString()
    const done = (id, notice) => ({ ...owedRow, id, details: { ...owedRow.details, expired_at: recent, expire_notice: notice } })
    const legacy = { ...owedRow, id: 'r-legacy', details: { class_name: 'FURY', class_time: 'Sun 09:00', expired_at: recent } }
    const { db, updates } = sweepDb({
      rows: [],
      expired: [done('r-sent', 'sent'), done('r-settled', 'settled'), done('r-gave-up', 'gave_up'), legacy,
        { ...owedRow, id: 'r-null-details', details: null }],
    })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(sendPushToRolesAtLocation).not.toHaveBeenCalled()
    expect(updates).toEqual([])
    expect(out).toMatchObject({ notices_retried: 0, notice_failed: 0, gave_up: 0 })
  })

  it('owed pass: an unreadable owed list is logged and the pending sweep still runs', async () => {
    const { db } = sweepDb({ rows: [escalateRow], owedError: { message: 'down' } })
    const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
    expect(logError).toHaveBeenCalledWith('approvals-sla', 'owed expiry notices read failed; retried next tick', { err: 'down' })
    expect(out.escalated).toBe(1)
  })

  // APPROVALSOON.1 — the alert that goes while there is still time.
  describe('the still-waiting alert', () => {
    const waitingRow = {
      ...expiredRow,
      id: 'r-soon',
      created_at: new Date(NOW - 20 * H).toISOString(),
      details: { class_name: 'STRENGTH', starts_at: new Date(NOW + 2 * H).toISOString() },
    }

    it('is handed the pending rows and the sweep\'s own clock, and its counts are reported', async () => {
      sendSoonAlerts.mockResolvedValueOnce({ alerted: 2, failed: 1, zones_unread: 0 })
      const { db, updates } = sweepDb({ rows: [waitingRow] })
      const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
      expect(sendSoonAlerts).toHaveBeenCalledTimes(1)
      expect(sendSoonAlerts).toHaveBeenCalledWith(db, [waitingRow], { nowMs: NOW })
      expect(out).toMatchObject({ soon_alerted: 2, soon_failed: 1, soon_zones_unread: 0 })
      // It stamps nothing on the request: the push ledger is the record.
      expect(updates).toEqual([])
    })

    it('reports zones that could not be read', async () => {
      sendSoonAlerts.mockResolvedValueOnce({ alerted: 0, failed: 0, zones_unread: 1 })
      const { db } = sweepDb({ rows: [waitingRow] })
      expect((await runApprovalsSlaSweep(db, { nowMs: NOW })).soon_zones_unread).toBe(1)
    })

    it('a pass that throws is counted and logged, and expiry still runs', async () => {
      sendSoonAlerts.mockRejectedValueOnce(new Error('boom'))
      const { db, updates } = sweepDb({ rows: [expiredRow] })
      const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
      expect(out).toMatchObject({ expired: 1, soon_alerted: 0, soon_failed: 1 })
      expect(logError).toHaveBeenCalledWith('approvals-sla', 'still-waiting alert pass threw; retried next tick', { err: 'boom' })
      expect(updates.some((u) => u.patch.status === 'expired')).toBe(true)
    })

    it('does not run when the pending rows could not be read', async () => {
      const { db } = sweepDb({ rows: [], rowsError: { message: 'down' } })
      const out = await runApprovalsSlaSweep(db, { nowMs: NOW })
      expect(sendSoonAlerts).not.toHaveBeenCalled()
      expect(out).toMatchObject({ candidates_unread: 1, soon_alerted: 0, soon_failed: 0 })
    })

    it('a quiet tick reports zeros', async () => {
      const { db } = sweepDb({ rows: [] })
      expect(await runApprovalsSlaSweep(db, { nowMs: NOW })).toEqual({
        expired: 0, escalated: 0, skipped: 0, notice_failed: 0, notices_retried: 0, gave_up: 0, candidates_unread: 0,
        soon_alerted: 0, soon_failed: 0, soon_zones_unread: 0,
      })
    })

    it('never messages the member', async () => {
      const { db } = sweepDb({ rows: [waitingRow] })
      await runApprovalsSlaSweep(db, { nowMs: NOW })
      expect(sendAgentThreadMessage).not.toHaveBeenCalled()
    })
  })
})
