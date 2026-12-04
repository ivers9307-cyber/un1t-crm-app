// The host's daily send cap is counted by the day a campaign goes out, not
// the day its draft was written: a campaign in flight now, or one whose first
// send or resend finished today (UTC), uses one of today's sends. A draft
// written on an earlier day is limited by the cap like any other.
//
// Runs launchHostCampaign against the schema-checked fake database, so the
// cap query's columns are real ones. The queue worker is not run: each test
// finishes a launched campaign by hand, the way the worker's finaliser does.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/host-campaign-email', () => ({ resolveHostRecipients: vi.fn() }))
vi.mock('@/lib/qstash', () => ({
  publishQueuePush: vi.fn().mockResolvedValue({ ok: true, messageId: 'msg-kick' }),
  HOST_CAMPAIGNS_WORKER_PATH: '/api/webhooks/qstash/host-campaigns',
}))

import { launchHostCampaign } from './host-campaign-launch.js'
import { resolveHostRecipients } from '@/lib/host-campaign-email'

const HOST_ID = 'b0000000-0000-0000-0000-0000000000b1'
const OTHER_HOST_ID = 'b0000000-0000-0000-0000-0000000000b2'
const CONTACT_ID = 'c0000000-0000-0000-0000-0000000000c1'
const NOW = '2026-03-10T12:00:00.000Z'
const TODAY = '2026-03-10T08:00:00.000Z'
const YESTERDAY = '2026-03-09T15:00:00.000Z'

const campaignId = (n) => `a0000000-0000-0000-0000-0000000000a${n}`

const host = (over = {}) => ({
  id: HOST_ID,
  organization_id: null,
  sender_domain_verified: true,
  sender_email: 'news@host.example.test',
  email_daily_send_cap: 2,
  postmark_stream_id: 'host-stream',
  ...over,
})

const campaign = (n, over = {}) => ({
  id: campaignId(n),
  host_id: HOST_ID,
  subject: `Campaign ${n}`,
  body_html: '<p>Hello</p>',
  status: 'draft',
  email_type: 'marketing',
  audience_kind: 'all',
  audience_event_id: null,
  audience_campaign_id: null,
  recipient_count: null,
  sent_count: 0,
  created_at: YESTERDAY,
  sent_at: null,
  resent_at: null,
  ...over,
})

const makeDb = (campaigns, hosts = [host()]) => createFakeDb({
  tables: { event_hosts: hosts, host_campaigns: campaigns, host_campaign_sends: [] },
})

const launch = (db, n, trigger = 'send_now') => launchHostCampaign(db, { campaignId: campaignId(n), hostId: HOST_ID, trigger })

// What the queue worker's finaliser writes when a drain delivers something:
// the first send lands on sent_at, a later one on resent_at.
function finish(db, n, at = NOW) {
  const row = db.tables.host_campaigns.find((c) => c.id === campaignId(n))
  row.status = 'sent'
  if (row.sent_at) row.resent_at = at
  else row.sent_at = at
}

const outcome = (r) => (r.ok ? 'ok' : r.reason)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  vi.clearAllMocks()
  resolveHostRecipients.mockResolvedValue([{ contact_id: CONTACT_ID, email: 'reader@example.test' }])
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the daily send cap counts the day a campaign goes out', () => {
  it('limits drafts written on an earlier day', async () => {
    const db = makeDb([1, 2, 3, 4, 5].map((n) => campaign(n)))
    const results = []
    for (const n of [1, 2, 3, 4, 5]) {
      const r = await launch(db, n)
      results.push(outcome(r))
      if (r.ok) finish(db, n)
    }
    expect(results).toEqual(['ok', 'ok', 'daily_cap', 'daily_cap', 'daily_cap'])
    expect(db.tables.host_campaigns.filter((c) => c.status === 'draft').map((c) => c.id)).toEqual([3, 4, 5].map(campaignId))
  })

  it('limits drafts written today the same way', async () => {
    const db = makeDb([1, 2, 3].map((n) => campaign(n, { created_at: TODAY })))
    const results = []
    for (const n of [1, 2, 3]) {
      const r = await launch(db, n)
      results.push(outcome(r))
      if (r.ok) finish(db, n)
    }
    expect(results).toEqual(['ok', 'ok', 'daily_cap'])
  })

  it('counts a campaign that is still going out', async () => {
    const db = makeDb([1, 2, 3].map((n) => campaign(n)))
    expect(outcome(await launch(db, 1))).toBe('ok')
    expect(outcome(await launch(db, 2))).toBe('ok')
    expect(db.tables.host_campaigns.filter((c) => c.status === 'sending')).toHaveLength(2)
    expect(outcome(await launch(db, 3))).toBe('daily_cap')
  })

  it('counts a resend that finished today, whenever the campaign was first sent', async () => {
    const db = makeDb([
      campaign(1, { status: 'sent', sent_at: '2026-03-02T10:00:00.000Z', resent_at: TODAY, created_at: '2026-03-01T10:00:00.000Z' }),
      campaign(2, { status: 'sent', sent_at: TODAY }),
      campaign(3),
    ])
    expect(outcome(await launch(db, 3))).toBe('daily_cap')
  })

  it('does not count a campaign that went out on an earlier day', async () => {
    const db = makeDb([
      campaign(1, { status: 'sent', sent_at: YESTERDAY, created_at: '2026-03-08T10:00:00.000Z' }),
      campaign(2, { status: 'sent', sent_at: '2026-03-02T10:00:00.000Z', resent_at: YESTERDAY, created_at: '2026-03-01T10:00:00.000Z' }),
      campaign(3),
    ])
    expect(outcome(await launch(db, 3))).toBe('ok')
  })

  it('does not count a draft, a scheduled campaign or a failed one, even when written today', async () => {
    const db = makeDb([
      campaign(1, { created_at: TODAY }),
      campaign(2, { created_at: TODAY, status: 'scheduled', scheduled_for: '2026-03-10T18:00:00.000Z' }),
      campaign(4, { created_at: TODAY, status: 'failed' }),
      campaign(3),
    ])
    expect(outcome(await launch(db, 3))).toBe('ok')
  })

  it('does not count another host\'s campaigns', async () => {
    const db = makeDb([
      campaign(1, { host_id: OTHER_HOST_ID, status: 'sent', sent_at: TODAY }),
      campaign(2, { host_id: OTHER_HOST_ID, status: 'sending' }),
      campaign(3),
    ], [host(), host({ id: OTHER_HOST_ID })])
    expect(outcome(await launch(db, 3))).toBe('ok')
  })

  it('a campaign sent and resent on the same day uses one of the day\'s sends', async () => {
    const db = makeDb([
      campaign(1, { status: 'sent', sent_at: TODAY, resent_at: TODAY }),
      campaign(3),
    ])
    expect(outcome(await launch(db, 3))).toBe('ok')
  })
})
