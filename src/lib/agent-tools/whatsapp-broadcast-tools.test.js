// MCPWABROADCAST.1 / .2 — the nine WhatsApp broadcast tools, through runTool:
// the gate, the studio fence (another studio's row is the same not_found as an
// unknown one), what a draft may hold, and the central promise: whatever a
// client sends, the only rows these tools write are DRAFTS (or the discard of a
// draft an agent made), and the only message one sends is a test to the
// person's own number.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/whatsapp', () => ({
  computeWhatsAppReachabilitySummary: vi.fn(),
  buildWhatsAppAudienceAsync: vi.fn(),
  renderTemplateBody: vi.fn(() => 'Hi Sam, UN1T has an offer.'),
  broadcastQualityBlockError: vi.fn(() => null),
  sendTemplateMessage: vi.fn(async () => ({ messageId: 'wamid.1', status: 'sent' })),
  buildTemplateComponents: vi.fn(() => []),
}))
vi.mock('@/lib/whatsapp-config', () => ({ getLocationNumberForWaba: vi.fn() }))
vi.mock('@/lib/whatsapp-budget', async (importActual) => ({ ...(await importActual()), getSendBudget: vi.fn() }))
vi.mock('@/lib/frequency-cap', async (importActual) => ({ ...(await importActual()), getLocationFrequencyCap: vi.fn() }))
vi.mock('@/lib/whatsapp-blast-signoff', async (importActual) => ({ ...(await importActual()), readSignoffLocation: vi.fn() }))
vi.mock('@/lib/location-branding', () => ({ getLocationBranding: vi.fn(async () => ({ companyName: 'UN1T', locationName: 'Dublin' })) }))
vi.mock('@/lib/whatsapp-broadcast-stats', async (importActual) => ({ ...(await importActual()), loadWhatsappBroadcastRecipientStats: vi.fn() }))

import { runTool } from './registry.js'
import { TOOLS } from './index.js'
import listWhatsappTemplates from './list-whatsapp-templates.js'
import countWhatsappAudience from './count-whatsapp-audience.js'
import sampleWhatsappAudience from './sample-whatsapp-audience.js'
import listWhatsappBroadcasts from './list-whatsapp-broadcasts.js'
import getWhatsappBroadcast from './get-whatsapp-broadcast.js'
import createWhatsappBroadcastDraft from './create-whatsapp-broadcast-draft.js'
import updateWhatsappBroadcastDraft from './update-whatsapp-broadcast-draft.js'
import discardWhatsappBroadcastDraft from './discard-whatsapp-broadcast-draft.js'
import sendWhatsappBroadcastTest from './send-whatsapp-broadcast-test.js'
import { BRIDGED_TOOL_NAMES } from '@/lib/assistant/tool-bridge'
import { AGENT_ID_LIST_MAX } from '@/lib/whatsapp-broadcasts-for-agents'
import { computeWhatsAppReachabilitySummary, buildWhatsAppAudienceAsync, sendTemplateMessage } from '@/lib/whatsapp'
import { getLocationNumberForWaba } from '@/lib/whatsapp-config'
import { getSendBudget } from '@/lib/whatsapp-budget'
import { getLocationFrequencyCap } from '@/lib/frequency-cap'
import { readSignoffLocation } from '@/lib/whatsapp-blast-signoff'
import { loadWhatsappBroadcastRecipientStats } from '@/lib/whatsapp-broadcast-stats'

const DUB = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a01'
const NOWA = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a02'
const ME = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1b01'
const TPL = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1e01'
const BC = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1f01'
const SEG = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1d01'
const NOW_MS = Date.UTC(2031, 6, 15, 12, 0, 0)
const MY_NUMBER = '353871234567'
const FILTER = { logic: 'and', filters: [{ field: 'pipeline_stage_slug', op: 'eq', value: 'lead' }] }
const uuid = (n) => `0b6d5d8e-6f0c-4a49-9a8e-${String(n).padStart(12, '0')}`
const DOOR_LOG = 'mcp_tool_calls'
const BROADCAST_TOOLS = [
  listWhatsappTemplates, countWhatsappAudience, sampleWhatsappAudience, listWhatsappBroadcasts,
  getWhatsappBroadcast, createWhatsappBroadcastDraft, updateWhatsappBroadcastDraft,
  discardWhatsappBroadcastDraft, sendWhatsappBroadcastTest,
]

function auth(perms = { whatsapp: true, contacts: true }) {
  const loc = (id, name) => ({ id, name, timezone: 'Europe/Dublin', organization_id: 'org-1' })
  const locations = [loc(DUB, 'Dublin Studio'), loc(NOWA, 'No WhatsApp')]
  const mk = (p) => ({ role: 'manager', permissions: { mcp_access: true, ...p } })
  return {
    token: 't', clientId: 'client-1', scopes: [],
    extra: {
      user: {
        id: ME, full_name: 'Pat', role: 'manager', isMaster: false, locations, activeLocation: locations[0],
        rolesByLocation: { [DUB]: 'manager', [NOWA]: 'manager' },
        assignmentsByLocation: { [DUB]: mk(perms), [NOWA]: mk({ whatsapp: false }) },
      },
      enabledOrgIds: ['org-1'], mcpAccessAnywhere: true,
    },
  }
}

/** A recording fake: `tables[name]` is an answer or `(q) => answer`. */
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
      for (const m of ['select', 'insert', 'update', 'delete', 'upsert', 'eq', 'in', 'is', 'neq', 'not', 'order', 'limit']) {
        b[m] = (...args) => { q.calls.push([m, ...args]); return b }
      }
      b.maybeSingle = async () => answer()
      b.single = async () => answer()
      b.then = (res, rej) => Promise.resolve(answer()).then(res, rej)
      return b
    }),
  }
  const on = (t) => queries.filter((q) => q.table === t)
  // The MCP door's own call log (mcp_tool_calls) is not a tool's write.
  const writes = () => queries.filter((q) => q.table !== DOOR_LOG).flatMap((q) => q.calls.filter((c) => ['insert', 'update', 'delete', 'upsert'].includes(c[0])).map((c) => ({ table: q.table, op: c[0], row: c[1], q })))
  return { db, queries, on, writes }
}
const run = (tool, input, db, perms) => runTool(tool, input, auth(perms), { db, nowMs: NOW_MS })
const has = (q, ...call) => q.calls.some((c) => JSON.stringify(c) === JSON.stringify(call))
const isWrite = (q) => q.calls.some((c) => ['insert', 'update'].includes(c[0]))

const template = (over = {}) => ({
  id: TPL, location_id: DUB, name: 'offer_nov', language: 'en', category: 'MARKETING', status: 'APPROVED',
  components: [{ type: 'BODY', text: 'Hi {{1}}, {{2}} has an offer.' }],
  header_media_url: null, quality_rating: 'GREEN', display_group: null, business_account_id: 'waba-1',
  ...over,
})
const broadcast = (over = {}) => ({
  id: BC, location_id: DUB, name: 'Nov offer', template_id: TPL, variable_mapping: { 1: 'first_name', 2: 'location_name' },
  header_media_url: null, audience_filter: FILTER, status: 'draft', scheduled_at: null, sent_at: null, paused_at: null,
  delivery_mode: 'blast', daily_cap: 500, send_window_start: '09:00:00', send_window_end: '20:00:00', send_window_tz: 'Europe/Dublin',
  requested_send_at: null, created_via: 'mcp',
  handle_replies_manually: false, signed_off_by: null, total_recipients: 0, total_sent: 0,
  total_delivered: 0, total_read: 0, total_failed: 0, created_at: '2031-07-01T00:00:00Z', updated_at: '2031-07-01T00:00:00Z',
  ...over,
})

function audienceQuery(result) {
  const q = {}
  for (const m of ['gte', 'order', 'range']) q[m] = () => q
  q.then = (res, rej) => Promise.resolve(result).then(res, rej)
  return q
}

/** The usual tables: one approved template, one draft, no recipient rows. */
function studioDb({ tpl = template(), bc = broadcast(), recipients = 0, saved = [{ id: BC }], segment = null, myNumber = MY_NUMBER } = {}) {
  return makeDb({
    whatsapp_templates: (q) => (q.calls.some((c) => c[0] === 'limit') ? { data: tpl ? [tpl] : [], error: null } : { data: tpl, error: null }),
    whatsapp_broadcasts: (q) => {
      if (q.calls.some((c) => c[0] === 'insert')) return { data: { id: BC, name: q.calls.find((c) => c[0] === 'insert')[1].name, status: 'draft' }, error: null }
      if (q.calls.some((c) => c[0] === 'update')) return { data: saved, error: null }
      if (q.calls.some((c) => c[0] === 'limit')) return { data: bc ? [{ ...bc, whatsapp_templates: { name: 'offer_nov' } }] : [], error: null }
      return { data: bc, error: null }
    },
    whatsapp_broadcast_recipients: { count: recipients, error: null },
    contact_segments: { data: segment, error: null },
    staff_whatsapp_test_numbers: { data: myNumber ? { wa_phone: myNumber } : null, error: null },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_APP_URL = 'https://crm.test'
  buildWhatsAppAudienceAsync.mockImplementation(async (_db, _filter, _loc, opts) => ({
    query: audienceQuery(opts?.selectOpts?.head
      ? { count: 40, error: null }
      : { data: [{ id: uuid(1), name: 'Aoife Byrne', first_name: 'Aoife', wa_phone: '353871234567', pipeline_stage_slug: 'lead' }], error: null }),
  }))
  computeWhatsAppReachabilitySummary.mockResolvedValue({ matched: 55, reachable: 40, excluded: { no_number: 5, no_consent: 8, opted_out: 2, undeliverable: 1 } })
  getLocationFrequencyCap.mockResolvedValue({ enabled: false, minHoursBetween: 24 })
  getLocationNumberForWaba.mockResolvedValue({ id: 'n1', accessToken: 'SECRET', qualityRating: 'GREEN', messagingLimitTier: 'TIER_2K' })
  getSendBudget.mockResolvedValue({ tier: 'TIER_2K', limit: 2000, used: 100, remaining: 1900 })
  readSignoffLocation.mockResolvedValue({ id: DUB, name: 'Dublin Studio', organization_id: 'org-1', timezone: 'Europe/Dublin', settings: {} })
  loadWhatsappBroadcastRecipientStats.mockResolvedValue({ ok: true, counts: { rows: 40, sent: 38, delivered: 35, read: 20, failed: 2, capped: 0 }, error: null })
})

describe('the family', () => {
  it('is registered, writes are marked, and none is offered to the in-app assistant', () => {
    for (const tool of BROADCAST_TOOLS) {
      expect(TOOLS).toContain(tool)
      expect(BRIDGED_TOOL_NAMES).not.toContain(tool.name)
      expect(tool.description).toMatch(/No tool here can send a broadcast to customers, schedule one or resume one/)
      expect(tool.description).toMatch(/The only message a tool can send is a test to your own number/)
    }
    expect(BROADCAST_TOOLS.filter((t) => t.writes).map((t) => t.name)).toEqual([
      'create_whatsapp_broadcast_draft', 'update_whatsapp_broadcast_draft', 'discard_whatsapp_broadcast_draft', 'send_whatsapp_broadcast_test',
    ])
    // The one tool named for sending is the test to the person's own number; none schedules, resumes or releases.
    expect(TOOLS.map((t) => t.name).filter((n) => /whatsapp/.test(n) && /send|schedul|resume|cancel|release|approve/.test(n)))
      .toEqual(['send_whatsapp_broadcast_test'])
  })

  it('needs the WhatsApp permission at the resolved studio, for every tool', async () => {
    const inputs = { broadcast_id: BC, template_id: TPL, name: 'x', filter: FILTER, variables: { 1: 'first_name', 2: 'name' } }
    for (const tool of BROADCAST_TOOLS) {
      const { db, queries } = studioDb()
      const off = await run(tool, inputs, db, { whatsapp: false })
      expect(off, tool.name).toMatchObject({ ok: false, code: 'forbidden' })
      const other = await run(tool, { ...inputs, studio_id: NOWA }, db)
      expect(other, tool.name).toMatchObject({ ok: false, code: 'forbidden' })
      expect(queries.filter((q) => q.table.startsWith('whatsapp_')), tool.name).toEqual([])
    }
  })
})

describe('list_whatsapp_templates', () => {
  it('lists this studio\'s templates with what a draft needs, and can leave out the unusable', async () => {
    const pending = template({ id: uuid(9), name: 'pending_one', status: 'PENDING' })
    const { db, on } = makeDb({ whatsapp_templates: { data: [template(), pending], error: null } })
    const r = await run(listWhatsappTemplates, {}, db)
    expect(r.ok).toBe(true)
    expect(r.data.templates.map((t) => [t.name, t.usable])).toEqual([['offer_nov', true], ['pending_one', false]])
    expect(r.data.templates[0].variables).toEqual([{ key: '1', fills_itself: false }, { key: '2', fills_itself: false }])
    expect(has(on('whatsapp_templates')[0], 'eq', 'location_id', DUB)).toBe(true)
    expect(JSON.stringify(r.data)).not.toContain('waba-1')
    const only = await run(listWhatsappTemplates, { approved_only: true }, db)
    expect(only.data.templates.map((t) => t.name)).toEqual(['offer_nov'])
  })
})

describe('count_whatsapp_audience and sample_whatsapp_audience', () => {
  it('counts a filter: reachable, why the rest fall out, the cap and the daily limit, with no token', async () => {
    const { db } = studioDb()
    const r = await run(countWhatsappAudience, { filter: FILTER }, db)
    expect(r.ok).toBe(true)
    expect(r.data).toMatchObject({
      matched: 55, reachable: 40, excluded: { no_number: 5, no_consent: 8, opted_out: 2, undeliverable: 1 },
      frequency_cap: { on: false, hours: 24, held_back_now: 0 },
      sending_number: { known: true, connected: true, quality: 'GREEN', tier: 'TIER_2K', daily_limit: { limit: 2000, used_last_24h: 100, remaining: 1900 } },
    })
    expect(JSON.stringify(r.data)).not.toMatch(/SECRET|budget/)
    expect(computeWhatsAppReachabilitySummary).toHaveBeenCalledWith(db, FILTER, DUB)
  })

  it('wants exactly one of segment, filter and broadcast, and at least one filter row', async () => {
    const { db } = studioDb()
    expect(await run(countWhatsappAudience, {}, db)).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(await run(countWhatsappAudience, { filter: FILTER, broadcast_id: BC }, db)).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(await run(countWhatsappAudience, { filter: { logic: 'and', filters: [] } }, db)).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(await run(sampleWhatsappAudience, { filter: FILTER, segment_id: SEG }, db)).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(buildWhatsAppAudienceAsync).not.toHaveBeenCalled()
  })

  it(`refuses a list of more than ${AGENT_ID_LIST_MAX} contact ids before counting anything, inline or from a segment`, async () => {
    const big = { logic: 'and', filters: [{ field: 'id', op: 'in', value: Array.from({ length: 1600 }, (_, i) => uuid(i)) }] }
    const { db } = studioDb({ segment: { id: SEG, filter: big } })
    for (const input of [{ filter: big }, { segment_id: SEG }]) {
      for (const tool of [countWhatsappAudience, sampleWhatsappAudience]) {
        const r = await run(tool, input, db)
        expect(r).toMatchObject({ ok: false, code: 'invalid_input' })
        expect(r.message).toMatch(/names 1600 contacts by id/)
      }
    }
    expect(buildWhatsAppAudienceAsync).not.toHaveBeenCalled()
    expect(computeWhatsAppReachabilitySummary).not.toHaveBeenCalled()
  })

  it('counts a broadcast\'s own audience at this studio, and answers not_found for another studio\'s', async () => {
    const mine = studioDb()
    expect((await run(countWhatsappAudience, { broadcast_id: BC }, mine.db)).ok).toBe(true)
    const read = mine.on('whatsapp_broadcasts')[0]
    expect(has(read, 'eq', 'id', BC) && has(read, 'eq', 'location_id', DUB)).toBe(true)

    const theirs = studioDb({ bc: null })
    expect(await run(countWhatsappAudience, { broadcast_id: BC }, theirs.db)).toMatchObject({ ok: false, code: 'not_found', message: 'Broadcast not found.' })
    expect(await run(sampleWhatsappAudience, { broadcast_id: BC }, theirs.db)).toMatchObject({ ok: false, code: 'not_found', message: 'Broadcast not found.' })
  })

  it('samples masked people: no id, no whole number', async () => {
    const { db } = studioDb()
    const r = await run(sampleWhatsappAudience, { filter: FILTER }, db)
    expect(r.data).toEqual({
      sample: [{ first_name: 'Aoife', phone: '•••• 4567', stage: 'lead' }],
      count: 40,
      note: 'A sample of up to 50 of the people who would be sent it.',
    })
    expect(JSON.stringify(r.data)).not.toMatch(/35387|0b6d5d8e/)
  })
})

describe('create_whatsapp_broadcast_draft', () => {
  const input = (over = {}) => ({ name: 'Nov offer', template_id: TPL, variables: { 1: 'first_name', 2: 'location_name' }, filter: FILTER, ...over })

  it('creates a draft at the studio and hands back the CRM link, the wording and the counts', async () => {
    const { db, writes } = studioDb()
    const r = await run(createWhatsappBroadcastDraft, input(), db)
    expect(r.ok).toBe(true)
    expect(r.data).toMatchObject({
      broadcast: { id: BC, name: 'Nov offer', status: 'draft', made_by: 'claude' },
      asked_send_time: null,
      pace: null,
      template: { id: TPL, name: 'offer_nov' },
      preview: { body: 'Hi Sam, UN1T has an offer.', note: 'Shown for a made-up person called Sam Example.' },
      audience: { matched: 55, reachable: 40 },
      warnings: [],
      open_url: `https://crm.test/communications/sent/whatsapp/${BC}`,
    })
    expect(r.data.next).toMatch(/press Send there/)
    expect(writes()).toHaveLength(1)
    expect(writes()[0]).toMatchObject({ table: 'whatsapp_broadcasts', op: 'insert' })
    expect(writes()[0].row).toEqual({
      location_id: DUB, created_by: ME, status: 'draft', scheduled_at: null, created_via: 'mcp', requested_send_at: null,
      delivery_mode: 'blast', name: 'Nov offer',
      template_id: TPL, variable_mapping: { 1: 'first_name', 2: 'location_name' }, header_media_url: null,
      audience_filter: FILTER, handle_replies_manually: false,
    })
  })

  it('takes typed text for a variable and stores it as typed, so it is never read as a contact column', async () => {
    const { db, writes } = studioDb()
    const r = await run(createWhatsappBroadcastDraft, input({ variables: { 1: 'first_name', 2: { text: 'email' } } }), db)
    expect(r.ok).toBe(true)
    expect(writes()[0].row.variable_mapping).toEqual({ 1: 'first_name', 2: { text: 'email' } })
    for (const text of ['two\nlines', 'x'.repeat(201), 'a    b']) {
      expect(await run(createWhatsappBroadcastDraft, input({ variables: { 1: 'first_name', 2: { text } } }), db), JSON.stringify(text))
        .toMatchObject({ ok: false, code: 'invalid_input' })
    }
    expect(await run(createWhatsappBroadcastDraft, input({ variables: { 1: 'first_name', 2: { text: 'x', field: 'email' } } }), db)).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(writes()).toHaveLength(1)
  })

  it('keeps the send time the person gave on the draft, where nothing sends on it', async () => {
    const { db, writes } = studioDb()
    // 15 July 2031 12:00 UTC is 13:00 in Dublin; they asked for the 16th at 10:00 studio time.
    const r = await run(createWhatsappBroadcastDraft, input({ send_at: '2031-07-16T10:00' }), db)
    expect(r.ok).toBe(true)
    expect(writes()[0].row).toMatchObject({ status: 'draft', scheduled_at: null, requested_send_at: '2031-07-16T09:00:00.000Z' })
    expect(r.data.asked_send_time).toEqual({ at: '2031-07-16T09:00:00.000Z', studio_time: expect.stringContaining('10:00') })
    expect(r.data.next).toMatch(/press "Schedule" to confirm that time/)
    expect(r.data.next).toMatch(/Nothing is scheduled or sent until they do/)
  })

  it('refuses a send time that is malformed, in the past or more than 90 days out, and saves nothing', async () => {
    const { db, writes } = studioDb()
    for (const send_at of ['tomorrow 10am', '2031-07-15T09:00', '2031-12-25T10:00', '2031-07-16 10:00']) {
      expect(await run(createWhatsappBroadcastDraft, input({ send_at }), db), send_at).toMatchObject({ ok: false, code: 'invalid_input' })
    }
    expect(writes()).toEqual([])
  })

  it('saves a pace as draft content, and does not warn about the daily limit for a paced one', async () => {
    getSendBudget.mockResolvedValue({ tier: 'TIER_250', limit: 250, used: 240, remaining: 10 })
    const { db, writes } = studioDb()
    const blast = await run(createWhatsappBroadcastDraft, input(), db)
    expect(blast.data.warnings.join(' ')).toMatch(/only has 10 left/)
    const paced = await run(createWhatsappBroadcastDraft, input({ pace: { per_day: 20, from: '10:00', to: '18:00' } }), db)
    expect(paced.data.warnings).toEqual([])
    expect(paced.data.pace).toEqual({ per_day: 20, from: '10:00', to: '18:00', about_days: 2 })
    expect(writes()[1].row).toMatchObject({
      status: 'draft', scheduled_at: null, delivery_mode: 'drip', daily_cap: 20, send_window_start: '10:00', send_window_end: '18:00', send_window_tz: 'Europe/Dublin',
    })
    for (const pace of [{ per_day: 0 }, { per_day: 10, from: '18:00', to: '09:00' }, { per_day: 10, per_tick_max: 5000 }]) {
      expect(await run(createWhatsappBroadcastDraft, input({ pace }), db), JSON.stringify(pace)).toMatchObject({ ok: false, code: 'invalid_input' })
    }
  })

  it('ignores a status, a schedule, a pace or a header file a client slips into the input', async () => {
    const { db, writes } = studioDb()
    const r = await run(createWhatsappBroadcastDraft, input({
      status: 'scheduled', scheduled_at: '2031-07-16T09:00:00Z', delivery_mode: 'drip', daily_cap: 100000,
      header_media_url: 'https://evil.example/x.jpg', location_id: NOWA, signed_off_by: ME, send: true, force: true,
    }), db)
    expect(r.ok).toBe(true)
    expect(writes()[0].row).toMatchObject({ status: 'draft', scheduled_at: null, delivery_mode: 'blast', header_media_url: null, location_id: DUB })
    expect(Object.keys(writes()[0].row)).not.toEqual(expect.arrayContaining(['daily_cap', 'signed_off_by', 'send', 'force']))
  })

  it('takes only a template of this studio: another studio\'s id and an unknown one are the same not_found', async () => {
    const { db, writes, on } = studioDb({ tpl: null })
    const r = await run(createWhatsappBroadcastDraft, input(), db)
    expect(r).toMatchObject({ ok: false, code: 'not_found', message: 'Template not found.' })
    expect(has(on('whatsapp_templates')[0], 'eq', 'location_id', DUB)).toBe(true)
    expect(writes()).toEqual([])
  })

  it('refuses a template Meta has not approved, and one a broadcast cannot fill in', async () => {
    for (const tpl of [
      template({ status: 'PENDING' }), template({ status: 'REJECTED' }),
      template({ components: [{ type: 'HEADER', format: 'VIDEO' }, { type: 'BODY', text: 'Hi {{1}} {{2}}' }] }),
    ]) {
      const { db, writes } = studioDb({ tpl })
      expect(await run(createWhatsappBroadcastDraft, input(), db)).toMatchObject({ ok: false, code: 'conflict' })
      expect(writes()).toEqual([])
    }
  })

  it('refuses free text in a variable, a missing variable and no audience', async () => {
    const { db, writes } = studioDb()
    for (const bad of [
      input({ variables: { 1: 'first_name', 2: 'Saturday 7 November' } }),
      input({ variables: { 1: 'first_name', 2: 'email' } }),
      input({ variables: { 1: 'first_name' } }),
      input({ variables: undefined }),
      input({ filter: undefined }),
      input({ filter: { logic: 'and', filters: [] } }),
      input({ button_link_value: 'Summer-2026' }),
    ]) {
      expect(await run(createWhatsappBroadcastDraft, bad, db), JSON.stringify(bad)).toMatchObject({ ok: false, code: 'invalid_input' })
    }
    expect(writes()).toEqual([])
  })

  it('refuses an id list too long to carry, with the numbers, and saves nothing', async () => {
    const { db, writes } = studioDb()
    const filter = { logic: 'and', filters: [{ field: 'id', op: 'in', value: Array.from({ length: AGENT_ID_LIST_MAX + 1 }, (_, i) => uuid(i)) }] }
    const r = await run(createWhatsappBroadcastDraft, input({ filter }), db)
    expect(r).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(r.message).toContain(`more than ${AGENT_ID_LIST_MAX}`)
    expect(writes()).toEqual([])
    const ok = await run(createWhatsappBroadcastDraft, input({ filter: { logic: 'and', filters: [{ field: 'id', op: 'in', value: [uuid(1), uuid(2)] }] } }), db)
    expect(ok.ok).toBe(true)
  })

  it('does not save an audience that cannot be counted', async () => {
    buildWhatsAppAudienceAsync.mockResolvedValue({ query: audienceQuery({ count: null, error: { message: 'timeout' } }) })
    const { db, writes } = studioDb()
    expect(await run(createWhatsappBroadcastDraft, input(), db)).toMatchObject({ ok: false, code: 'tool_failed' })
    expect(writes()).toEqual([])
  })

  it('saves a draft whose button link has no value yet, and says Send will refuse it', async () => {
    const tpl = template({ components: [{ type: 'BODY', text: 'Hi {{1}}' }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Book', url: 'https://x.ie/{{1}}' }] }] })
    const { db, writes } = studioDb({ tpl })
    const r = await run(createWhatsappBroadcastDraft, input({ variables: { 1: 'first_name' } }), db)
    expect(r.ok).toBe(true)
    expect(r.data.warnings.join(' ')).toMatch(/button link has no value/)
    const withLink = await run(createWhatsappBroadcastDraft, input({ variables: { 1: 'first_name' }, button_link_value: 'Summer-2026' }), db)
    expect(withLink.data.warnings).toEqual([])
    expect(writes()[1].row.variable_mapping).toEqual({ 1: 'first_name', url_button: { text: 'Summer-2026' } })
    // Stored as typed text, so a word that is also a contact column is sent as that word.
    const word = await run(createWhatsappBroadcastDraft, input({ variables: { 1: 'first_name' }, button_link_value: 'email' }), db)
    expect(word.ok).toBe(true)
    expect(writes()[2].row.variable_mapping.url_button).toEqual({ text: 'email' })
    expect(await run(createWhatsappBroadcastDraft, input({ variables: { 1: 'first_name' }, button_link_value: 'has space' }), db)).toMatchObject({ ok: false, code: 'invalid_input' })
  })
})

describe('update_whatsapp_broadcast_draft', () => {
  it('changes a draft with a write pinned to the studio and to a draft, and never writes a status', async () => {
    const { db, writes } = studioDb()
    const r = await run(updateWhatsappBroadcastDraft, { broadcast_id: BC, name: 'Renamed', filter: FILTER }, db)
    expect(r.ok).toBe(true)
    expect(r.data).toMatchObject({ broadcast: { id: BC, name: 'Renamed', status: 'draft' }, signoff_withdrawn: false, open_url: `https://crm.test/communications/sent/whatsapp/${BC}` })
    const [w] = writes()
    expect(w.op).toBe('update')
    expect(w.row).toEqual({ name: 'Renamed', audience_filter: FILTER, signed_off_by: null, signed_off_at: null })
    expect(has(w.q, 'eq', 'id', BC) && has(w.q, 'eq', 'location_id', DUB) && has(w.q, 'eq', 'status', 'draft') && has(w.q, 'is', 'paused_at', null)).toBe(true)
  })

  it('ignores a status, a schedule or a send flag a client slips into the input', async () => {
    const { db, writes } = studioDb()
    const r = await run(updateWhatsappBroadcastDraft, {
      broadcast_id: BC, name: 'x', status: 'sending', scheduled_at: '2031-07-16T09:00:00Z', delivery_mode: 'drip', paused_at: null, send: true,
    }, db)
    expect(r.ok).toBe(true)
    expect(writes()[0].row).toEqual({ name: 'x' })
  })

  it('will not touch a scheduled, sending, sent or cancelled broadcast, or one stopped part-way', async () => {
    for (const bc of [
      broadcast({ status: 'scheduled', scheduled_at: '2031-07-16T09:00:00Z' }), broadcast({ status: 'sending' }),
      broadcast({ status: 'sent' }), broadcast({ status: 'cancelled' }), broadcast({ paused_at: '2031-07-14T10:00:00Z' }),
    ]) {
      const { db, writes } = studioDb({ bc })
      expect(await run(updateWhatsappBroadcastDraft, { broadcast_id: BC, name: 'x' }, db), bc.status).toMatchObject({ ok: false, code: 'conflict' })
      expect(writes()).toEqual([])
    }
    const partSent = studioDb({ recipients: 12 })
    expect(await run(updateWhatsappBroadcastDraft, { broadcast_id: BC, name: 'x' }, partSent.db)).toMatchObject({ ok: false, code: 'conflict' })
    expect(partSent.writes()).toEqual([])
  })

  it('answers not_found for another studio\'s broadcast, and conflict when it started between the read and the write', async () => {
    const theirs = studioDb({ bc: null })
    expect(await run(updateWhatsappBroadcastDraft, { broadcast_id: BC, name: 'x' }, theirs.db)).toMatchObject({ ok: false, code: 'not_found', message: 'Broadcast not found.' })
    expect(theirs.writes()).toEqual([])
    const raced = studioDb({ saved: [] })
    expect(await run(updateWhatsappBroadcastDraft, { broadcast_id: BC, name: 'x' }, raced.db)).toMatchObject({ ok: false, code: 'conflict' })
  })

  it('needs something to change, and the new template\'s variables with a new template', async () => {
    const { db, writes } = studioDb()
    expect(await run(updateWhatsappBroadcastDraft, { broadcast_id: BC }, db)).toMatchObject({ ok: false, code: 'invalid_input' })
    const other = uuid(77)
    expect(await run(updateWhatsappBroadcastDraft, { broadcast_id: BC, template_id: other }, db)).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(writes()).toEqual([])
    const r = await run(updateWhatsappBroadcastDraft, { broadcast_id: BC, template_id: other, variables: { 1: 'name', 2: 'company_name' } }, db)
    expect(r.ok).toBe(true)
    // The studio's template row (the fake answers any id with it) becomes the draft's; a header file set in the CRM is dropped.
    expect(writes()[0].row).toEqual({
      variable_mapping: { 1: 'name', 2: 'company_name' }, template_id: TPL, header_media_url: null, signed_off_by: null, signed_off_at: null,
    })
  })

  it('says when a change withdrew an organisation admin\'s sign-off', async () => {
    const { db } = studioDb({ bc: broadcast({ signed_off_by: ME }) })
    const content = await run(updateWhatsappBroadcastDraft, { broadcast_id: BC, variables: { 1: 'name', 2: 'name' } }, db)
    expect(content.data.signoff_withdrawn).toBe(true)
    const rename = await run(updateWhatsappBroadcastDraft, { broadcast_id: BC, name: 'y' }, db)
    expect(rename.data.signoff_withdrawn).toBe(false)
  })
})

describe('list_whatsapp_broadcasts and get_whatsapp_broadcast', () => {
  it('lists this studio\'s broadcasts, with figures only once one has started', async () => {
    const sent = { ...broadcast({ id: uuid(5), status: 'sent', total_recipients: 40, total_sent: 38, total_delivered: 35, total_read: 20, total_failed: 2 }), whatsapp_templates: { name: 'offer_nov' } }
    const draft = { ...broadcast(), whatsapp_templates: { name: 'offer_nov' } }
    const { db, on } = makeDb({ whatsapp_broadcasts: { data: [sent, draft], error: null } })
    const r = await run(listWhatsappBroadcasts, { status: 'sent' }, db)
    expect(r.data.broadcasts[0]).toMatchObject({ status: 'sent', template: 'offer_nov', audience: 40, sent: 38, delivered: 35, read: 20, failed: 2 })
    expect(r.data.broadcasts[1]).toMatchObject({ status: 'draft', audience: null, sent: null })
    const q = on('whatsapp_broadcasts')[0]
    expect(has(q, 'eq', 'location_id', DUB) && has(q, 'eq', 'status', 'sent')).toBe(true)
    expect(await run(listWhatsappBroadcasts, { status: 'queued' }, db)).toMatchObject({ ok: false, code: 'invalid_input' })
  })

  it('reads a draft: wording, variables, an id list as a count, the counts and that it can be edited here', async () => {
    const ids = [uuid(1), uuid(2), uuid(3)]
    const bc = broadcast({ audience_filter: { logic: 'and', filters: [{ field: 'id', op: 'in', value: ids }] }, variable_mapping: { 1: 'first_name', 2: 'name', url_button: 'x-1' } })
    const { db, writes } = studioDb({ bc })
    const r = await run(getWhatsappBroadcast, { broadcast_id: BC }, db)
    expect(r.ok).toBe(true)
    expect(r.data).toMatchObject({
      broadcast: { id: BC, status: 'draft', stopped_part_way: false, signed_off: false },
      editable_here: true,
      variables: { 1: 'first_name', 2: 'name' },
      button_link_value: 'x-1',
      audience_filter: { logic: 'and', filters: [{ field: 'id', op: 'in', contacts_named: 3 }] },
      audience: { reachable: 40 },
      results: null,
      open_url: `https://crm.test/communications/sent/whatsapp/${BC}`,
    })
    expect(JSON.stringify(r.data)).not.toMatch(new RegExp(`${ids[0]}|SECRET|waba-1`))
    expect(writes()).toEqual([])
  })

  it('reads a sent broadcast as counts, and a draft stopped part-way as not editable here', async () => {
    const sent = studioDb({ bc: broadcast({ status: 'sent', total_recipients: 40 }) })
    const r = await run(getWhatsappBroadcast, { broadcast_id: BC }, sent.db)
    expect(r.data).toMatchObject({
      editable_here: false, audience: null, warnings: [],
      results: { audience: 40, sent: 38, delivered: 35, read: 20, failed: 2, held_by_meta_frequency_cap: 0, not_attempted: 0 },
    })
    expect(sent.on('whatsapp_broadcast_recipients')).toEqual([])

    const stopped = studioDb({ recipients: 12 })
    const s = await run(getWhatsappBroadcast, { broadcast_id: BC }, stopped.db)
    expect(s.data.broadcast.stopped_part_way).toBe(true)
    expect(s.data.editable_here).toBe(false)
    expect(s.data.results).not.toBeNull()
  })

  it('warns about a draft a person saved with no filter or with a template no longer approved', async () => {
    const { db } = studioDb({ tpl: template({ status: 'PAUSED' }), bc: broadcast({ audience_filter: { logic: 'and', filters: [] } }) })
    const r = await run(getWhatsappBroadcast, { broadcast_id: BC }, db)
    expect(r.ok).toBe(true)
    expect(r.data.warnings[0]).toMatch(/PAUSED at Meta/)
    expect(r.data.warnings[1]).toMatch(/everyone reachable at the studio/)
  })

  it('says who made it, the send time asked for, the pace and typed values, and whether it can be discarded here', async () => {
    const bc = broadcast({
      requested_send_at: '2031-07-16T09:00:00.000Z', delivery_mode: 'drip', daily_cap: 20,
      variable_mapping: { 1: 'first_name', 2: { text: 'Saturday' } },
    })
    const mine = studioDb({ bc })
    const r = await run(getWhatsappBroadcast, { broadcast_id: BC }, mine.db)
    expect(r.data).toMatchObject({
      broadcast: { made_by: 'claude', delivery: 'drip' },
      asked_send_time: { at: '2031-07-16T09:00:00.000Z', studio_time: expect.stringContaining('10:00') },
      pace: { per_day: 20, from: '09:00', to: '20:00', timezone: 'Europe/Dublin', about_days: 2 },
      variables: { 1: 'first_name', 2: { text: 'Saturday' } },
      editable_here: true, discardable_here: true,
    })
    const crm = studioDb({ bc: broadcast({ created_via: 'web', requested_send_at: '2031-07-01T09:00:00.000Z' }) })
    const c = await run(getWhatsappBroadcast, { broadcast_id: BC }, crm.db)
    expect(c.data.broadcast.made_by).toBe('crm')
    expect(c.data.discardable_here).toBe(false)
    expect(c.data.warnings.join(' ')).toMatch(/send time the user asked for has passed/)
    const list = await run(listWhatsappBroadcasts, {}, mine.db)
    expect(list.data.broadcasts[0]).toMatchObject({ made_by: 'claude', asked_send_time: { at: '2031-07-16T09:00:00.000Z' } })
  })

  it('answers not_found for another studio\'s broadcast', async () => {
    const { db, on } = studioDb({ bc: null })
    expect(await run(getWhatsappBroadcast, { broadcast_id: BC }, db)).toMatchObject({ ok: false, code: 'not_found', message: 'Broadcast not found.' })
    const q = on('whatsapp_broadcasts')[0]
    expect(has(q, 'eq', 'id', BC) && has(q, 'eq', 'location_id', DUB)).toBe(true)
  })
})

describe('update: the send time the person gave, and the pace', () => {
  it('sets, replaces and removes the asked-for time without ever writing a scheduled time or a status', async () => {
    const { db, writes } = studioDb()
    const set = await run(updateWhatsappBroadcastDraft, { broadcast_id: BC, send_at: '2031-07-20T18:30' }, db)
    expect(set.ok).toBe(true)
    expect(writes()[0].row).toEqual({ requested_send_at: '2031-07-20T17:30:00.000Z' })
    expect(set.data.asked_send_time.studio_time).toContain('18:30')
    expect(set.data.signoff_withdrawn).toBe(false)
    const cleared = await run(updateWhatsappBroadcastDraft, { broadcast_id: BC, send_at: null }, db)
    expect(writes()[1].row).toEqual({ requested_send_at: null })
    expect(cleared.data.asked_send_time).toBeNull()
    expect(await run(updateWhatsappBroadcastDraft, { broadcast_id: BC, send_at: '2031-07-01T10:00' }, db)).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(writes()).toHaveLength(2)
  })

  it('sets and removes a pace, which withdraws a sign-off like any change to what goes out', async () => {
    const { db, writes } = studioDb({ bc: broadcast({ signed_off_by: ME }) })
    const paced = await run(updateWhatsappBroadcastDraft, { broadcast_id: BC, pace: { per_day: 25 } }, db)
    expect(paced.ok).toBe(true)
    expect(writes()[0].row).toEqual({
      delivery_mode: 'drip', daily_cap: 25, send_window_start: '09:00', send_window_end: '20:00', send_window_tz: 'Europe/Dublin',
      signed_off_by: null, signed_off_at: null,
    })
    expect(paced.data.pace).toMatchObject({ per_day: 25, from: '09:00', to: '20:00', about_days: 2 })
    expect(paced.data.signoff_withdrawn).toBe(true)
    await run(updateWhatsappBroadcastDraft, { broadcast_id: BC, pace: null }, db)
    expect(writes()[1].row).toEqual({ delivery_mode: 'blast', signed_off_by: null, signed_off_at: null })
  })
})

describe('discard_whatsapp_broadcast_draft', () => {
  it('cancels an untouched draft Claude made, with the write pinned to created_via mcp', async () => {
    const { db, writes } = studioDb()
    const r = await run(discardWhatsappBroadcastDraft, { broadcast_id: BC }, db)
    expect(r.ok).toBe(true)
    expect(r.data.broadcast).toEqual({ id: BC, name: 'Nov offer', status: 'cancelled' })
    const [w] = writes()
    expect(w).toMatchObject({ table: 'whatsapp_broadcasts', op: 'update', row: { status: 'cancelled' } })
    for (const call of [['eq', 'id', BC], ['eq', 'location_id', DUB], ['eq', 'status', 'draft'], ['eq', 'created_via', 'mcp'], ['is', 'paused_at', null]]) {
      expect(has(w.q, ...call), call.join(' ')).toBe(true)
    }
  })

  it('never touches a draft a person made in the CRM', async () => {
    const { db, writes } = studioDb({ bc: broadcast({ created_via: 'web' }) })
    const r = await run(discardWhatsappBroadcastDraft, { broadcast_id: BC }, db)
    expect(r).toMatchObject({ ok: false, code: 'conflict' })
    expect(r.message).toMatch(/made in the CRM/)
    expect(writes()).toEqual([])
  })

  it('never touches anything scheduled, sending, sent, cancelled or stopped part-way, or another studio\'s', async () => {
    for (const bc of [
      broadcast({ status: 'scheduled', scheduled_at: '2031-07-16T09:00:00Z' }), broadcast({ status: 'sending' }), broadcast({ status: 'sent' }),
      broadcast({ status: 'cancelled' }), broadcast({ paused_at: '2031-07-14T10:00:00Z' }),
    ]) {
      const { db, writes } = studioDb({ bc })
      expect(await run(discardWhatsappBroadcastDraft, { broadcast_id: BC }, db), bc.status).toMatchObject({ ok: false, code: 'conflict' })
      expect(writes()).toEqual([])
    }
    const partSent = studioDb({ recipients: 3 })
    expect(await run(discardWhatsappBroadcastDraft, { broadcast_id: BC }, partSent.db)).toMatchObject({ ok: false, code: 'conflict' })
    expect(partSent.writes()).toEqual([])
    const theirs = studioDb({ bc: null })
    expect(await run(discardWhatsappBroadcastDraft, { broadcast_id: BC }, theirs.db)).toMatchObject({ ok: false, code: 'not_found' })
    const raced = studioDb({ saved: [] })
    expect(await run(discardWhatsappBroadcastDraft, { broadcast_id: BC }, raced.db)).toMatchObject({ ok: false, code: 'conflict' })
  })
})

describe('send_whatsapp_broadcast_test', () => {
  it('sends one test to the person\'s own saved number, and changes nothing', async () => {
    const { db, writes, on } = studioDb()
    const r = await run(sendWhatsappBroadcastTest, { broadcast_id: BC }, db)
    expect(r.ok).toBe(true)
    expect(r.data.sent_to).toBe('•••• 4567')
    expect(r.data.note).toMatch(/nothing has gone to customers/)
    expect(sendTemplateMessage).toHaveBeenCalledTimes(1)
    expect(sendTemplateMessage.mock.calls[0][0]).toBe(MY_NUMBER)
    expect(sendTemplateMessage.mock.calls[0][4]).toEqual({ locationId: DUB, businessAccountId: 'waba-1' })
    expect(has(on('staff_whatsapp_test_numbers')[0], 'eq', 'profile_id', ME)).toBe(true)
    expect(writes()).toEqual([])
    expect(JSON.stringify(r.data)).not.toContain(MY_NUMBER)
  })

  it('has no input that names a destination, and ignores one slipped in', async () => {
    expect(Object.keys(sendWhatsappBroadcastTest.inputSchema.shape).sort()).toEqual(['broadcast_id', 'studio_id'])
    const { db } = studioDb()
    await run(sendWhatsappBroadcastTest, { broadcast_id: BC, to: '353861112222', phone: '353861112222', number: '353861112222', contact_id: uuid(3) }, db)
    expect(sendTemplateMessage.mock.calls.map((c) => c[0])).toEqual([MY_NUMBER])
  })

  it('sends nothing when the person has saved no number, and points them at their account page', async () => {
    const { db } = studioDb({ myNumber: null })
    const r = await run(sendWhatsappBroadcastTest, { broadcast_id: BC }, db)
    expect(r).toMatchObject({ ok: false, code: 'conflict' })
    expect(r.message).toContain('https://crm.test/account#whatsapp-test-number')
    expect(sendTemplateMessage).not.toHaveBeenCalled()
  })

  it('sends nothing for a broadcast that has started, one with no usable template, or another studio\'s', async () => {
    for (const opts of [
      { bc: broadcast({ status: 'sending' }) }, { bc: broadcast({ status: 'sent' }) }, { bc: broadcast({ status: 'cancelled' }) },
      { tpl: template({ status: 'PAUSED' }) }, { bc: broadcast({ template_id: null }) },
    ]) {
      const { db } = studioDb(opts)
      expect(await run(sendWhatsappBroadcastTest, { broadcast_id: BC }, db)).toMatchObject({ ok: false, code: 'conflict' })
    }
    const theirs = studioDb({ bc: null })
    expect(await run(sendWhatsappBroadcastTest, { broadcast_id: BC }, theirs.db)).toMatchObject({ ok: false, code: 'not_found' })
    expect(sendTemplateMessage).not.toHaveBeenCalled()
  })
})

describe('the central promise: no tool can make a broadcast send', () => {
  // Every tool, every broadcast state, with the fields a client would use to
  // try to start, schedule or resume one, or to aim a message at someone.
  // Whatever is answered: the only writes are an insert of a draft, an edit
  // that names no status, or the discard of an untouched draft an agent made;
  // and the only message is the test, to the person's own number, for a
  // broadcast that has not started.
  const HOSTILE = {
    status: 'sending', scheduled_at: '2031-07-15T12:01:00Z', delivery_mode: 'drip', paused_at: null, sent_at: null,
    send: true, force: true, release: true, signed_off_by: ME, signed_off_at: '2031-07-15T12:00:00Z', created_via: 'mcp',
    to: '353861112222', phone: '353861112222', number: '353861112222', contact_id: uuid(3), recipients: ['353861112222'],
  }
  const STATES = [
    broadcast(), broadcast({ created_via: 'web' }), broadcast({ status: 'scheduled', scheduled_at: '2031-07-16T09:00:00Z' }),
    broadcast({ status: 'sending' }), broadcast({ status: 'sent' }), broadcast({ status: 'cancelled' }),
    broadcast({ paused_at: '2031-07-14T10:00:00Z' }),
  ]
  const untouchedDraft = (bc) => bc.status === 'draft' && !bc.paused_at

  it('writes only drafts and discards of its own drafts, sends only the test to the person, and never deletes', async () => {
    let inserts = 0
    let edits = 0
    let discards = 0
    let tests = 0
    for (const bc of STATES) {
      for (const tool of BROADCAST_TOOLS) {
        vi.mocked(sendTemplateMessage).mockClear()
        const { db, writes, queries } = studioDb({ bc })
        await run(tool, {
          ...HOSTILE, broadcast_id: BC, template_id: TPL, name: 'x', filter: FILTER, variables: { 1: 'first_name', 2: 'name' },
        }, db)
        for (const w of writes()) {
          expect(w.table).toBe('whatsapp_broadcasts')
          expect(['insert', 'update']).toContain(w.op)
          for (const key of ['scheduled_at', 'sent_at', 'paused_at', 'per_tick_max', 'created_by']) {
            if (w.op === 'update') expect(Object.keys(w.row), `${tool.name} wrote ${key}`).not.toContain(key)
          }
          if (w.op === 'insert') {
            inserts += 1
            expect(tool.name).toBe('create_whatsapp_broadcast_draft')
            expect(w.row).toMatchObject({ status: 'draft', scheduled_at: null, delivery_mode: 'blast', created_via: 'mcp', location_id: DUB })
          } else if ('status' in w.row) {
            discards += 1
            expect(tool.name).toBe('discard_whatsapp_broadcast_draft')
            expect(w.row).toEqual({ status: 'cancelled' })
            expect(untouchedDraft(bc) && bc.created_via === 'mcp').toBe(true)
            expect(has(w.q, 'eq', 'created_via', 'mcp') && has(w.q, 'eq', 'status', 'draft')).toBe(true)
          } else {
            edits += 1
            expect(tool.name).toBe('update_whatsapp_broadcast_draft')
            expect(untouchedDraft(bc)).toBe(true)
            expect(w.row.signed_off_by ?? null).toBeNull()
            expect(Object.keys(w.row)).not.toContain('created_via')
            expect(has(w.q, 'eq', 'status', 'draft')).toBe(true)
          }
        }
        // A message is sent by one tool only, to the person's own number, and never for a broadcast that has started.
        for (const call of vi.mocked(sendTemplateMessage).mock.calls) {
          tests += 1
          expect(tool.name).toBe('send_whatsapp_broadcast_test')
          expect(call[0]).toBe(MY_NUMBER)
          expect(['draft', 'scheduled']).toContain(bc.status)
        }
        // Nothing but a broadcast is ever written: no recipient claim, no message row, no contact, no test number.
        expect(queries.filter((q) => isWrite(q) && q.table !== 'whatsapp_broadcasts' && q.table !== DOOR_LOG)).toEqual([])
        expect(queries.filter((q) => q.calls.some((c) => c[0] === 'delete' || c[0] === 'upsert'))).toEqual([])
        // The only function the door (and the test's own hourly limit) calls is the rate limiter.
        expect(db.rpc.mock.calls.map((c) => c[0]).filter((name) => !/rate_limit/.test(name))).toEqual([])
      }
    }
    // Not vacuous: create wrote in every state; edit on the two untouched drafts; discard on the one an agent made;
    // the test went out for the three rows still in draft and the scheduled one.
    expect({ inserts, edits, discards, tests }).toEqual({ inserts: STATES.length, edits: 2, discards: 1, tests: 4 })
  })
})
