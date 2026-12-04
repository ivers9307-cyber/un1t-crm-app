// MCPWABROADCAST.1 — the one place an agent's WhatsApp broadcast access lives.
// What it may WRITE is pinned from its source in
// tests/whatsapp-broadcasts-for-agents-guard.test.js; here: what a draft may
// hold (template, variables, audience) and what the two writes send.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/whatsapp', () => ({
  computeWhatsAppReachabilitySummary: vi.fn(),
  buildWhatsAppAudienceAsync: vi.fn(),
  renderTemplateBody: vi.fn(() => 'Hi Sam'),
  broadcastQualityBlockError: vi.fn((q) => (q === 'RED' ? 'quality RED' : null)),
}))
vi.mock('@/lib/whatsapp-config', () => ({ getLocationNumberForWaba: vi.fn() }))
vi.mock('@/lib/whatsapp-budget', async (importActual) => ({ ...(await importActual()), getSendBudget: vi.fn() }))
vi.mock('@/lib/frequency-cap', async (importActual) => ({ ...(await importActual()), getLocationFrequencyCap: vi.fn() }))
vi.mock('@/lib/whatsapp-blast-signoff', async (importActual) => ({ ...(await importActual()), readSignoffLocation: vi.fn() }))
vi.mock('@/lib/location-branding', () => ({ getLocationBranding: vi.fn(async () => ({ companyName: 'UN1T', locationName: 'Dublin' })) }))

import {
  AGENT_ID_LIST_MAX, AGENT_VARIABLE_FIELDS, BroadcastDraftProblem,
  templateBlock, templateVariableKeys, describeTemplate, buildAgentMapping, changedAgentMapping, withLinkValue,
  linkValueProblem, agentAudienceFilter, describeAudienceFilter, audienceIsEveryone, splitMapping, paceColumns, paceOf,
  discardBroadcastDraftForAgent,
  whatsappAudienceCountsForAgent, whatsappAudienceSampleForAgent, sendingNumberForAgent, sendWarningsForAgent,
  createBroadcastDraftForAgent, saveBroadcastDraftForAgent, draftEditBlock, usableTemplateForAgent,
} from './whatsapp-broadcasts-for-agents.js'
import { MAX_UUIDS_PER_URL } from '@/lib/audience-filter'
import { computeWhatsAppReachabilitySummary, buildWhatsAppAudienceAsync } from '@/lib/whatsapp'
import { getLocationNumberForWaba } from '@/lib/whatsapp-config'
import { getSendBudget } from '@/lib/whatsapp-budget'
import { getLocationFrequencyCap } from '@/lib/frequency-cap'
import { readSignoffLocation } from '@/lib/whatsapp-blast-signoff'

const LOC = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a01'
const OTHER = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a02'
const TPL = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1e01'
const BC = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1f01'
const uuid = (n) => `0b6d5d8e-6f0c-4a49-9a8e-${String(n).padStart(12, '0')}`
const FILTER = { logic: 'and', filters: [{ field: 'pipeline_stage_slug', op: 'eq', value: 'lead' }] }

const template = (over = {}) => ({
  id: TPL, location_id: LOC, name: 'offer_nov', language: 'en', category: 'MARKETING', status: 'APPROVED',
  components: [
    { type: 'BODY', text: 'Hi {{1}}, {{2}} has an offer.' },
    { type: 'FOOTER', text: 'Reply STOP to unsubscribe' },
  ],
  header_media_url: null, quality_rating: null, display_group: null, business_account_id: 'waba-1',
  ...over,
})
const withLinkButton = (over = {}) => template({
  components: [
    { type: 'BODY', text: 'Hi {{1}}' },
    { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Book', url: 'https://x.ie/{{1}}' }] },
  ],
  ...over,
})

/** Records every call on every chain; answers from `answer(table, calls)`. */
function makeDb(answer = () => ({ data: [], error: null })) {
  const queries = []
  const db = {
    from: (table) => {
      const q = { table, calls: [] }
      queries.push(q)
      const b = {}
      for (const m of ['select', 'insert', 'update', 'eq', 'is', 'in', 'order', 'limit']) b[m] = (...a) => { q.calls.push([m, ...a]); return b }
      b.single = async () => answer(table, q.calls)
      b.maybeSingle = async () => answer(table, q.calls)
      b.then = (res, rej) => Promise.resolve(answer(table, q.calls)).then(res, rej)
      return b
    },
  }
  return { db, queries }
}
const has = (q, ...call) => q.calls.some((c) => JSON.stringify(c) === JSON.stringify(call))
const problemOf = (fn) => { try { fn() } catch (e) { return e } return null }

/** A thenable audience query that records its refinements. */
function audienceQuery(result) {
  const calls = []
  const q = {}
  for (const m of ['gte', 'order', 'range']) q[m] = (...a) => { calls.push([m, ...a]); return q }
  q.then = (res, rej) => Promise.resolve(result).then(res, rej)
  q.calls = calls
  return q
}

beforeEach(() => {
  vi.clearAllMocks()
  getLocationFrequencyCap.mockResolvedValue({ enabled: false, minHoursBetween: 24 })
  readSignoffLocation.mockResolvedValue({ id: LOC, name: 'Dublin', organization_id: 'org-1', timezone: 'Europe/Dublin', settings: {} })
})

describe('which templates a draft may use', () => {
  it('takes an approved template and refuses every other status, naming it', () => {
    expect(templateBlock(template())).toBeNull()
    for (const status of ['PENDING', 'REJECTED', 'PAUSED', 'draft', 'DISABLED']) {
      expect(templateBlock(template({ status })), status).toMatch(new RegExp(`${status} at Meta, not APPROVED`))
    }
  })

  it('refuses what a broadcast cannot fill in: a header variable, a header with no file, a code button, a login code', () => {
    expect(templateBlock(template({ components: [{ type: 'HEADER', format: 'TEXT', text: 'Hi {{1}}' }, { type: 'BODY', text: 'x' }] }))).toMatch(/header has a variable/)
    expect(templateBlock(template({ components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'x' }] }))).toMatch(/no stored file/)
    expect(templateBlock(template({ header_media_url: 'https://cdn/x.jpg', components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'x' }] }))).toBeNull()
    expect(templateBlock(template({ components: [{ type: 'BODY', text: 'x' }, { type: 'BUTTONS', buttons: [{ type: 'COPY_CODE', text: 'Copy' }] }] }))).toMatch(/code button/)
    expect(templateBlock(template({ category: 'AUTHENTICATION' }))).toMatch(/login-code/)
  })

  it('answers the same not_found for another studio\'s template and an unknown one, and reads by studio', async () => {
    const { db, queries } = makeDb(() => ({ data: null, error: null }))
    await expect(usableTemplateForAgent(db, LOC, TPL)).rejects.toMatchObject({ code: 'not_found', message: 'Template not found.' })
    expect(has(queries[0], 'eq', 'location_id', LOC)).toBe(true)
    expect(has(queries[0], 'eq', 'id', TPL)).toBe(true)
  })

  it('refuses an unapproved template of this studio as a conflict', async () => {
    const { db } = makeDb(() => ({ data: template({ status: 'PENDING' }), error: null }))
    await expect(usableTemplateForAgent(db, LOC, TPL)).rejects.toMatchObject({ code: 'conflict' })
  })

  it('describes a template: text, variables, the button that needs a link value, and why it is not usable', () => {
    const d = describeTemplate(withLinkButton({ status: 'PENDING' }))
    expect(d.body).toBe('Hi {{1}}')
    expect(d.variables).toEqual([{ key: '1', fills_itself: false }])
    expect(d.buttons).toEqual([{ type: 'URL', text: 'Book', url: 'https://x.ie/{{1}}', needs_link_value: true }])
    expect(d.usable).toBe(false)
    expect(d.not_usable_because).toMatch(/PENDING/)
    expect(d).not.toHaveProperty('business_account_id')
  })
})

describe('what a variable may hold', () => {
  it('maps every positional variable to one of the four contact fields', () => {
    expect(templateVariableKeys(template())).toEqual({ named: false, keys: ['1', '2'] })
    const { mapping, linkValueMissing } = buildAgentMapping(template(), { variables: { 1: 'first_name', 2: 'location_name' } })
    expect(mapping).toEqual({ 1: 'first_name', 2: 'location_name' })
    expect(linkValueMissing).toBe(false)
  })

  it('refuses a missing variable, an unknown one, and a bare word that is not one of the fields', () => {
    expect(problemOf(() => buildAgentMapping(template(), { variables: { 1: 'first_name' } }))).toMatchObject({ code: 'invalid_input', message: expect.stringContaining('{{2}} needs a value') })
    expect(problemOf(() => buildAgentMapping(template(), { variables: { 1: 'first_name', 2: 'name', 3: 'name' } }))).toMatchObject({ message: expect.stringContaining('no variable {{3}}') })
    // A bare string is a FIELD name, and only the four are allowed: anything
    // else would be read as a contact column by the send path.
    for (const text of ['Saturday 7 Nov', 'email', 'phone', 'pay_amount', 'glofox_member_id', 'pipeline_stage']) {
      expect(problemOf(() => buildAgentMapping(template(), { variables: { 1: 'first_name', 2: text } })), text)
        .toMatchObject({ code: 'invalid_input', message: expect.stringContaining('A bare word would be read as a contact column') })
    }
    for (const bad of [5, true, [], { field: 'email' }, { text: 5 }]) {
      expect(problemOf(() => buildAgentMapping(template(), { variables: { 1: 'first_name', 2: bad } })), JSON.stringify(bad)).toMatchObject({ code: 'invalid_input' })
    }
    expect(AGENT_VARIABLE_FIELDS).toEqual(['first_name', 'name', 'location_name', 'company_name'])
  })

  it('takes typed text as { text }: stored as typed, so a word like email is sent as that word', () => {
    const { mapping } = buildAgentMapping(template(), { variables: { 1: 'first_name', 2: { text: 'Saturday 7 December' } } })
    expect(mapping).toEqual({ 1: 'first_name', 2: { text: 'Saturday 7 December' } })
    expect(buildAgentMapping(template(), { variables: { 1: { text: 'email' }, 2: { text: 'tomorrow' } } }).mapping)
      .toEqual({ 1: { text: 'email' }, 2: { text: 'tomorrow' } })
    // Extra keys on the object are not stored.
    expect(buildAgentMapping(template(), { variables: { 1: 'name', 2: { text: 'x', field: 'email' } } }).mapping[2]).toEqual({ text: 'x' })
  })

  it('refuses typed text WhatsApp would reject: blank, over 200 characters, a new line, a tab, four spaces', () => {
    for (const text of ['   ', 'x'.repeat(201), 'two\nlines', 'a\tb', 'a    b']) {
      expect(problemOf(() => buildAgentMapping(template(), { variables: { 1: 'first_name', 2: { text } } })), JSON.stringify(text))
        .toMatchObject({ code: 'invalid_input', message: expect.stringContaining('Variable {{2}}:') })
    }
  })

  it('lets a named variable that is a field fill itself, and asks for the rest', () => {
    const named = template({ components: [{ type: 'BODY', text: 'Hi {{first_name}}, about {{offer}}' }] })
    expect(templateVariableKeys(named)).toEqual({ named: true, keys: ['first_name', 'offer'] })
    expect(problemOf(() => buildAgentMapping(named, {}))).toMatchObject({ message: expect.stringContaining('{{offer}} needs a value') })
    expect(buildAgentMapping(named, { variables: { offer: { text: 'Black Friday' } } }).mapping).toEqual({ offer: { text: 'Black Friday' } })
  })

  it('takes a link ending only for a template that has one, stored as typed text', () => {
    expect(buildAgentMapping(withLinkButton(), { variables: { 1: 'first_name' }, linkValue: 'summer2026' }).mapping)
      .toEqual({ 1: 'first_name', url_button: { text: 'summer2026' } })
    expect(buildAgentMapping(withLinkButton(), { variables: { 1: 'first_name' } }).linkValueMissing).toBe(true)
    expect(problemOf(() => buildAgentMapping(template(), { variables: { 1: 'name', 2: 'name' }, linkValue: 'Summer-2026' })))
      .toMatchObject({ message: expect.stringContaining('no button') })
    for (const v of ['has space', 'new\nline', 'x'.repeat(101), 'emoji😀']) expect(linkValueProblem(v), v).toMatch(/no spaces/)
    // Typed storage means a lowercase word is safe: it is never read as a column.
    for (const v of ['email', 'summer2026', 'Summer2026', 'offers?utm=wa', '2026']) expect(linkValueProblem(v), v).toBeNull()
  })

  it('on a change keeps the person\'s own mapping unless variables or the template change', () => {
    const crm = { 1: 'email', url_button: 'summer2026' }
    // Only the link changes: the body mapping a person made in the CRM stays.
    expect(changedAgentMapping(withLinkButton(), crm, { linkValue: 'Winter-2026' }).mapping).toEqual({ 1: 'email', url_button: { text: 'Winter-2026' } })
    expect(changedAgentMapping(withLinkButton(), crm, { linkValue: null })).toEqual({ mapping: { 1: 'email' }, linkValueMissing: true })
    // New variables rebuild the body mapping and keep the link the draft had, as the person stored it.
    expect(changedAgentMapping(withLinkButton(), crm, { variables: { 1: 'first_name' } }).mapping).toEqual({ 1: 'first_name', url_button: 'summer2026' })
    // A new template starts clean: the old link ending does not follow it.
    expect(changedAgentMapping(withLinkButton(), crm, { variables: { 1: 'first_name' }, templateChanged: true }))
      .toEqual({ mapping: { 1: 'first_name' }, linkValueMissing: true })
    expect(withLinkValue(template(), { 1: 'name', url_button: 'old' }, undefined, 'old').mapping).toEqual({ 1: 'name' })
  })

  it('reads a stored mapping back as fields, typed text and the link ending', () => {
    expect(splitMapping({ 1: 'first_name', 2: { text: 'Saturday' }, url_button: { text: 'x-1' } }))
      .toEqual({ variables: { 1: 'first_name', 2: { text: 'Saturday' } }, button_link_value: 'x-1' })
    expect(splitMapping({ 1: 'name', url_button: 'legacy' }).button_link_value).toBe('legacy')
    expect(splitMapping(null)).toEqual({ variables: {}, button_link_value: null })
  })
})

describe('the pace', () => {
  it('is a blast unless a pace is given, and a drip carries its daily cap, window and the studio zone', () => {
    expect(paceColumns(undefined, 'Europe/Dublin')).toEqual({})
    expect(paceColumns(null, 'Europe/Dublin')).toEqual({ delivery_mode: 'blast' })
    expect(paceColumns({ per_day: 150 }, 'Europe/Dublin')).toEqual({
      delivery_mode: 'drip', daily_cap: 150, send_window_start: '09:00', send_window_end: '20:00', send_window_tz: 'Europe/Dublin',
    })
    expect(paceColumns({ per_day: 50, from: '10:00', to: '18:30' }, 'Europe/London')).toMatchObject({ send_window_start: '10:00', send_window_end: '18:30', send_window_tz: 'Europe/London' })
  })

  it('refuses a pace that makes no sense', () => {
    for (const pace of [{ per_day: 0 }, { per_day: 1.5 }, { per_day: 100001 }, { per_day: 10, from: '18:00', to: '09:00' }, { per_day: 10, from: '9am' }, { per_day: 10, from: '10:00', to: '10:00' }]) {
      expect(problemOf(() => paceColumns(pace, 'Europe/Dublin')), JSON.stringify(pace)).toMatchObject({ code: 'invalid_input' })
    }
    expect(() => paceColumns({ per_day: 10 }, null)).toThrow(/timezone/)
  })

  it('reads a row\'s pace back, null for a blast', () => {
    expect(paceOf({ delivery_mode: 'blast', daily_cap: 500 })).toBeNull()
    expect(paceOf({ delivery_mode: 'drip', daily_cap: 150, send_window_start: '09:00:00', send_window_end: '20:00:00', send_window_tz: 'Europe/Dublin' }))
      .toEqual({ per_day: 150, from: '09:00', to: '20:00', timezone: 'Europe/Dublin' })
  })
})

describe('what an audience may be', () => {
  it('needs at least one real row, so everyone is never reached by leaving it empty', () => {
    for (const f of [null, undefined, {}, { logic: 'and', filters: [] }, { filters: [{ field: '', op: '', value: '' }] }]) {
      expect(problemOf(() => agentAudienceFilter(f))).toMatchObject({ code: 'invalid_input', message: expect.stringContaining('at least one filter row') })
    }
    expect(agentAudienceFilter(FILTER)).toEqual(FILTER)
    // Reading a broadcast a person saved with no filter is allowed; writing one is not.
    expect(agentAudienceFilter(null, { allowEveryone: true })).toEqual({ logic: 'and', filters: [] })
    expect(audienceIsEveryone({ filters: [] })).toBe(true)
    expect(audienceIsEveryone(FILTER)).toBe(false)
  })

  it('refuses an invalid filter with the filter\'s own message', () => {
    expect(problemOf(() => agentAudienceFilter({ filters: [{ field: 'nope', op: 'eq', value: 1 }] })))
      .toMatchObject({ code: 'invalid_input', message: expect.stringContaining('Unknown audience field') })
  })

  it('carries an id list only up to what fits the send path\'s request, counted across rows', () => {
    expect(AGENT_ID_LIST_MAX).toBe(MAX_UUIDS_PER_URL)
    const ids = (n, from = 0) => Array.from({ length: n }, (_, i) => uuid(from + i))
    const idFilter = (...lists) => ({ logic: 'and', filters: lists.map((value) => ({ field: 'id', op: 'in', value })) })
    expect(agentAudienceFilter(idFilter(ids(AGENT_ID_LIST_MAX))).filters[0].value).toHaveLength(AGENT_ID_LIST_MAX)
    const tooMany = problemOf(() => agentAudienceFilter(idFilter(ids(AGENT_ID_LIST_MAX + 1))))
    expect(tooMany).toBeInstanceOf(BroadcastDraftProblem)
    expect(tooMany.message).toContain(`names ${AGENT_ID_LIST_MAX + 1} contacts by id`)
    expect(tooMany.message).toContain(`more than ${AGENT_ID_LIST_MAX}`)
    // The 1,600-id list that hung the count on 30 Nov 2026.
    expect(problemOf(() => agentAudienceFilter(idFilter(ids(1600))))).toMatchObject({ code: 'invalid_input' })
    // Two rows share one request.
    expect(problemOf(() => agentAudienceFilter(idFilter(ids(150), ids(150, 1000))))).toMatchObject({ code: 'invalid_input' })
    // The same ids twice are counted once.
    expect(() => agentAudienceFilter(idFilter(ids(150), ids(150)))).not.toThrow()
  })

  it('refuses an id list that holds something that is not a contact id', () => {
    for (const value of [['abc'], [123], ['a,b)'], 'not-a-list']) {
      expect(problemOf(() => agentAudienceFilter({ filters: [{ field: 'id', op: 'in', value }] }))).toMatchObject({ code: 'invalid_input' })
    }
  })

  it('shows a saved id list as a count, never the ids', () => {
    const shown = describeAudienceFilter({ logic: 'and', filters: [{ field: 'id', op: 'in', value: [uuid(1), uuid(2)] }, FILTER.filters[0]] })
    expect(shown.filters[0]).toEqual({ field: 'id', op: 'in', contacts_named: 2 })
    expect(JSON.stringify(shown)).not.toContain(uuid(1))
    expect(shown.filters[1]).toEqual(FILTER.filters[0])
  })
})

describe('counting and sampling', () => {
  it('counts through the send builder, and how many the frequency cap would hold back', async () => {
    getLocationFrequencyCap.mockResolvedValue({ enabled: true, minHoursBetween: 24 })
    const capped = audienceQuery({ count: 7, error: null })
    buildWhatsAppAudienceAsync
      .mockResolvedValueOnce({ query: audienceQuery({ count: 40, error: null }) })
      .mockResolvedValueOnce({ query: capped })
    computeWhatsAppReachabilitySummary.mockResolvedValue({ matched: 55, reachable: 40, excluded: { no_number: 5, no_consent: 8, opted_out: 2, undeliverable: 1 } })
    const nowMs = Date.UTC(2031, 6, 15, 12)
    const out = await whatsappAudienceCountsForAgent({}, { filter: FILTER, locationId: LOC, nowMs })
    expect(out).toEqual({
      matched: 55, reachable: 40, excluded: { no_number: 5, no_consent: 8, opted_out: 2, undeliverable: 1 },
      frequency_cap: { on: true, hours: 24, held_back_now: 7 },
    })
    expect(buildWhatsAppAudienceAsync).toHaveBeenCalledWith({}, FILTER, LOC, { columns: 'id', selectOpts: { count: 'exact', head: true } })
    expect(capped.calls).toEqual([['gte', 'last_marketing_touch_at', new Date(nowMs - 24 * 3600_000).toISOString()]])
  })

  it('throws on a failed count: never a silent zero', async () => {
    buildWhatsAppAudienceAsync.mockResolvedValue({ query: audienceQuery({ count: null, error: { message: 'timeout' } }) })
    await expect(whatsappAudienceCountsForAgent({}, { filter: FILTER, locationId: LOC })).rejects.toThrow(/count failed: timeout/)
    expect(computeWhatsAppReachabilitySummary).not.toHaveBeenCalled()
  })

  it('never counts a filter it would refuse to save', async () => {
    const big = { filters: [{ field: 'id', op: 'in', value: Array.from({ length: 300 }, (_, i) => uuid(i)) }] }
    await expect(whatsappAudienceCountsForAgent({}, { filter: big, locationId: LOC })).rejects.toBeInstanceOf(BroadcastDraftProblem)
    await expect(whatsappAudienceSampleForAgent({}, { filter: big, locationId: LOC })).rejects.toBeInstanceOf(BroadcastDraftProblem)
    expect(buildWhatsAppAudienceAsync).not.toHaveBeenCalled()
  })

  it('samples a first name, a masked number and a stage: no id, no whole number', async () => {
    const q = audienceQuery({
      data: [
        { id: uuid(1), name: 'Aoife Byrne', first_name: 'Aoife', wa_phone: '353871234567', pipeline_stage_slug: 'lead' },
        { id: uuid(2), name: '353861112222', first_name: null, wa_phone: '353861112222', pipeline_stage_slug: null },
      ],
      error: null,
    })
    buildWhatsAppAudienceAsync.mockResolvedValue({ query: q })
    const sample = await whatsappAudienceSampleForAgent({}, { filter: FILTER, locationId: LOC })
    expect(sample).toEqual([
      { first_name: 'Aoife', phone: '•••• 4567', stage: 'lead' },
      { first_name: null, phone: '•••• 2222', stage: null },
    ])
    expect(JSON.stringify(sample)).not.toMatch(/353|0b6d5d8e/)
    expect(q.calls).toEqual([['order', 'id', { ascending: true }], ['range', 0, 49]])
  })
})

describe('what the CRM\'s Send would say', () => {
  const studio = { id: LOC, name: 'Dublin' }
  const user = { id: 'u1', isMaster: false, orgAdminOrgIds: [] }

  it('reports the number as facts and never its token', async () => {
    getLocationNumberForWaba.mockResolvedValue({ id: 'n1', accessToken: 'SECRET', qualityRating: 'GREEN', messagingLimitTier: 'TIER_2K' })
    getSendBudget.mockResolvedValue({ tier: 'TIER_2K', limit: 2000, used: 150, remaining: 1850 })
    const out = await sendWarningsForAgent({}, { studio, user, template: template(), reachable: 300 })
    expect(out.warnings).toEqual([])
    expect(out.sending_number).toEqual({
      known: true, connected: true, quality: 'GREEN', tier: 'TIER_2K', daily_limit_known: true,
      daily_limit: { limit: 2000, used_last_24h: 150, remaining: 1850 },
    })
    expect(JSON.stringify(out)).not.toContain('SECRET')
    expect(getLocationNumberForWaba).toHaveBeenCalledWith(LOC, 'waba-1')
  })

  it('warns for no number, a red number, an audience over Meta\'s daily limit, sign-off and a missing link value', async () => {
    getLocationNumberForWaba.mockResolvedValue(null)
    expect((await sendWarningsForAgent({}, { studio, user, template: template(), reachable: 10 })).warnings[0]).toMatch(/No WhatsApp number is switched on at Dublin/)

    getLocationNumberForWaba.mockResolvedValue({ id: 'n1', qualityRating: 'RED', messagingLimitTier: 'TIER_250' })
    getSendBudget.mockResolvedValue({ tier: 'TIER_250', limit: 250, used: 200, remaining: 50 })
    readSignoffLocation.mockResolvedValue({ id: LOC, name: 'Dublin', organization_id: 'org-1', timezone: 'Europe/Dublin', settings: { whatsapp_blast_signoff_until: '2999-01-01' } })
    const { warnings } = await sendWarningsForAgent({}, { studio, user, template: template(), reachable: 300, linkValueMissing: true })
    expect(warnings).toHaveLength(4)
    expect(warnings[0]).toBe('quality RED')
    expect(warnings[1]).toMatch(/would start 300 business-initiated conversations but the number only has 50 left/)
    expect(warnings[2]).toMatch(/need sign-off from an organisation admin/)
    expect(warnings[3]).toMatch(/button link has no value/)
  })

  it('says unknown, never "no number", when the number cannot be read', async () => {
    getLocationNumberForWaba.mockRejectedValue(new Error('db down'))
    expect(await sendingNumberForAgent({}, { locationId: LOC })).toEqual({ known: false })
    const { warnings } = await sendWarningsForAgent({}, { studio, user, template: template(), reachable: 10 })
    expect(warnings[0]).toMatch(/could not be checked/)
  })
})

describe('the three writes', () => {
  it('creates a draft blast with no scheduled time, stamped with the studio, the person and the made-by marker', async () => {
    const { db, queries } = makeDb(() => ({ data: { id: BC, name: 'Nov offer', status: 'draft' }, error: null }))
    const out = await createBroadcastDraftForAgent(db, {
      locationId: LOC, userId: 'u1', name: 'Nov offer', template: template(), mapping: { 1: 'first_name', 2: 'name' }, filter: FILTER,
    })
    expect(out).toEqual({ id: BC, name: 'Nov offer', status: 'draft' })
    expect(queries).toHaveLength(1)
    expect(queries[0].table).toBe('whatsapp_broadcasts')
    expect(queries[0].calls.find((c) => c[0] === 'insert')[1]).toEqual({
      location_id: LOC, created_by: 'u1', status: 'draft', scheduled_at: null, created_via: 'mcp', requested_send_at: null,
      delivery_mode: 'blast', name: 'Nov offer',
      template_id: TPL, variable_mapping: { 1: 'first_name', 2: 'name' }, header_media_url: null, audience_filter: FILTER,
      handle_replies_manually: false,
    })
  })

  it('keeps the send time the person asked for where nothing sends on it, and a pace as draft content', async () => {
    const { db, queries } = makeDb(() => ({ data: { id: BC, name: 'x', status: 'draft' }, error: null }))
    await createBroadcastDraftForAgent(db, {
      locationId: LOC, userId: 'u1', name: 'x', template: template(), mapping: {}, filter: FILTER,
      requestedSendAt: '2031-07-16T09:00:00.000Z', pace: { per_day: 150 }, zone: 'Europe/Dublin',
    })
    const row = queries[0].calls.find((c) => c[0] === 'insert')[1]
    expect(row).toMatchObject({
      status: 'draft', scheduled_at: null, requested_send_at: '2031-07-16T09:00:00.000Z',
      delivery_mode: 'drip', daily_cap: 150, send_window_start: '09:00', send_window_end: '20:00', send_window_tz: 'Europe/Dublin',
    })
  })

  it('will not insert with another studio\'s template, an unapproved one, or an audience it would refuse', async () => {
    const { db, queries } = makeDb()
    const base = { locationId: LOC, userId: 'u1', name: 'x', mapping: {}, filter: FILTER }
    await expect(createBroadcastDraftForAgent(db, { ...base, template: template({ location_id: OTHER }) })).rejects.toBeInstanceOf(BroadcastDraftProblem)
    await expect(createBroadcastDraftForAgent(db, { ...base, template: template({ status: 'PENDING' }) })).rejects.toBeInstanceOf(BroadcastDraftProblem)
    await expect(createBroadcastDraftForAgent(db, { ...base, template: null })).rejects.toBeInstanceOf(BroadcastDraftProblem)
    await expect(createBroadcastDraftForAgent(db, { ...base, template: template(), filter: { filters: [] } })).rejects.toBeInstanceOf(BroadcastDraftProblem)
    expect(queries).toEqual([])
  })

  it('saves only the draft fields, pinned to the studio and a draft, and drops everything else', async () => {
    const { db, queries } = makeDb(() => ({ data: [{ id: BC }], error: null }))
    const saved = await saveBroadcastDraftForAgent(db, {
      locationId: LOC, broadcastId: BC,
      changes: { name: 'New', status: 'scheduled', scheduled_at: '2031-01-01T09:00:00Z', per_tick_max: 5000, sent_at: 'x', paused_at: null, location_id: OTHER, signed_off_by: 'me', created_via: 'web', created_by: 'x' },
    })
    expect(saved).toBe(true)
    const q = queries[0]
    expect(q.calls.find((c) => c[0] === 'update')[1]).toEqual({ name: 'New' })
    expect(has(q, 'eq', 'id', BC)).toBe(true)
    expect(has(q, 'eq', 'location_id', LOC)).toBe(true)
    expect(has(q, 'eq', 'status', 'draft')).toBe(true)
    expect(has(q, 'is', 'paused_at', null)).toBe(true)
  })

  it('withdraws a sign-off when what goes out changes, and not for a rename', async () => {
    const { db, queries } = makeDb(() => ({ data: [{ id: BC }], error: null }))
    await saveBroadcastDraftForAgent(db, { locationId: LOC, broadcastId: BC, changes: { audience_filter: FILTER } })
    expect(queries[0].calls.find((c) => c[0] === 'update')[1]).toEqual({ audience_filter: FILTER, signed_off_by: null, signed_off_at: null })
    await saveBroadcastDraftForAgent(db, { locationId: LOC, broadcastId: BC, changes: { template_id: TPL, variable_mapping: {}, header_media_url: null } })
    expect(queries[1].calls.find((c) => c[0] === 'update')[1]).toMatchObject({ header_media_url: null, signed_off_by: null, signed_off_at: null })
  })

  it('reports false when nothing matched (started, moved or gone), writes nothing for no change, and never sets a header file', async () => {
    const none = makeDb(() => ({ data: [], error: null }))
    expect(await saveBroadcastDraftForAgent(none.db, { locationId: LOC, broadcastId: BC, changes: { name: 'x' } })).toBe(false)
    const untouched = makeDb()
    expect(await saveBroadcastDraftForAgent(untouched.db, { locationId: LOC, broadcastId: BC, changes: { status: 'sending' } })).toBe(false)
    expect(untouched.queries).toEqual([])
    await expect(saveBroadcastDraftForAgent(untouched.db, { locationId: LOC, broadcastId: BC, changes: { header_media_url: 'https://evil/x.jpg' } })).rejects.toThrow(/never sets a header file/)
    await expect(saveBroadcastDraftForAgent(untouched.db, { locationId: LOC, broadcastId: BC, changes: { audience_filter: { filters: [] } } })).rejects.toBeInstanceOf(BroadcastDraftProblem)
    expect(untouched.queries).toEqual([])
  })

  it('saves the asked-for send time and the pace, withdrawing a sign-off for a new pace but not for a time', async () => {
    const { db, queries } = makeDb(() => ({ data: [{ id: BC }], error: null }))
    await saveBroadcastDraftForAgent(db, { locationId: LOC, broadcastId: BC, changes: { requested_send_at: '2031-07-16T09:00:00.000Z' } })
    expect(queries[0].calls.find((c) => c[0] === 'update')[1]).toEqual({ requested_send_at: '2031-07-16T09:00:00.000Z' })
    await saveBroadcastDraftForAgent(db, { locationId: LOC, broadcastId: BC, changes: { requested_send_at: null } })
    expect(queries[1].calls.find((c) => c[0] === 'update')[1]).toEqual({ requested_send_at: null })
    await saveBroadcastDraftForAgent(db, { locationId: LOC, broadcastId: BC, changes: paceColumns({ per_day: 100 }, 'Europe/Dublin') })
    expect(queries[2].calls.find((c) => c[0] === 'update')[1]).toEqual({
      delivery_mode: 'drip', daily_cap: 100, send_window_start: '09:00', send_window_end: '20:00', send_window_tz: 'Europe/Dublin',
      signed_off_by: null, signed_off_at: null,
    })
  })

  it('refuses a pace or a time that did not come through the checks', async () => {
    const { db, queries } = makeDb()
    for (const changes of [{ delivery_mode: 'sending' }, { daily_cap: 0 }, { daily_cap: 1e9 }, { send_window_start: 'now' }, { requested_send_at: 'soon' }]) {
      await expect(saveBroadcastDraftForAgent(db, { locationId: LOC, broadcastId: BC, changes }), JSON.stringify(changes)).rejects.toThrow()
    }
    expect(queries).toEqual([])
  })

  it('discards by setting cancelled, pinned to the studio, a draft, not stopped part-way and made by an agent', async () => {
    const { db, queries } = makeDb(() => ({ data: [{ id: BC }], error: null }))
    expect(await discardBroadcastDraftForAgent(db, { locationId: LOC, broadcastId: BC })).toBe(true)
    const q = queries[0]
    expect(q.table).toBe('whatsapp_broadcasts')
    expect(q.calls.find((c) => c[0] === 'update')[1]).toEqual({ status: 'cancelled' })
    for (const call of [['eq', 'id', BC], ['eq', 'location_id', LOC], ['eq', 'status', 'draft'], ['eq', 'created_via', 'mcp'], ['is', 'paused_at', null]]) {
      expect(has(q, ...call), call.join(' ')).toBe(true)
    }
    const none = makeDb(() => ({ data: [], error: null }))
    expect(await discardBroadcastDraftForAgent(none.db, { locationId: LOC, broadcastId: BC })).toBe(false)
  })

  it('lets only an untouched draft be edited', async () => {
    const counting = (count) => makeDb(() => ({ count, error: null })).db
    for (const status of ['scheduled', 'sending', 'sent', 'cancelled']) {
      expect(await draftEditBlock(counting(0), { id: BC, status, paused_at: null }), status).toMatch(new RegExp(`is ${status}`))
    }
    expect(await draftEditBlock(counting(0), { id: BC, status: 'draft', paused_at: '2031-01-01T00:00:00Z' })).toMatch(/stopped part-way/)
    expect(await draftEditBlock(counting(12), { id: BC, status: 'draft', paused_at: null })).toMatch(/stopped part-way/)
    expect(await draftEditBlock(counting(0), { id: BC, status: 'draft', paused_at: null })).toBeNull()
  })
})
