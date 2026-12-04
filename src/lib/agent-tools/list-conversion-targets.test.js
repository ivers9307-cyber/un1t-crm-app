// MCPAGENT.3 — list_conversion_targets through the MCP door (runTool) and the
// scheduled-agent door's half (runToolAtStudio), on the schema-checked fake
// database.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true })) }))
vi.mock('@/lib/mcp/log', () => ({ recordToolCall: vi.fn(async () => {}) }))
vi.mock('@/lib/paid-trial-products', () => ({ paidTrialProductIdsFor: vi.fn(async () => new Set()) }))

import { runTool, runToolAtStudio } from './registry.js'
import { TOOLS } from './index.js'
import listConversionTargets, { NO_MEMBERSHIP_PLATFORM_MESSAGE, PREVIOUS_PEOPLE_MAX } from './list-conversion-targets.js'
import {
  GLO, UNI, NONE, ORG, ZONE, TODAY, NOW_MS, at, id, studios, noPlatformStudio, occurrence, booking, contact, studioRow, promo, promoClaim, makeDb,
} from '@/lib/studio-agents/sales-brief/sales-brief.test-helpers.js'

const ME = id(600)
const LAPSED = id(601)
const NUMBER = id(602)

function auth(perms = {}) {
  const loc = (lid, name) => ({ id: lid, name, timezone: ZONE, organization_id: ORG })
  const locations = [loc(GLO, 'Glofox Studio'), loc(UNI, 'Online Studio'), loc(NONE, 'Bare Studio')]
  const mk = (over) => ({ role: 'manager', permissions: { mcp_access: true, contacts: true, class_roster: true, ...over } })
  return {
    token: 't', clientId: 'client-1', scopes: [],
    extra: {
      user: {
        id: ME, full_name: 'Pat', role: 'manager', isMaster: false, locations, activeLocation: locations[0],
        rolesByLocation: { [GLO]: 'manager', [UNI]: 'manager', [NONE]: 'manager' },
        assignmentsByLocation: { [GLO]: mk(perms), [UNI]: mk({}), [NONE]: mk({}) },
      },
      enabledOrgIds: [ORG],
      mcpAccessAnywhere: true,
    },
  }
}

const seed = (classDay = 0) => makeDb({
  contacts: [
    contact(LAPSED, 'Liam Lapsed', { glofox_membership_status: 'ex_member', glofox_membership_type: 'time', email: 'liam@example.com', phone: '+353871234567' }),
    // A contact made from a WhatsApp message is named by its number.
    contact(NUMBER, '353861112222', { glofox_membership_status: 'lead', phone: '353861112222' }),
  ],
  contact_studios: [studioRow(LAPSED, GLO), studioRow(NUMBER, GLO)],
  class_occurrences: [occurrence(GLO, id(610), 'g1', 'HIIT', 6, { starts_at: at(classDay, 6) })],
  class_bookings: [booking(GLO, 'g1', LAPSED), booking(GLO, 'g1', NUMBER)],
  corp_promos: [promo(GLO, 'k', 'Open Week')],
  corp_promo_claims: [promoClaim(GLO, NUMBER, 'k')],
})
const run = (input, db = seed(), perms) => runTool(listConversionTargets, input, auth(perms), { db, nowMs: NOW_MS })

beforeEach(() => vi.clearAllMocks())

describe('list_conversion_targets', () => {
  it('is in the registry, reads only, and declares nothing an agent would be refused for', () => {
    expect(TOOLS).toContain(listConversionTargets)
    expect(listConversionTargets).toMatchObject({ name: 'list_conversion_targets', writes: false, readsPay: false, needsPerson: false })
  })

  it("answers today's targets by default, names masked, with no phone or email anywhere", async () => {
    const res = await run({})
    expect(res.ok).toBe(true)
    expect(res.data).toEqual({
      date: TODAY,
      studio: { id: GLO, name: 'Glofox Studio' },
      classes: [{
        id: id(610), name: 'HIIT', starts_at: at(0, 6), time_label: '07:00', booked: 2, more: 0,
        people: [
          { contact_id: NUMBER, name: '•••• 2222', reasons: [{ key: 'promo_claimer', label: 'Open Week, nothing bought' }], alerts: [], facts: [] },
          { contact_id: LAPSED, name: 'Liam Lapsed', reasons: [{ key: 'lapsed_member', label: 'Lapsed member, back in the room' }], alerts: [], facts: [] },
        ],
      }],
      // SALESBRIEF.2: nobody was booked in lately, and no earlier brief was handed in.
      chase: { people: [], more: 0 },
      previous: null,
      // SALESBRIEF.4: a Glofox studio keeps no lifetime class count, so there are no member highlights.
      highlights: null,
      unknown_reads: [],
    })
    const text = JSON.stringify(res.data)
    for (const leak of ['liam@example.com', '871234567', '353861112222', 'email', 'phone']) expect(text).not.toContain(leak)
  })

  it('needs BOTH Contacts and Class roster at the studio', async () => {
    expect(await run({}, seed(), { contacts: false })).toMatchObject({ ok: false, code: 'forbidden' })
    expect(await run({}, seed(), { class_roster: false })).toMatchObject({ ok: false, code: 'forbidden' })
    expect((await run({}, seed(), {})).ok).toBe(true)
  })

  it('refuses a call whose door does not let it read contacts at the studio', async () => {
    const { user } = auth().extra
    const studio = user.locations[0]
    const refused = await runToolAtStudio(listConversionTargets, {}, { db: seed(), user, studio, nowMs: NOW_MS, readableStudioIds: [UNI] })
    expect(refused).toMatchObject({ ok: false, code: 'forbidden' })
    const allowed = await runToolAtStudio(listConversionTargets, {}, { db: seed(), user, studio, nowMs: NOW_MS, readableStudioIds: [GLO] })
    expect(allowed.ok).toBe(true)
  })

  it('takes no date: it answers for today at the studio, and a date is refused rather than ignored', async () => {
    // The facts about each person are as of now, so another day would be printed under the wrong date.
    expect(Object.keys(listConversionTargets.inputSchema.shape)).toEqual(['studio_id', 'previous'])
    expect(listConversionTargets.description).not.toMatch(/days ahead|default today/i)
    expect(listConversionTargets.description).toMatch(/today/)
    for (const date of [TODAY, '2031-07-16', '2031-07-14']) {
      expect(await run({ date }), date).toMatchObject({ ok: false, code: 'invalid_input' })
    }
    // Tomorrow's class is not on today's answer.
    expect((await run({}, seed(1))).data).toMatchObject({ date: TODAY, classes: [] })
  })

  it('SALESBRIEF.4: member highlights at a un1t.online studio carry a masked name, the milestone and the class, nothing else', async () => {
    const MEMBER = id(630)
    const db = seed()
    db.tables.contacts.push(contact(MEMBER, '353867775555', { email: 'm@example.com', phone: '353867775555' }))
    db.tables.contact_studios.push(studioRow(MEMBER, UNI, { membership_status: 'active' }))
    db.tables.class_occurrences.push(occurrence(UNI, id(631), 'un1t:h1', 'HAUL', 6))
    db.tables.class_bookings.push(booking(UNI, 'un1t:h1', MEMBER))
    for (let i = 1; i <= 24; i += 1) {
      db.tables.class_bookings.push(booking(UNI, `un1t:p${i}`, MEMBER, { starts_at: at(-i), status: 'ATTENDED', attended: true }))
    }
    const res = await run({ studio_id: UNI }, db)
    expect(res.ok).toBe(true)
    expect(res.data.highlights).toEqual({
      people: [{ contact_id: MEMBER, name: '•••• 5555', milestone: 25, class_id: id(631), class_name: 'HAUL', time_label: '07:00' }],
      more: 0,
    })
    // A member is still never a conversion target.
    expect(res.data.classes[0].people).toEqual([])
    const text = JSON.stringify(res.data)
    for (const leak of ['m@example.com', '353867775555', 'email', 'phone']) expect(text).not.toContain(leak)
    expect(listConversionTargets.description).toMatch(/highlights is separate from the sales lists/)
  })

  describe('chase and the last brief (SALESBRIEF.2)', () => {
    const NOSHOW = id(603)
    const OLD = id(620)
    const withYesterday = () => {
      const db = seed()
      db.tables.contacts.push(contact(NOSHOW, '353869998888', { glofox_membership_status: 'lead', last_attended_at: null, glofox_history_synced_at: at(-1), email: 'no@example.com' }))
      db.tables.contact_studios.push(studioRow(NOSHOW, GLO))
      db.tables.class_occurrences.push(occurrence(GLO, OLD, 'y1', 'HAUL', 6, { starts_at: at(-1, 6) }))
      db.tables.class_bookings.push(
        booking(GLO, 'y1', NOSHOW, { starts_at: at(-1, 6) }),
        booking(GLO, 'y1', LAPSED, { starts_at: at(-1, 6), attended: true }),
      )
      return db
    }

    it('lists who to chase with the name masked, and says what happened to an earlier brief\'s people', async () => {
      const res = await run({ previous: { date: '2031-07-14', people: [{ class_id: OLD, contact_id: NOSHOW }, { class_id: OLD, contact_id: LAPSED }] } }, withYesterday())
      expect(res.ok).toBe(true)
      expect(res.data.chase).toEqual({
        people: [{
          contact_id: NOSHOW, name: '•••• 8888', reasons: [],
          alerts: ['Missed first class, Mon 14 Jul', 'Nothing booked'],
          facts: ['Last class: Mon 14 Jul 07:00 HAUL, missed', 'Classes attended: 0'],
        }],
        more: 0,
      })
      expect(res.data.previous).toEqual({
        date: '2031-07-14', flagged: 2, came: 1, missed: 1, unrecorded: 0, joined: 0, noted: 0,
        missed_names: ['•••• 8888'], no_note_names: ['•••• 8888', 'Liam Lapsed'],
      })
      const text = JSON.stringify(res.data)
      for (const leak of ['no@example.com', '353869998888', 'email', 'phone']) expect(text).not.toContain(leak)
    })

    it('previous is strict: a bad date, an id that is not one, an extra key or too many people is refused', async () => {
      const pair = { class_id: OLD, contact_id: NOSHOW }
      for (const previous of [
        { date: 'yesterday', people: [pair] },
        { date: '2031-07-14', people: [{ class_id: 'x', contact_id: NOSHOW }] },
        { date: '2031-07-14', people: [{ ...pair, name: 'x' }] },
        { date: '2031-07-14', people: [pair], extra: 1 },
        { date: '2031-07-14', people: Array.from({ length: PREVIOUS_PEOPLE_MAX + 1 }, () => pair) },
      ]) {
        expect(await run({ previous }), JSON.stringify(previous).slice(0, 80)).toMatchObject({ ok: false, code: 'invalid_input' })
      }
    })
  })

  it('a studio with no membership platform has no sales brief: refused in plain words', async () => {
    expect(NO_MEMBERSHIP_PLATFORM_MESSAGE).toBe('This studio has no membership platform connected, so there is no sales brief for it.')
    const db = makeDb({ locations: [...studios(), noPlatformStudio()] })
    expect(await run({ studio_id: NONE }, db)).toEqual({ ok: false, code: 'invalid_input', message: NO_MEMBERSHIP_PLATFORM_MESSAGE })
  })

  it("acts at the studio the call names, on that studio's own classes", async () => {
    const res = await run({ studio_id: UNI })
    expect(res.ok).toBe(true)
    expect(res.data).toMatchObject({ studio: { id: UNI, name: 'Online Studio' }, classes: [] })
  })

  it('a failed roster read is a failed call, never an empty day', async () => {
    const db = seed()
    db.errors.class_occurrences = { select: { message: 'boom' } }
    expect(await run({}, db)).toMatchObject({ ok: false, code: 'tool_failed' })
  })
})
