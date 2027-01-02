// RESENDDAY.1 — marketing resends at 11:00 the next day by default; a utility
// campaign and a resend itself never do.
import { describe, it, expect, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { spawnDueResends, buildResendChildRow, stillNonOpeners } from './campaign-resend.js'
import { buildCampaignDuplicate } from './campaign-duplicate.js'
import { resendRefusal } from './campaign-session-schemas.js'
import { resendSummary } from './campaign-approval.js'
import { resetLocationZoneCache } from './location-time.js'

const parent = (over = {}) => ({
  id: 'camp-1', name: 'Offer', subject: 'Hi', status: 'sent', location_id: 'loc-1', postmark_stream: 'broadcast',
  parent_campaign_id: null, resend_enabled: true, resend_wait_hours: null,
  send_started_at: '2027-07-01T15:00:00Z', sent_at: '2027-07-01T15:05:00Z', ...over,
})
const recipient = (n, over = {}) => ({ id: `r${n}`, campaign_id: 'camp-1', contact_id: `c${n}`, status: 'delivered', opened_at: null, auto_opened_at: null, ...over })
const make = (over, opts = {}) => createFakeDb({
  tables: { campaigns: [parent(over)], campaign_recipients: [recipient(1)], locations: [{ id: 'loc-1', timezone: 'Europe/Dublin' }] }, ...opts,
})
const spawn = (db, now) => spawnDueResends(db, { getCapStatus: async () => ({ capped: false }), now: new Date(now) })

describe('spawnDueResends with no wait set', () => {
  beforeEach(() => resetLocationZoneCache())
  it('waits for 11:00 the next day, then makes a resend that is not itself resent', async () => {
    const db = make()
    expect((await spawn(db, '2027-07-02T09:59:00Z')).spawned).toBe(0)
    expect((await spawn(db, '2027-07-02T10:00:00Z')).spawned).toBe(1)
    expect(db.tables.campaigns.find((c) => c.parent_campaign_id === 'camp-1')).toMatchObject({ status: 'queued', resend_enabled: false })
  })
  it('never resends a utility campaign', async () => {
    expect((await spawn(make({ postmark_stream: 'outbound' }), '2027-07-05T10:00:00Z')).spawned).toBe(0)
  })
  it('keeps the resend for the next run when the studio clock cannot be read', async () => {
    const db = make({}, { errors: { locations: { select: { message: 'down' } } } })
    const s = await spawn(db, '2027-07-05T10:00:00Z')
    expect(s).toMatchObject({ spawned: 0 })
    expect(s.errors).toHaveLength(1)
    expect(db.tables.campaigns[0].resend_enabled).toBe(true)
  })
})

describe('stillNonOpeners', () => {
  it('drops people who opened, or whose mail app did, since the resend was queued', async () => {
    const db = createFakeDb({ tables: { campaign_recipients: [
      recipient(1), recipient(2, { status: 'opened', opened_at: '2027-07-02T10:30:00Z' }), recipient(3, { auto_opened_at: '2027-07-02T10:30:00Z' }),
    ] } })
    expect([...await stillNonOpeners(db, 'camp-1', ['c1', 'c2', 'c3'])]).toEqual(['c1'])
  })
  it('throws when the read fails', async () => {
    const db = createFakeDb({ tables: { campaign_recipients: [] }, errors: { campaign_recipients: { select: { message: 'down' } } } })
    await expect(stillNonOpeners(db, 'camp-1', ['c1'])).rejects.toThrow(/down/)
  })
})

describe('the default, where a campaign is written', () => {
  it('a copy resends when it is marketing and never when it is utility', () => {
    expect(buildCampaignDuplicate(parent({ resend_enabled: false }), 'u1')).toMatchObject({ resend_enabled: true })
    expect(buildCampaignDuplicate(parent({ postmark_stream: 'outbound' }), 'u1')).toMatchObject({ resend_enabled: false })
  })
  it('a resend is never resent', () => {
    expect(buildResendChildRow(parent())).toMatchObject({ resend_enabled: false })
  })
  it('the editor saves a marketing resend with no wait, and a utility email always switched off', () => {
    expect(resendRefusal({ resend_enabled: true, resend_wait_hours: null })).toEqual({ patch: {} })
    expect(resendRefusal({ postmark_stream: 'outbound' })).toEqual({ patch: { resend_enabled: false } })
  })
  it('the approve page says when it goes out', () => {
    expect(resendSummary(parent())).toBe('Then resends to people who did not open it, at 11:00 the next day, with the subject "Hi". Nobody gets it within 24 hours of their last marketing message.')
    expect(resendSummary(parent({ postmark_stream: 'outbound' }))).toBeNull()
  })
})

// TPLLOCK.1 — whatever the row's own switch says.
describe('a template email that must not go twice', () => {
  beforeEach(() => resetLocationZoneCache())
  const resent = async (brand_template, over = {}) => {
    const db = make({ brand_template, ...over })
    const s = await spawn(db, '2027-07-02T10:00:00Z')
    return { s, flag: db.tables.campaigns[0].resend_enabled, n: db.tables.campaigns.length }
  }
  it('a last call, a service message and an event that is now on are not resent', async () => {
    for (const mark of [{ id: 'last-call' }, { id: 'need-to-know' }, { id: 'event', event_on: '2027-07-02' }]) {
      expect(await resent(mark)).toMatchObject({ s: { spawned: 0, errors: [] }, flag: false, n: 1 })
      expect(await resent(mark, { resend_wait_hours: 1 })).toMatchObject({ s: { spawned: 0 }, flag: false, n: 1 })
    }
  })
  it('an event still to come, and any other template, are', async () => {
    expect((await resent({ id: 'event', event_on: '2027-07-04' })).s.spawned).toBe(1)
    expect((await resent({ id: 'big-offer' })).s.spawned).toBe(1)
  })
})
