// MCPWRITES.2 part A — recipients (names, masked emails), segment delete, and
// what get_email_campaign says about a subject test and a CRM-built body.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/email-audience-counts', () => ({ emailAudienceCounts: vi.fn() }))
vi.mock('@/lib/campaign-approval', async (importOriginal) => ({ ...(await importOriginal()), pendingApproval: vi.fn() }))
vi.mock('@/lib/landing-media-library', () => ({ listLandingMediaForUser: vi.fn() }))
vi.mock('@/lib/from-address', () => ({ describeFromAddress: vi.fn() }))
vi.mock('@/lib/campaign-display-stats', async (importActual) => ({
  ...(await importActual()), loadCampaignRecipientStats: vi.fn(),
}))
vi.mock('@/lib/segment-access', async (importActual) => ({ ...(await importActual()), countSequencesUsingSegment: vi.fn() }))

import { runTool } from './registry.js'
import { TOOLS } from './index.js'
import listEmailRecipients from './list-email-recipients.js'
import deleteEmailSegment from './delete-email-segment.js'
import getEmailCampaign from './get-email-campaign.js'
import { emailBodyText } from '@/lib/email-body-text'
import { listCampaignRecipientsMasked, RECIPIENT_CAP } from '@/lib/campaign-recipients-for-agents'
import { emailAudienceCounts } from '@/lib/email-audience-counts'
import { pendingApproval } from '@/lib/campaign-approval'
import { describeFromAddress } from '@/lib/from-address'
import { loadCampaignRecipientStats } from '@/lib/campaign-display-stats'
import { countSequencesUsingSegment } from '@/lib/segment-access'

const DUB = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a01'
const NOEMAIL = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a02'
const ME = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1b01'
const CAMP = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1c01'
const SEG = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1d01'
const NOW_MS = Date.UTC(2031, 6, 15, 12, 0, 0)
const FILTER = { logic: 'and', filters: [{ field: 'name', op: 'contains', value: 'a' }] }

function auth(perms = { email: true, contacts: true }) {
  const loc = (id, name) => ({ id, name, timezone: 'Europe/Dublin', organization_id: 'org-1' })
  const locations = [loc(DUB, 'Dublin Studio'), loc(NOEMAIL, 'No Email')]
  const mk = (p) => ({ role: 'manager', permissions: { mcp_access: true, ...p } })
  return {
    token: 't', clientId: 'client-1', scopes: [],
    extra: {
      user: {
        id: ME, full_name: 'Pat', role: 'manager', isMaster: false, locations, activeLocation: locations[0],
        rolesByLocation: { [DUB]: 'manager', [NOEMAIL]: 'manager' },
        assignmentsByLocation: { [DUB]: mk(perms), [NOEMAIL]: mk({ email: false }) },
      },
      enabledOrgIds: ['org-1'], mcpAccessAnywhere: true,
    },
  }
}

function makeDb(tables = {}) {
  const queries = []
  const db = {
    rpc: vi.fn(async () => ({ data: [], error: null })),
    from: vi.fn((table) => {
      const q = { table, calls: [] }
      queries.push(q)
      const answer = () => {
        const t = typeof tables[table] === 'function' ? tables[table](q) : tables[table]
        return t ?? { data: [], error: null }
      }
      const b = {}
      for (const m of ['select', 'delete', 'eq', 'in', 'neq', 'not', 'order', 'limit', 'is']) {
        b[m] = (...args) => { q.calls.push([m, ...args]); return b }
      }
      b.maybeSingle = async () => answer()
      b.then = (res, rej) => Promise.resolve(answer()).then(res, rej)
      return b
    }),
  }
  return { db, on: (t) => queries.filter((q) => q.table === t) }
}
const run = (tool, input, db, perms) => runTool(tool, input, auth(perms), { db, nowMs: NOW_MS })
const has = (q, ...call) => q.calls.some((c) => JSON.stringify(c) === JSON.stringify(call))

const campaign = (over = {}) => ({
  id: CAMP, location_id: DUB, name: 'Autumn', subject: 'Hi', preview_text: 'p', from_name: 'UN1T', reply_to: null,
  html_content: '<h1>Autumn news</h1><p>Come &amp; train. <a href="https://x.ie/book">Book now</a></p>',
  audience_filter: FILTER, postmark_stream: 'broadcast', ab_subject_b: null, ab_test_pct: 10, ab_wait_hours: 4,
  ab_winner: null, parent_campaign_id: null, agent_blocks: null, created_via: 'web', status: 'sent',
  scheduled_at: null, last_error: null, created_at: '2031-07-01T00:00:00Z',
  total_recipients: 5, total_sent: 5, total_delivered: 5, total_opened: 2, total_clicked: 1,
  total_bounced: 0, total_complained: 0, total_unsubscribed: 0,
  ...over,
})
const recipient = (over = {}) => ({
  sent_at: '2031-07-10T09:00:00Z', opened_at: '2031-07-10T10:00:00Z', clicked_at: null, bounced_at: null,
  unsubscribed_at: null, status: 'opened', contacts: { name: 'Jo Bloggs', email: 'jo.bloggs@example.com' }, ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  emailAudienceCounts.mockResolvedValue({ matched: 10, eligible: 8, excluded: {} })
  pendingApproval.mockResolvedValue(null)
  describeFromAddress.mockResolvedValue({ sends_as: 'hello@un1t.test' })
  loadCampaignRecipientStats.mockResolvedValue({ ok: false, byCampaign: new Map(), error: null })
  countSequencesUsingSegment.mockResolvedValue({ count: 0, error: null })
})

describe('the registry', () => {
  it('lists the two part-A tools once each', () => {
    for (const name of ['list_email_recipients', 'delete_email_segment']) {
      expect(TOOLS.filter((t) => t.name === name), name).toHaveLength(1)
    }
    expect(deleteEmailSegment.writes).toBe(true)
    expect(listEmailRecipients.writes).toBe(false)
  })
})

describe('list_email_recipients', () => {
  it('returns names with masked emails and nothing else that identifies a person', async () => {
    const { db, on } = makeDb({ campaigns: { data: campaign(), error: null }, campaign_recipients: { data: [recipient()], error: null } })
    const r = await run(listEmailRecipients, { campaign_id: CAMP }, db)
    expect(r.ok).toBe(true)
    expect(r.data.recipients).toEqual([{
      name: 'Jo Bloggs', email: 'jo•••@example.com', sent_at: '2031-07-10T09:00:00Z',
      opened: true, clicked: false, bounced: false, unsubscribed: false,
    }])
    const out = JSON.stringify(r.data)
    expect(out).not.toContain('jo.bloggs@example.com')
    expect(out).not.toMatch(/contact_id|phone/)
    // The campaign is resolved at this studio before anything is read about its recipients.
    expect(has(on('campaigns')[0], 'eq', 'location_id', DUB)).toBe(true)
    const q = on('campaign_recipients')[0]
    expect(has(q, 'eq', 'campaign_id', CAMP)).toBe(true)
    expect(q.calls.find((c) => c[0] === 'select')[1]).not.toMatch(/\*|phone|contact_id/)
  })

  it('narrows by what the person did, and caps at 50', async () => {
    const many = Array.from({ length: RECIPIENT_CAP + 1 }, () => recipient())
    const { db, on } = makeDb({ campaigns: { data: campaign(), error: null }, campaign_recipients: { data: many, error: null } })
    const r = await run(listEmailRecipients, { campaign_id: CAMP, show: 'not_opened' }, db)
    expect(r.data.recipients).toHaveLength(RECIPIENT_CAP)
    expect(r.data.capped).toBe(true)
    const q = on('campaign_recipients')[0]
    expect(has(q, 'is', 'opened_at', null)).toBe(true)
    expect(has(q, 'limit', RECIPIENT_CAP + 1)).toBe(true)
    for (const [show, col] of [['opened', 'opened_at'], ['clicked', 'clicked_at'], ['bounced', 'bounced_at']]) {
      const w = makeDb({ campaigns: { data: campaign(), error: null } })
      await run(listEmailRecipients, { campaign_id: CAMP, show }, w.db)
      expect(has(w.on('campaign_recipients')[0], 'not', col, 'is', null), show).toBe(true)
    }
  })

  it('answers not_found for a campaign that is not at this studio, and reads no recipients', async () => {
    const { db, on } = makeDb({ campaigns: { data: null, error: null } })
    expect(await run(listEmailRecipients, { campaign_id: CAMP }, db)).toMatchObject({ ok: false, code: 'not_found' })
    expect(on('campaign_recipients')).toHaveLength(0)
  })

  it('refuses a campaign that has not gone out, a studio without Email, and a failed read', async () => {
    const draft = makeDb({ campaigns: { data: campaign({ status: 'draft' }), error: null } })
    expect(await run(listEmailRecipients, { campaign_id: CAMP }, draft.db)).toMatchObject({ ok: false, code: 'conflict' })
    expect(draft.on('campaign_recipients')).toHaveLength(0)
    const { db } = makeDb({ campaigns: { data: campaign(), error: null } })
    expect(await run(listEmailRecipients, { campaign_id: CAMP, studio_id: NOEMAIL }, db)).toMatchObject({ ok: false, code: 'forbidden' })
    const down = makeDb({ campaigns: { data: campaign(), error: null }, campaign_recipients: { data: null, error: { message: 'down' } } })
    expect(await run(listEmailRecipients, { campaign_id: CAMP }, down.db)).toMatchObject({ ok: false, code: 'tool_failed' })
  })

  it('the reader masks a missing or odd address to null and refuses an unknown view', async () => {
    const { db } = makeDb({ campaign_recipients: { data: [recipient({ contacts: null }), recipient({ contacts: { name: 'X', email: 'nonsense' } })], error: null } })
    const { recipients } = await listCampaignRecipientsMasked(db, { campaignId: CAMP })
    expect(recipients.map((x) => x.email)).toEqual([null, null])
    await expect(listCampaignRecipientsMasked(db, { campaignId: CAMP, show: 'everything' })).rejects.toThrow(/Unknown recipient view/)
  })
})

describe('delete_email_segment', () => {
  const segment = { id: SEG, location_id: DUB, name: 'Lapsed', filter: FILTER }

  it('deletes a segment no sequence starts from, pinned to this studio', async () => {
    const { db, on } = makeDb({ contact_segments: (q) => (q.calls.some((c) => c[0] === 'delete') ? { data: [{ id: SEG }], error: null } : { data: segment, error: null }) })
    const r = await run(deleteEmailSegment, { segment_id: SEG }, db)
    expect(r).toMatchObject({ ok: true, data: { deleted: { id: SEG, name: 'Lapsed' } } })
    const del = on('contact_segments').find((q) => q.calls.some((c) => c[0] === 'delete'))
    expect(has(del, 'eq', 'id', SEG)).toBe(true)
    expect(has(del, 'eq', 'location_id', DUB)).toBe(true)
  })

  it('refuses a segment a sequence starts from, and an unreadable count, without deleting', async () => {
    const world = () => makeDb({ contact_segments: { data: segment, error: null } })
    countSequencesUsingSegment.mockResolvedValue({ count: 1, error: null })
    const used = world()
    const r = await run(deleteEmailSegment, { segment_id: SEG }, used.db)
    expect(r).toMatchObject({ ok: false, code: 'conflict' })
    expect(r.message).toMatch(/sequence starts from this segment/)
    countSequencesUsingSegment.mockResolvedValue({ count: null, error: { message: 'down' } })
    const unread = world()
    expect(await run(deleteEmailSegment, { segment_id: SEG }, unread.db)).toMatchObject({ ok: false, code: 'tool_failed' })
    for (const w of [used, unread]) expect(w.on('contact_segments').some((q) => q.calls.some((c) => c[0] === 'delete'))).toBe(false)
  })

  it('answers not_found for another studio\'s segment and forbidden without Contacts and Email', async () => {
    const { db } = makeDb({ contact_segments: { data: null, error: null } })
    expect(await run(deleteEmailSegment, { segment_id: SEG }, db)).toMatchObject({ ok: false, code: 'not_found' })
    expect(await run(deleteEmailSegment, { segment_id: SEG }, db, { email: true, contacts: false })).toMatchObject({ ok: false, code: 'forbidden' })
  })
})

describe('get_email_campaign', () => {
  it('gives a CRM-built body as plain text and says it is not editable block by block', async () => {
    const { db } = makeDb({ campaigns: { data: campaign({ status: 'draft' }), error: null } })
    const { data } = await run(getEmailCampaign, { campaign_id: CAMP }, db)
    expect(data.body_editable).toBe(false)
    expect(data.body_text).toBe('Autumn news\nCome & train. Book now (https://x.ie/book)')
    expect(JSON.stringify(data)).not.toContain('<h1>')
  })

  it('states a subject test before it sends and reads its outcome after', async () => {
    const before = makeDb({ campaigns: { data: campaign({ status: 'draft', ab_subject_b: 'Hello' }), error: null } })
    const b = (await run(getEmailCampaign, { campaign_id: CAMP }, before.db)).data
    expect(b.release_blocker).toBeNull()
    expect(b.ab_test).toMatchObject({ subject_b: 'Hello', test_pct: 10, wait_hours: 4 })
    expect(b.ab_test.summary).toMatch(/^Tests two subjects on 10%/)
    expect(b.ab_test).not.toHaveProperty('result')

    const after = makeDb({ campaigns: { data: campaign({ ab_subject_b: 'Hello', ab_winner: 'a' }), error: null } })
    after.db.rpc.mockImplementation(async (name) => (name === 'campaign_ab_variant_stats'
      ? { data: [{ ab_variant: 'a', sent_count: 5, opened_count: 0 }, { ab_variant: 'b', sent_count: 5, opened_count: 0 }], error: null }
      : { data: [], error: null }))
    const a = (await run(getEmailCampaign, { campaign_id: CAMP }, after.db)).data
    expect(after.db.rpc).toHaveBeenCalledWith('campaign_ab_variant_stats', { p_campaign_id: CAMP })
    // The stored winner 'a' also means "no clear winner": the outcome says which.
    expect(a.ab_test.result).toMatchObject({ decided: true, sent_to_the_rest: 'A', outcome: 'inconclusive' })
  })
})

describe('emailBodyText', () => {
  it('keeps wording, links, list items and image alt text; drops styles, scripts and comments', () => {
    const html = '<html><head><style>p{color:red}</style></head><body><!-- x --><h2>Title</h2>'
      + '<ul><li>One</li><li>Two&nbsp;&#39;quoted&#39;</li></ul><p>See <a href="https://a.ie">https://a.ie</a></p>'
      + '<img src="https://i.ie/a.png" alt="Coach Karl"><script>alert(1)</script></body></html>'
    expect(emailBodyText(html).text).toBe("Title\n- One\n- Two 'quoted'\nSee https://a.ie\n[image: Coach Karl]")
  })

  it('caps long bodies and says so', () => {
    const r = emailBodyText(`<p>${'a'.repeat(50)}</p>`, { cap: 10 })
    expect(r).toEqual({ text: 'aaaaaaaaaa', truncated: true })
    expect(emailBodyText(null)).toEqual({ text: '', truncated: false })
  })
})

describe('request_email_image_upload', () => {
  it('returns a link to the signed-in upload page for this studio and takes no file', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://crm.test')
    const { default: tool } = await import('./request-email-image-upload.js')
    expect(Object.keys(tool.inputSchema.shape)).toEqual(['studio_id'])
    const { db } = makeDb()
    const r = await run(tool, {}, db, { email: true, landing_page: true })
    expect(r.ok).toBe(true)
    expect(r.data.upload_url).toBe(`https://crm.test/communications/email-images/upload?studio=${DUB}`)
    expect(db.from).not.toHaveBeenCalledWith('campaigns')
    for (const perms of [{ email: true, landing_page: false }, { email: false, landing_page: true }]) {
      expect(await run(tool, {}, db, perms)).toMatchObject({ ok: false, code: 'forbidden' })
    }
    vi.unstubAllEnvs()
  })
})
