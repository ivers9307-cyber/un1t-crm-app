// RESENDAUTO.1 — an automatic open (Apple Mail's privacy proxy) is remembered
// but never counted, and the resend to non-openers leaves those people out.
import { describe, it, expect, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { processPostmarkEvent } from './postmark-webhook-processor.js'
import { loadNonOpenerContactIds, spawnDueResends } from './campaign-resend.js'

const CAMPAIGN = 'camp-1'
const recipient = (n, over = {}) => ({
  id: `r${n}`, campaign_id: CAMPAIGN, contact_id: `c${n}`, postmark_message_id: `pm-${n}`,
  status: 'delivered', opened_at: null, auto_opened_at: null, ...over,
})
const send = (n) => ({
  id: `s${n}`, campaign_id: CAMPAIGN, contact_id: `c${n}`, postmark_message_id: `pm-${n}`,
  status: 'delivered', opened_at: null,
})
const autoOpen = (n, over = {}) => ({
  RecordType: 'Open', MessageID: `pm-${n}`, FirstOpen: true, UserAgent: 'Mozilla/5.0',
  Client: { Name: null }, ReceivedAt: '2027-01-02T10:00:00Z', ...over,
})
const row = (db, n) => db.tables.campaign_recipients.find((r) => r.id === `r${n}`)

describe('an automatic open', () => {
  it('is stamped on the recipient and never as an open', async () => {
    const db = createFakeDb({ tables: { email_sends: [send(1)], campaign_recipients: [recipient(1, { status: 'sent' })] } })
    expect(await processPostmarkEvent(db, autoOpen(1))).toEqual({ ok: true })
    expect(row(db, 1)).toMatchObject({ status: 'delivered', opened_at: null })
    expect(row(db, 1).auto_opened_at).toBe('2027-01-02T10:00:00Z')
  })

  it('keeps the first time when the proxy fetches again', async () => {
    const db = createFakeDb({ tables: { email_sends: [send(1)], campaign_recipients: [recipient(1)] } })
    await processPostmarkEvent(db, autoOpen(1))
    await processPostmarkEvent(db, autoOpen(1, { ReceivedAt: '2027-01-03T10:00:00Z' }))
    expect(row(db, 1).auto_opened_at).toBe('2027-01-02T10:00:00Z')
  })

  it('finds the recipient through the send when its message id is not stamped yet', async () => {
    const db = createFakeDb({ tables: {
      email_sends: [send(1)],
      campaign_recipients: [recipient(1, { postmark_message_id: null, status: 'sending' }), recipient(2)],
    } })
    await processPostmarkEvent(db, autoOpen(1))
    expect(row(db, 1)).toMatchObject({ auto_opened_at: '2027-01-02T10:00:00Z', status: 'sending' })
    expect(row(db, 2).auto_opened_at).toBeNull()
  })

  it('is retried when the send row has not been written yet', async () => {
    const db = createFakeDb({ tables: { email_sends: [], campaign_recipients: [] } })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const r = await processPostmarkEvent(db, autoOpen(1, { Metadata: { crm_send: String(Date.now()) } }))
    warn.mockRestore()
    expect(r.ok).toBe(false)
  })

  it('is retried when the stamp could not be saved', async () => {
    const db = createFakeDb({
      tables: { email_sends: [send(1)], campaign_recipients: [recipient(1)] },
      errors: { campaign_recipients: { update: { message: 'down' } } },
    })
    expect((await processPostmarkEvent(db, autoOpen(1))).ok).toBe(false)
  })
})

describe('the resend to non-openers', () => {
  it('leaves out automatic opens and real opens, and keeps people with neither', async () => {
    const db = createFakeDb({ tables: { campaign_recipients: [
      recipient(1),
      recipient(2, { auto_opened_at: '2027-01-02T10:00:00Z' }),
      recipient(3, { status: 'opened', opened_at: '2027-01-02T11:00:00Z' }),
    ] } })
    expect(await loadNonOpenerContactIds(db, CAMPAIGN)).toEqual(['c1'])
  })

  it('spawns nothing when everyone left had an automatic open', async () => {
    const db = createFakeDb({ tables: {
      campaigns: [{
        id: CAMPAIGN, name: 'Offer', subject: 'Hi', status: 'sent', location_id: 'loc-1', postmark_stream: 'broadcast',
        parent_campaign_id: null, resend_enabled: true, resend_wait_hours: 1, sent_at: '2027-01-01T00:00:00Z',
      }],
      campaign_recipients: [recipient(1, { auto_opened_at: '2027-01-01T00:05:00Z' })],
    } })
    const summary = await spawnDueResends(db, { getCapStatus: async () => ({ capped: false }), now: new Date('2027-01-02T00:00:00Z') })
    expect(summary).toMatchObject({ spawned: 0, errors: [] })
    expect(db.tables.campaigns).toHaveLength(1)
    expect(db.tables.campaigns[0].resend_enabled).toBe(false)
  })
})
