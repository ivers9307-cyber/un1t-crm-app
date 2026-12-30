// MCPAGENT.4 — the push that says a brief is ready (plan Review Focus 1, 2).
//
// WHEN it is sent is the cron's decision (after the run is stamped, only for
// a brief the Briefs page will show): src/app/api/cron/run-agent-jobs/route.test.js.
//
// The second half runs the REAL stack under pushBriefReady: the judged list
// (recipients.js), the once-per-run claim (push-dedup.js) and sendPush's own
// gates (readPushAllowedIds), against the schema-checked fake database, with
// only Expo's HTTP call faked. A push that reaches Expo here reached a phone.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'

const state = vi.hoisted(() => ({ db: null }))
const logMock = vi.hoisted(() => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => state.db }))
vi.mock('@/lib/log', () => logMock)

import { BRIEF_READY_PUSH_CATEGORY, BRIEF_READY_PUSH_TYPE, buildBriefPushPayload, pushBriefReady } from './brief-push'

const STUDIO = '00000000-0000-4000-8000-000000000001'
const OTHER_STUDIO = '00000000-0000-4000-8000-000000000002'
const ORG = '00000000-0000-4000-8000-0000000000a1'
const JOB = '00000000-0000-4000-8000-0000000000b1'
const RUN = '00000000-0000-4000-8000-0000000000c1'
const OTHER_RUN = '00000000-0000-4000-8000-0000000000c2'
const pid = (n) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`

const studio = (over = {}) => ({ id: STUDIO, name: 'Test Studio', organization_id: ORG, features: {}, ...over })
const run = { id: RUN }
const job = { id: JOB, send_when_empty: false }

const item = (id, group, over = {}) => ({
  id,
  group_id: group,
  title: `Member ${id} Surname${id}`,
  tags: ['First class', 'SECRET-TAG'],
  meta: [`meta line for ${id}`],
  advice: `advice about ${id}`,
  ...over,
})
const groups = [
  { id: 'g1', title: '06:00 Strength' },
  { id: 'g2', title: '07:00 Engine' },
  { id: 'g3', title: '18:00 Strength' },
  { id: 'g4', title: '19:00 Empty class' },
]
const groupedDoc = (items, over = {}) => ({
  kind: 'sales_brief',
  title: 'Sales brief',
  local_date: '2026-12-02',
  studio_name: 'Test Studio',
  agent_name: 'Sales agent',
  plain: false,
  empty: items.length === 0,
  summary: 'A summary that names Member a1.',
  groups,
  items,
  ...over,
})
const fivePeopleThreeClasses = () => groupedDoc([
  item('a1', 'g1'), item('a2', 'g1'), item('a3', 'g2'), item('a4', 'g3'), item('a5', 'g3'),
])

describe('buildBriefPushPayload', () => {
  it('5 people in 3 classes: the title is the brief\'s, the body counts people and classes with something in them', () => {
    const payload = buildBriefPushPayload({ doc: fivePeopleThreeClasses(), run, studio: studio() })
    expect(payload).toEqual({
      title: 'Sales brief',
      body: 'Test Studio: 5 people to speak to across 3 classes.',
      category: 'brief_ready',
      data: { type: 'brief_ready', run_id: RUN, location_id: STUDIO },
    })
    expect(payload.category).toBe(BRIEF_READY_PUSH_CATEGORY)
    expect(payload.data.type).toBe(BRIEF_READY_PUSH_TYPE)
  })

  it('1 person in 1 class is singular, twice', () => {
    const payload = buildBriefPushPayload({ doc: groupedDoc([item('a1', 'g2')]), run, studio: studio() })
    expect(payload.body).toBe('Test Studio: 1 person to speak to across 1 class.')
  })

  it('an empty brief says nobody to flag', () => {
    const payload = buildBriefPushPayload({ doc: groupedDoc([]), run, studio: studio() })
    expect(payload.body).toBe('Test Studio: nobody to flag today.')
    const ungrouped = buildBriefPushPayload({ doc: groupedDoc([], { groups: [] }), run, studio: studio() })
    expect(ungrouped.body).toBe('Test Studio: nobody to flag today.')
  })

  it('an empty brief that carries a notes group does not claim nobody: part of the CRM was not read', () => {
    const notes = { id: '_notes', title: 'Not read', note: 'Bookings could not be read today.' }
    const partial = groupedDoc([], { groups: [...groups, notes] })
    expect(buildBriefPushPayload({ doc: partial, run, studio: studio() }).body)
      .toBe('Test Studio: nobody to flag from what could be read today.')
    // The notes group alone, and with no studio name.
    const alone = groupedDoc([], { groups: [notes], studio_name: null })
    expect(buildBriefPushPayload({ doc: alone, run, studio: studio() }).body)
      .toBe('Test Studio: nobody to flag from what could be read today.')
    expect(buildBriefPushPayload({ doc: alone, run, studio: { id: STUDIO } }).body)
      .toBe('Nobody to flag from what could be read today.')
    // The note itself never reaches the lock screen.
    expect(JSON.stringify(buildBriefPushPayload({ doc: partial, run, studio: studio() }))).not.toContain('Bookings could not')
  })

  it('a group that only looks like notes (no note, or not an underscore id) is a plain empty brief', () => {
    for (const group of [{ id: '_notes', title: 'Not read', note: '  ' }, { id: 'notes', title: 'Not read', note: 'Something.' }]) {
      const doc = groupedDoc([], { groups: [...groups, group] })
      expect(buildBriefPushPayload({ doc, run, studio: studio() }).body).toBe('Test Studio: nobody to flag today.')
    }
  })

  it('a notes group on a brief with people in it changes nothing', () => {
    const doc = { ...fivePeopleThreeClasses(), groups: [...groups, { id: '_notes', title: 'Not read', note: 'Bookings could not be read today.' }] }
    expect(buildBriefPushPayload({ doc, run, studio: studio() }).body).toBe('Test Studio: 5 people to speak to across 3 classes.')
  })

  it('items whose groups are ALL missing are counted as items, never "across 0 classes"', () => {
    const five = groupedDoc(['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => item(id, 'gone')))
    expect(buildBriefPushPayload({ doc: five, run, studio: studio() }).body).toBe('Test Studio: 5 items.')
    const one = groupedDoc([item('a1', null)])
    expect(buildBriefPushPayload({ doc: one, run, studio: studio() }).body).toBe('Test Studio: 1 item.')
    expect(JSON.stringify([five, one].map((doc) => buildBriefPushPayload({ doc, run, studio: studio() })))).not.toContain('0 classes')
  })

  it('an ungrouped brief counts items', () => {
    const doc = groupedDoc([item('a', null), item('b', null), item('c', null)], { kind: 'todays_classes', title: "Today's classes", groups: [] })
    const payload = buildBriefPushPayload({ doc, run, studio: studio() })
    expect(payload.title).toBe("Today's classes")
    expect(payload.body).toBe('Test Studio: 3 items.')
    const one = buildBriefPushPayload({ doc: { ...doc, items: [item('a', null)] }, run, studio: studio() })
    expect(one.body).toBe('Test Studio: 1 item.')
  })

  it('a plain brief gives the same counts', () => {
    const doc = { ...fivePeopleThreeClasses(), plain: true, summary: null }
    expect(buildBriefPushPayload({ doc, run, studio: studio() }).body).toBe('Test Studio: 5 people to speak to across 3 classes.')
  })

  it('an item whose group is not in the doc still counts as a person, never as a class', () => {
    const doc = groupedDoc([item('a1', 'g1'), item('a2', 'gone')])
    expect(buildBriefPushPayload({ doc, run, studio: studio() }).body).toBe('Test Studio: 2 people to speak to across 1 class.')
  })

  it('never carries an item title, tag, meta line, advice or the summary: the lock screen is not private', () => {
    const payload = buildBriefPushPayload({ doc: fivePeopleThreeClasses(), run, studio: studio() })
    const text = JSON.stringify(payload)
    for (const secret of ['Member', 'Surname', 'SECRET-TAG', 'First class', 'meta line', 'advice about', 'A summary', '06:00', 'Engine']) {
      expect(text).not.toContain(secret)
    }
  })

  it('the studio name comes from the studio row, then from the doc; without either the body stands alone', () => {
    const doc = fivePeopleThreeClasses()
    expect(buildBriefPushPayload({ doc, run, studio: { id: STUDIO } }).body).toBe('Test Studio: 5 people to speak to across 3 classes.')
    expect(buildBriefPushPayload({ doc: { ...doc, studio_name: '' }, run, studio: { id: STUDIO } }).body).toBe('5 people to speak to across 3 classes.')
    expect(buildBriefPushPayload({ doc: groupedDoc([], { studio_name: null }), run, studio: { id: STUDIO } }).body).toBe('Nobody to flag today.')
  })

  it('a doc without a title still has one', () => {
    expect(buildBriefPushPayload({ doc: { ...fivePeopleThreeClasses(), title: '  ' }, run, studio: studio() }).title).toBe('Brief ready')
  })
})

// ── The real stack ───────────────────────────────────────────────────

const person = (n, name, over = {}) => ({
  id: pid(n),
  email: `${name.toLowerCase()}@example.com`,
  full_name: name,
  role: 'staff',
  active: true,
  employment_type: 'fte',
  deleted_at: null,
  is_service_account: false,
  ...over,
})
const link = (n, role, over = {}) => ({
  id: `00000000-0000-4000-8000-0000000002${String(n).padStart(2, '0')}`,
  profile_id: pid(n),
  location_id: STUDIO,
  role,
  permissions: {},
  ...over,
})
const token = (n) => ({
  id: `00000000-0000-4000-8000-0000000003${String(n).padStart(2, '0')}`,
  user_id: pid(n),
  expo_push_token: `ExponentPushToken[${n}]`,
  platform: 'ios',
})

// agent_job_recipients (mig 889) is not in the schema snapshot, so the
// checked fake cannot serve it. This stands in for that one table only (the
// same stand-in recipients.test.js uses).
function recipientsTable(db, rows, { error = null } = {}) {
  const real = db.from.bind(db)
  db.from = (table) => {
    if (table !== 'agent_job_recipients') return real(table)
    const filters = []
    let window = [0, 999]
    const builder = {
      select() { return builder },
      eq(column, value) { filters.push([column, value]); return builder },
      order() { return builder },
      range(from, to) { window = [from, to]; return builder },
      then(resolve, reject) {
        const found = rows.filter((r) => filters.every(([c, v]) => r[c] === v)).slice(window[0], window[1] + 1)
        return Promise.resolve(error ? { data: null, error } : { data: found, error: null }).then(resolve, reject)
      },
    }
    return builder
  }
  return db
}

// Everyone below is on JOB's list and has a phone registered.
//   1 Ann     staff, defaults                          -> pushed
//   2 Olive   owner, switched notify_brief_ready off   -> not pushed
//   3 Rory    manager at ANOTHER studio only           -> not pushed
//   4 Nomail  staff, no email address                  -> pushed (no email filter)
//   5 Olga    manager, Contacts switched off here      -> not pushed
//   6 Quiet   staff, master push switch off            -> not pushed
function world({ recipientsError = null } = {}) {
  const profiles = [
    person(1, 'Ann'),
    person(2, 'Olive'),
    person(3, 'Rory'),
    person(4, 'Nomail', { email: null }),
    person(5, 'Olga'),
    person(6, 'Quiet'),
  ]
  const profile_locations = [
    link(1, 'staff'),
    link(2, 'owner', { permissions: { mobile: { notify_brief_ready: false } } }),
    link(3, 'manager', { location_id: OTHER_STUDIO }),
    link(4, 'staff'),
    link(5, 'manager', { permissions: { contacts: false } }),
    link(6, 'staff', { permissions: { mobile: { push_notifications: false } } }),
  ]
  const db = createFakeDb({
    tables: {
      profiles,
      profile_locations,
      // Contacts is not a coach default (ROLEDEFAULTS.1): this studio gives it.
      location_role_permissions: [{ location_id: STUDIO, role: 'staff', employment_type: 'all', permissions: { contacts: true } }],
      device_tokens: [1, 2, 3, 4, 5, 6].map(token),
      push_event_sends: [],
      agent_jobs: [{ id: JOB, kind: 'todays_classes' }],
    },
  })
  const listed = [1, 2, 3, 4, 5, 6].map((n) => ({ job_id: JOB, profile_id: pid(n) }))
  state.db = recipientsTable(db, listed, { error: recipientsError })
  return state.db
}

const pushedTokens = () => global.fetch.mock.calls.flatMap(([, init]) => JSON.parse(init.body)).map((m) => m.to)
const pushedMessages = () => global.fetch.mock.calls.flatMap(([, init]) => JSON.parse(init.body))

const realFetch = global.fetch
beforeEach(() => {
  vi.clearAllMocks()
  state.db = null
  global.fetch = vi.fn(async (_url, init) => ({
    ok: true,
    json: async () => ({ data: JSON.parse(init.body).map(() => ({ status: 'ok' })) }),
  }))
})
afterEach(() => { global.fetch = realFetch })

describe('pushBriefReady — who is told (Review Focus 1)', () => {
  it('a staff person on the list with defaults is pushed; one who switched it off, or is not at this studio, is not', async () => {
    const db = world()
    const out = await pushBriefReady(db, { run, doc: fivePeopleThreeClasses(), job, studio: studio() })

    expect(pushedTokens().sort()).toEqual(['ExponentPushToken[1]', 'ExponentPushToken[4]'])
    // Ann and Nomail were sent; Olive and Quiet were refused by their own
    // switches. Rory and Olga never reached the sender at all.
    expect(out).toEqual({ pushed: 2, skipped: 2 })
    expect(logMock.logError).not.toHaveBeenCalled()
  })

  it('the message is the payload, on the updates channel, with the default chime', async () => {
    const db = world()
    await pushBriefReady(db, { run, doc: fivePeopleThreeClasses(), job, studio: studio() })
    for (const message of pushedMessages()) {
      expect(message.title).toBe('Sales brief')
      expect(message.body).toBe('Test Studio: 5 people to speak to across 3 classes.')
      expect(message.channelId).toBe('updates')
      expect(message.sound).toBe('default')
      // list_key marks it read in the person's own notifications (NOTIFCENTRE.1).
      expect(message.data).toEqual({ list_key: expect.stringMatching(/^[0-9a-f]{40}$/), type: 'brief_ready', run_id: RUN, location_id: STUDIO })
    }
  })

  it('the switch is judged AT the brief\'s studio: off at another studio does not silence it here', async () => {
    const db = world()
    db.tables.profile_locations.push(link(11, 'staff', {
      id: '00000000-0000-4000-8000-000000000299',
      profile_id: pid(1),
      location_id: OTHER_STUDIO,
      permissions: { mobile: { notify_brief_ready: false } },
    }))
    await pushBriefReady(db, { run, doc: fivePeopleThreeClasses(), job, studio: studio() })
    expect(pushedTokens()).toContain('ExponentPushToken[1]')
  })

  it('the claim is one row per person told or refused, keyed by the run', async () => {
    const db = world()
    await pushBriefReady(db, { run, doc: fivePeopleThreeClasses(), job, studio: studio() })
    const rows = db.tables.push_event_sends
    expect(new Set(rows.map((r) => r.event_key))).toEqual(new Set([`brief_ready:${RUN}`]))
    expect(rows.map((r) => r.recipient_id).sort()).toEqual([pid(1), pid(2), pid(4), pid(6)])
  })

  it('nobody on the list who qualifies: nothing is sent and nothing is claimed', async () => {
    const db = world()
    db.tables.profile_locations.length = 0
    const out = await pushBriefReady(db, { run, doc: fivePeopleThreeClasses(), job, studio: studio() })
    expect(out).toEqual({ pushed: 0, skipped: 0 })
    expect(global.fetch).not.toHaveBeenCalled()
    expect(db.tables.push_event_sends).toEqual([])
  })
})

describe('pushBriefReady — once per run (Review Focus 2)', () => {
  it('a second call for the same run pushes nobody again; another run does', async () => {
    const db = world()
    const first = await pushBriefReady(db, { run, doc: fivePeopleThreeClasses(), job, studio: studio() })
    const second = await pushBriefReady(db, { run, doc: fivePeopleThreeClasses(), job, studio: studio() })
    expect(first.pushed).toBe(2)
    expect(second).toEqual({ pushed: 0, skipped: 0 })
    expect(pushedTokens()).toHaveLength(2)

    const next = await pushBriefReady(db, { run: { id: OTHER_RUN }, doc: fivePeopleThreeClasses(), job, studio: studio() })
    expect(next.pushed).toBe(2)
    expect(pushedTokens()).toHaveLength(4)
  })

  it('two attempts for one run push once: the claim outlives the first call, whatever the brief says by then', async () => {
    const db = world()
    await pushBriefReady(db, { run, doc: fivePeopleThreeClasses(), job, studio: studio() })
    // A retry hands in the stored brief; even a different doc cannot push the run again.
    const again = await pushBriefReady(db, { run: { id: RUN }, doc: groupedDoc([item('a1', 'g1')]), job: { ...job }, studio: studio() })
    expect(again).toEqual({ pushed: 0, skipped: 0 })
    expect(pushedTokens().sort()).toEqual(['ExponentPushToken[1]', 'ExponentPushToken[4]'])
    expect(db.tables.push_event_sends.filter((r) => r.event_key === `brief_ready:${RUN}`)).toHaveLength(4)
  })
})

describe('pushBriefReady — the seam and the failures', () => {
  it('sends through deps.sendOnce with the run key, the judged ids, the payload and the studio', async () => {
    const db = world()
    const sendOnce = vi.fn(async () => ({ sent: 3, skipped: 1, invalidated: 0, failed: 0, deduped: 0 }))
    const out = await pushBriefReady(db, { run, doc: fivePeopleThreeClasses(), job, studio: studio(), deps: { sendOnce } })

    expect(out).toEqual({ pushed: 3, skipped: 1 })
    expect(sendOnce).toHaveBeenCalledTimes(1)
    const [dbArg, key, ids, payload, opts] = sendOnce.mock.calls[0]
    expect(dbArg).toBe(db)
    expect(key).toBe(`brief_ready:${RUN}`)
    // The judged list: assigned here, active, holding Contacts. Not Rory, not Olga.
    expect([...ids].sort()).toEqual([pid(1), pid(2), pid(4), pid(6)])
    expect(payload).toEqual(buildBriefPushPayload({ doc: fivePeopleThreeClasses(), run, studio: studio() }))
    expect(opts).toEqual({ locationId: STUDIO })
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('never throws: a send that throws is logged and counted as zero', async () => {
    const db = world()
    const sendOnce = vi.fn(async () => { throw new Error('ledger exploded') })
    const out = await pushBriefReady(db, { run, doc: fivePeopleThreeClasses(), job, studio: studio(), deps: { sendOnce } })
    expect(out).toEqual({ pushed: 0, skipped: 0 })
    expect(logMock.logError).toHaveBeenCalledTimes(1)
    expect(logMock.logError.mock.calls[0][2]).toMatchObject({ run_id: RUN, job_id: JOB, error: 'ledger exploded' })
  })

  it('never throws: a list that cannot be read sends nothing', async () => {
    const db = world({ recipientsError: { message: 'list unreadable' } })
    const sendOnce = vi.fn()
    const out = await pushBriefReady(db, { run, doc: fivePeopleThreeClasses(), job, studio: studio(), deps: { sendOnce } })
    expect(out).toEqual({ pushed: 0, skipped: 0 })
    expect(sendOnce).not.toHaveBeenCalled()
    expect(logMock.logError).toHaveBeenCalledTimes(1)
  })

  it('never throws on missing arguments', async () => {
    await expect(pushBriefReady(world(), {})).resolves.toEqual({ pushed: 0, skipped: 0 })
    await expect(pushBriefReady(world(), { run, doc: null, job, studio: studio() })).resolves.toEqual({ pushed: 0, skipped: 0 })
    expect(global.fetch).not.toHaveBeenCalled()
  })
})
