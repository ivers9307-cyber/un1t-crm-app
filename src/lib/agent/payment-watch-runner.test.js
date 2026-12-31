// MIACARD.1 — the cron arm that settles payment watches: one confirmation once
// Glofox says PAID, the team when it does not, silence when staff have the thread.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./auto-reply', () => ({ sendAndLog: vi.fn(), handoff: vi.fn(), whatsappAdapter: { name: 'whatsapp' } }))
vi.mock('./settings-resolve', () => ({ resolveAgentSettings: vi.fn() }))
vi.mock('@/lib/location-branding', () => ({ getLocationBranding: vi.fn(async () => ({ companyName: 'Test Gym' })) }))
vi.mock('@/lib/location-time', async (real) => ({ ...(await real()), getLocationZones: vi.fn(async (_db, ids) => new Map(ids.map((id) => [id, 'Europe/Dublin']))) }))
vi.mock('@/lib/push', () => ({ sendPushToRolesAtLocation: vi.fn(async () => ({ sent: 1 })) }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logInfo: vi.fn(), logError: vi.fn() }))
vi.mock('./payment-watch', async (real) => ({ ...(await real()), readOverdue: vi.fn() }))

import { sendAndLog, handoff } from './auto-reply'
import { resolveAgentSettings } from './settings-resolve'
import { sendPushToRolesAtLocation } from '@/lib/push'
import { readOverdue } from './payment-watch'
import { memoryDb } from './payment-watch.test-helpers'
import { runPaymentWatches } from './payment-watch-runner'
import { DEFAULT_PAYMENT_CONFIRMED_TEXT, DEFAULT_PAYMENT_WATCH_HANDOFF_TEXT } from './default-copy'

const NOW = Date.UTC(2026, 11, 31, 10, 0)
const HOUR = 3600_000
const at = (ms) => new Date(ms).toISOString()
let tables

const conv = () => tables.whatsapp_conversations[0]
const watch = () => tables.mia_payment_watches[0]
const paid = () => {
  tables.glofox_invoices[0].status = 'PAID'
  vi.mocked(readOverdue).mockResolvedValue({ ok: true, ids: [] })
}
const run = (nowMs = NOW, opts) => runPaymentWatches(memoryDb(tables, opts), { nowMs })

beforeEach(() => {
  vi.clearAllMocks()
  tables = {
    mia_payment_watches: [{
      id: 'w1', conversation_id: 'conv1', contact_id: 'c1', location_id: 'glofoxStudio', glofox_member_id: 'm1',
      invoice_ids: ['inv1'], status: 'watching', created_at: at(NOW - HOUR), deadline_at: at(NOW + 7 * HOUR), claimed_at: null,
    }],
    glofox_invoices: [{ id: 'inv1', status: 'PAST_DUE' }],
    whatsapp_conversations: [{
      id: 'conv1', contact_id: 'c2', location_id: 'threadStudio', agent_active: true, agent_handed_off_at: null, agent_paused_at: null,
      staff_owned_since: null, is_blocked: false, window_expires_at: at(NOW + 10 * HOUR),
      contacts: { wa_phone: '+15550100', phone: null, wa_status: 'active' },
    }],
  }
  vi.mocked(sendAndLog).mockResolvedValue(true)
  vi.mocked(readOverdue).mockResolvedValue({ ok: true, ids: ['inv1'] })
  vi.mocked(resolveAgentSettings).mockResolvedValue({ ok: true, settings: { enabled: true } })
})

describe('runPaymentWatches', () => {
  it('not paid yet, time left: nothing is sent and the watch stays', async () => {
    expect(await run()).toMatchObject({ waiting: 1, paid: 0, handed_off: 0, errors: 0 })
    expect(sendAndLog).not.toHaveBeenCalled()
    expect(watch().status).toBe('watching')
  })

  it('paid: confirms once, from the thread\'s own studio', async () => {
    paid()
    expect(await run()).toMatchObject({ paid: 1 })
    expect(sendAndLog).toHaveBeenCalledTimes(1)
    expect(vi.mocked(sendAndLog).mock.calls[0][2]).toMatchObject({
      conversationId: 'conv1', locationId: 'threadStudio', recipient: '+15550100', text: DEFAULT_PAYMENT_CONFIRMED_TEXT,
    })
    expect(watch()).toMatchObject({ status: 'paid', settled_at: at(NOW) })
    await run()
    expect(sendAndLog).toHaveBeenCalledTimes(1)
  })

  it('uses the operator\'s own confirmation wording', async () => {
    paid()
    vi.mocked(resolveAgentSettings).mockResolvedValue({ ok: true, settings: { enabled: true, payment_confirmed_text: ' All paid. ' } })
    await run()
    expect(vi.mocked(sendAndLog).mock.calls[0][2].text).toBe('All paid.')
  })

  it('two ticks at once send one confirmation', async () => {
    paid()
    const db = memoryDb(tables)
    await Promise.all([runPaymentWatches(db, { nowMs: NOW }), runPaymentWatches(db, { nowMs: NOW })])
    expect(sendAndLog).toHaveBeenCalledTimes(1)
  })

  it('still unpaid at the deadline: hands the thread to the team with a reason', async () => {
    watch().deadline_at = at(NOW)
    expect(await run()).toMatchObject({ handed_off: 1 })
    expect(vi.mocked(handoff).mock.calls[0][2]).toMatchObject({
      conversationId: 'conv1', locationId: 'threadStudio', holdingOverride: DEFAULT_PAYMENT_WATCH_HANDOFF_TEXT,
      reason: expect.stringMatching(/still unpaid/i),
    })
    expect(sendAndLog).not.toHaveBeenCalled()
    expect(watch()).toMatchObject({ status: 'handed_off', outcome: 'still_unpaid' })
  })

  it('a confirmation that could not be sent goes to the team', async () => {
    paid()
    vi.mocked(sendAndLog).mockResolvedValue(false)
    await run()
    expect(handoff).toHaveBeenCalledTimes(1)
    expect(watch()).toMatchObject({ status: 'handed_off', outcome: 'confirmation_not_sent' })
  })

  it('reply window closed: no doomed send, the team is told', async () => {
    paid()
    conv().window_expires_at = at(NOW - 1)
    await run()
    expect(sendAndLog).not.toHaveBeenCalled()
    expect(watch()).toMatchObject({ status: 'handed_off', outcome: 'confirmation_not_sent' })
  })

  it('outside the day (20:00 to 09:00) nothing happens, even when paid', async () => {
    paid()
    expect(await run(Date.UTC(2026, 11, 31, 22, 0))).toMatchObject({ waiting: 1 })
    expect(sendAndLog).not.toHaveBeenCalled()
    expect(watch().status).toBe('watching')
  })

  it.each([
    ['a coach took the thread', { staff_owned_since: at(NOW) }],
    ['Mia already handed it over', { agent_active: false, agent_handed_off_at: at(NOW) }],
    ['Mia is paused on it', { agent_paused_at: at(NOW) }],
    ['the number is blocked', { is_blocked: true }],
  ])('%s: the watch closes and Mia stays silent', async (_n, patch) => {
    paid()
    Object.assign(conv(), patch)
    expect(await run()).toMatchObject({ closed: 1 })
    expect(sendAndLog).not.toHaveBeenCalled()
    expect(handoff).not.toHaveBeenCalled()
    expect(watch().status).toBe('closed')
  })

  it('Mia switched off: the member gets nothing from her, staff are told', async () => {
    vi.mocked(resolveAgentSettings).mockResolvedValue({ ok: true, settings: { enabled: false } })
    await run()
    expect(handoff).not.toHaveBeenCalled()
    expect(sendPushToRolesAtLocation).toHaveBeenCalledTimes(1)
    expect(watch()).toMatchObject({ status: 'closed', outcome: 'agent_off' })
  })

  it('a watch stuck mid-settle goes to the team, never lost and never confirmed twice', async () => {
    paid()
    Object.assign(watch(), { status: 'settling', claimed_at: at(NOW - HOUR) })
    await run()
    expect(sendAndLog).not.toHaveBeenCalled()
    expect(handoff).toHaveBeenCalledTimes(1)
    expect(watch()).toMatchObject({ status: 'handed_off', outcome: 'interrupted' })
  })

  it('settings unreadable: waits for the next tick', async () => {
    vi.mocked(resolveAgentSettings).mockResolvedValue({ ok: false, reason: 'x' })
    expect(await run()).toMatchObject({ errors: 1 })
    expect(watch().status).toBe('watching')
  })

  it('an unreadable watch list is a failed run, not a quiet one', async () => {
    await expect(run(NOW, { errors: { 'mia_payment_watches.select': { message: 'x' } } })).rejects.toThrow()
  })
})
