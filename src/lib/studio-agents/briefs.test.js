// MCPAGENT.2 — who may read a stored brief on /briefs (spec 2.5).
import { describe, it, expect } from 'vitest'
import { canSeeBrief, listBriefs, getBrief, BRIEF_LIST_COLUMNS, BRIEF_RUN_COLUMNS, BRIEF_VISIBLE_STATUSES } from './briefs'
import { AGENT_RUN_COLUMNS } from './constants'
import {
  STUDIO, OTHER_STUDIO, JOB, OTHER_JOB, pid, rid, briefDoc, runRow, person, withoutContacts, briefsDb,
} from './briefs.test-helpers'

const onList = (n, jobId = JOB) => ({ job_id: jobId, profile_id: pid(n) })

describe('canSeeBrief', () => {
  it('a recipient with Contacts sees it', () => {
    expect(canSeeBrief(person(1), { locationId: STUDIO, isRecipient: true })).toBe(true)
  })

  it('a recipient without Contacts does not', () => {
    expect(canSeeBrief(withoutContacts(person(1)), { locationId: STUDIO, isRecipient: true })).toBe(false)
  })

  it.each(['manager', 'owner', 'master'])('a %s who is not on the list sees it', (role) => {
    expect(canSeeBrief(person(2, role), { locationId: STUDIO, isRecipient: false })).toBe(true)
  })

  it('a manager without Contacts does not', () => {
    expect(canSeeBrief(withoutContacts(person(2, 'manager')), { locationId: STUDIO, isRecipient: false })).toBe(false)
  })

  it.each(['staff', 'reception', 'head_coach'])('a %s who is not on the list does not', (role) => {
    expect(canSeeBrief(person(3, role), { locationId: STUDIO, isRecipient: false })).toBe(false)
  })

  it('judges only the active studio: a brief elsewhere is never visible', () => {
    const manager = person(2, 'manager', { rolesByLocation: { [STUDIO]: 'manager', [OTHER_STUDIO]: 'owner' } })
    expect(canSeeBrief(manager, { locationId: OTHER_STUDIO, isRecipient: true })).toBe(false)
  })

  it('a manager elsewhere who is staff here needs to be on the list', () => {
    const mixed = person(4, 'staff', { rolesByLocation: { [STUDIO]: 'staff', [OTHER_STUDIO]: 'manager' } })
    expect(canSeeBrief(mixed, { locationId: STUDIO, isRecipient: false })).toBe(false)
    expect(canSeeBrief(mixed, { locationId: STUDIO, isRecipient: true })).toBe(true)
  })

  it('is false with no user, no studio or no active studio', () => {
    expect(canSeeBrief(null, { locationId: STUDIO, isRecipient: true })).toBe(false)
    expect(canSeeBrief(person(1), { locationId: null, isRecipient: true })).toBe(false)
    expect(canSeeBrief(person(1, 'manager', { activeLocation: null }), { locationId: STUDIO, isRecipient: true })).toBe(false)
    expect(canSeeBrief(person(1))).toBe(false)
  })
})

describe('listBriefs', () => {
  it('lists the studio\'s briefs for a manager, newest first, without the bodies', async () => {
    const db = briefsDb({ runs: [
      runRow(1, { local_date: '2026-11-30', started_at: '2026-11-30T07:00:00Z' }),
      runRow(2, { local_date: '2026-12-02', started_at: '2026-12-02T07:00:00Z', status: 'plain', result: briefDoc({ plain: true, summary: null }) }),
      runRow(3, { local_date: '2026-12-01', started_at: '2026-12-01T07:00:00Z', result: briefDoc({ empty: true, items: [], summary: null }) }),
    ] })
    const out = await listBriefs(db, person(2, 'manager'))
    expect(out).toEqual([
      { id: rid(2), title: "Today's classes", local_date: '2026-12-02', plain: true, empty: false, item_count: 2, grouped: false, agent_name: 'Morning Agent' },
      { id: rid(3), title: "Today's classes", local_date: '2026-12-01', plain: false, empty: true, item_count: 0, grouped: false, agent_name: 'Morning Agent' },
      { id: rid(1), title: "Today's classes", local_date: '2026-11-30', plain: false, empty: false, item_count: 2, grouped: false, agent_name: 'Morning Agent' },
    ])
    for (const row of out) {
      expect(Object.keys(row).sort()).toEqual(['agent_name', 'empty', 'grouped', 'id', 'item_count', 'local_date', 'plain', 'title'])
    }
  })

  it('never lists a run at another studio', async () => {
    const db = briefsDb({ runs: [runRow(1), runRow(2, { location_id: OTHER_STUDIO })] })
    const out = await listBriefs(db, person(2, 'owner'))
    expect(out.map((b) => b.id)).toEqual([rid(1)])
    const call = db.calls.find((c) => c.table === 'agent_runs')
    expect(call.filters).toContainEqual({ column: 'location_id', op: 'eq', value: STUDIO })
  })

  it.each(['failed', 'running', 'missed', 'skipped_off'])('never lists a %s run, even one that stored a result', async (status) => {
    const db = briefsDb({ runs: [runRow(1, { status }), runRow(2)] })
    expect((await listBriefs(db, person(2, 'manager'))).map((b) => b.id)).toEqual([rid(2)])
  })

  it('lists ok, plain and skipped_cap runs that stored a brief, and none without one', async () => {
    expect(BRIEF_VISIBLE_STATUSES).toEqual(['ok', 'plain', 'skipped_cap'])
    const db = briefsDb({ runs: [
      runRow(1, { status: 'ok' }),
      runRow(2, { status: 'plain' }),
      runRow(3, { status: 'skipped_cap' }),
      runRow(4, { status: 'skipped_cap', result: null }),
      runRow(5, { status: 'ok', result: 'not a brief' }),
    ] })
    expect((await listBriefs(db, person(2, 'manager'))).map((b) => b.id).sort()).toEqual([rid(1), rid(2), rid(3)])
  })

  it('a staff member sees only the briefs of jobs whose list they are on', async () => {
    const db = briefsDb({
      runs: [runRow(1), runRow(2, { job_id: OTHER_JOB })],
      recipients: [onList(1), onList(9, OTHER_JOB)],
    })
    expect((await listBriefs(db, person(1))).map((b) => b.id)).toEqual([rid(1)])
    const call = db.calls.find((c) => c.table === 'agent_job_recipients')
    expect(call.filters).toContainEqual({ column: 'profile_id', op: 'eq', value: pid(1) })
  })

  it('a staff member on no list sees nothing, and no run is read', async () => {
    const db = briefsDb({ runs: [runRow(1)], recipients: [onList(9)] })
    expect(await listBriefs(db, person(3))).toEqual([])
    expect(db.calls.some((c) => c.table === 'agent_runs')).toBe(false)
  })

  it('a recipient without Contacts sees nothing, and nothing is read', async () => {
    const db = briefsDb({ runs: [runRow(1)], recipients: [onList(1)] })
    expect(await listBriefs(db, withoutContacts(person(1)))).toEqual([])
    expect(db.calls).toEqual([])
  })

  it('a manager without Contacts sees nothing', async () => {
    const db = briefsDb({ runs: [runRow(1)] })
    expect(await listBriefs(db, withoutContacts(person(2, 'manager')))).toEqual([])
  })

  it('nobody without an active studio sees anything', async () => {
    const db = briefsDb({ runs: [runRow(1)] })
    expect(await listBriefs(db, person(2, 'manager', { activeLocation: null }))).toEqual([])
    expect(db.calls).toEqual([])
  })

  it('keeps to the limit, newest first', async () => {
    const runs = Array.from({ length: 40 }, (_, i) => runRow(i + 1, { started_at: `2026-11-${String((i % 28) + 1).padStart(2, '0')}T07:${String(i).padStart(2, '0')}:00Z` }))
    expect(await listBriefs(briefsDb({ runs }), person(2, 'manager'))).toHaveLength(30)
    expect(await listBriefs(briefsDb({ runs }), person(2, 'manager'), { limit: 5 })).toHaveLength(5)
    expect(await listBriefs(briefsDb({ runs }), person(2, 'manager'), { limit: 5000 })).toHaveLength(40)
  })

  it('selects named columns only', async () => {
    const db = briefsDb({ runs: [runRow(1)], recipients: [onList(1)] })
    await listBriefs(db, person(1))
    expect(db.calls.map((c) => [c.table, c.select])).toEqual([
      ['agent_job_recipients', 'job_id'],
      ['agent_runs', BRIEF_LIST_COLUMNS],
    ])
    const known = AGENT_RUN_COLUMNS.split(', ')
    for (const list of [BRIEF_LIST_COLUMNS, BRIEF_RUN_COLUMNS]) {
      expect(list).not.toContain('*')
      for (const column of list.split(', ')) expect(known).toContain(column)
    }
  })

  it('throws when a read fails, so an error never reads as "no briefs"', async () => {
    await expect(listBriefs(briefsDb({ errors: { agent_runs: { message: 'boom' } } }), person(2, 'manager'))).rejects.toThrow(/boom/)
    await expect(listBriefs(briefsDb({ errors: { agent_job_recipients: { message: 'bang' } } }), person(1))).rejects.toThrow(/bang/)
  })
})

describe('getBrief', () => {
  it('returns the stored brief with its id to a recipient with Contacts', async () => {
    const db = briefsDb({ runs: [runRow(1)], recipients: [onList(1)] })
    expect(await getBrief(db, person(1), rid(1))).toEqual({ ...briefDoc(), id: rid(1) })
  })

  it('returns it to a manager who is not on the list, without reading the list', async () => {
    const db = briefsDb({ runs: [runRow(1)] })
    expect((await getBrief(db, person(2, 'manager'), rid(1))).id).toBe(rid(1))
    expect(db.calls.some((c) => c.table === 'agent_job_recipients')).toBe(false)
  })

  it('null for a staff member who is not on the list', async () => {
    const db = briefsDb({ runs: [runRow(1)], recipients: [onList(1, OTHER_JOB), onList(9)] })
    expect(await getBrief(db, person(1), rid(1))).toBeNull()
  })

  it('null for a recipient without Contacts, and nothing is read', async () => {
    const db = briefsDb({ runs: [runRow(1)], recipients: [onList(1)] })
    expect(await getBrief(db, withoutContacts(person(1)), rid(1))).toBeNull()
    expect(db.calls).toEqual([])
  })

  it('null for a run at another studio, even for a master', async () => {
    const db = briefsDb({ runs: [runRow(1, { location_id: OTHER_STUDIO })], recipients: [onList(1)] })
    expect(await getBrief(db, person(5, 'master'), rid(1))).toBeNull()
    expect(await getBrief(db, person(1), rid(1))).toBeNull()
    expect(db.calls[0].filters).toContainEqual({ column: 'location_id', op: 'eq', value: STUDIO })
  })

  it.each(['failed', 'running', 'missed', 'skipped_off'])('null for a %s run', async (status) => {
    const db = briefsDb({ runs: [runRow(1, { status })] })
    expect(await getBrief(db, person(2, 'manager'), rid(1))).toBeNull()
  })

  it('null for a run with no result, or one that is not a brief', async () => {
    expect(await getBrief(briefsDb({ runs: [runRow(1, { result: null })] }), person(2, 'manager'), rid(1))).toBeNull()
    expect(await getBrief(briefsDb({ runs: [runRow(1, { result: ['x'] })] }), person(2, 'manager'), rid(1))).toBeNull()
  })

  it('null for an id that is not a uuid, without a query', async () => {
    const db = briefsDb({ runs: [runRow(1)] })
    expect(await getBrief(db, person(2, 'manager'), 'not-an-id')).toBeNull()
    expect(await getBrief(db, person(2, 'manager'), undefined)).toBeNull()
    expect(db.calls).toEqual([])
  })

  it('hands back only the brief\'s own fields, as text', async () => {
    const stored = { ...briefDoc(), secret: 'x', items: [{ id: 'c1', title: 'A', meta: ['m', 7, null], advice: '<b>hi</b>', extra: 1 }, 'junk'] }
    const db = briefsDb({ runs: [runRow(1, { result: stored })] })
    const out = await getBrief(db, person(2, 'manager'), rid(1))
    expect(out).not.toHaveProperty('secret')
    expect(out.items).toEqual([{ id: 'c1', group_id: null, title: 'A', tags: [], meta: ['m'], advice: '<b>hi</b>' }])
    expect(out.groups).toEqual([])
  })

  it('keeps groups, group_id and tags of a grouped brief, and drops anything else (MCPAGENT.3)', async () => {
    const stored = {
      ...briefDoc(),
      groups: [
        { id: 'c1', title: '06:30 Strength', note: 'and 3 more', booked: 18, secret: 'x' },
        { id: 'c2', title: 7, note: 9 },
        { id: 'c3', title: 'Empty note', note: '  ' },
        { title: 'No id' },
        'junk',
        null,
      ],
      items: [
        { id: 'c1:p1', group_id: 'c1', title: 'Person One', tags: ['Free trial', 7, null, { a: 1 }, '<b>x</b>'], meta: ['Classes attended: 2'], advice: 'Say hello.', contact_id: 'x' },
        { id: 'c2:p1', group_id: 9, title: 'Person One', tags: 'Free trial', meta: [], advice: null },
      ],
    }
    const db = briefsDb({ runs: [runRow(1, { result: stored })] })
    const out = await getBrief(db, person(2, 'manager'), rid(1))
    expect(out.groups).toEqual([
      { id: 'c1', title: '06:30 Strength', note: 'and 3 more' },
      { id: 'c2', title: '' },
      { id: 'c3', title: 'Empty note' },
    ])
    expect(out.items).toEqual([
      { id: 'c1:p1', group_id: 'c1', title: 'Person One', tags: ['Free trial', '<b>x</b>'], meta: ['Classes attended: 2'], advice: 'Say hello.' },
      { id: 'c2:p1', group_id: null, title: 'Person One', tags: [], meta: [], advice: null },
    ])
  })

  it('keeps a laid-out brief\'s headline, counts, sections, alerts and contact ids, as strings and numbers only (SALESBRIEF.2)', async () => {
    const CONTACT = '00000000-0000-4000-8000-0000000000c9'
    const stored = {
      ...briefDoc(),
      headline: '1 to speak to today',
      stats: [{ value: 1, label: 'in the room today', secret: 'x' }, { value: '2', label: 'no' }, { value: 3 }, null],
      sections: [{ id: 'room', title: 'In the room today', sub: 'Speak to them.', secret: 'x' }, { id: 'last', title: 7, sub: ' ' }, { title: 'no id' }, 'junk'],
      groups: [
        { id: 'c1', section_id: 'room', title: '06:30 Strength' },
        { id: '_last', section_id: 'last', title: 'Monday', stats: [{ value: 2, label: 'came' }, { value: 'x', label: 'no' }], lines: ['Missed: A', 9] },
      ],
      items: [
        { id: 'c1:p1', group_id: 'c1', contact_id: CONTACT, title: 'Person One', tags: [], alerts: ['Nothing booked after today', 4], meta: [], advice: null },
      ],
    }
    const db = briefsDb({ runs: [runRow(1, { result: stored })] })
    const out = await getBrief(db, person(2, 'manager'), rid(1))
    expect(out.headline).toBe('1 to speak to today')
    expect(out.stats).toEqual([{ value: 1, label: 'in the room today' }])
    expect(out.sections).toEqual([{ id: 'room', title: 'In the room today', sub: 'Speak to them.' }, { id: 'last', title: '' }])
    expect(out.groups).toEqual([
      { id: 'c1', title: '06:30 Strength', section_id: 'room' },
      { id: '_last', title: 'Monday', section_id: 'last', stats: [{ value: 2, label: 'came' }], lines: ['Missed: A'] },
    ])
    expect(out.items[0]).toMatchObject({ alerts: ['Nothing booked after today'], contact_id: CONTACT })
  })

  it('a stored brief from before groups reads as an ungrouped one', async () => {
    const { groups: _groups, ...before } = briefDoc()
    before.items = before.items.map(({ group_id: _g, tags: _t, ...item }) => item)
    const db = briefsDb({ runs: [runRow(1, { result: before })] })
    const out = await getBrief(db, person(2, 'manager'), rid(1))
    expect(out.groups).toEqual([])
    expect(out.items.map((i) => [i.group_id, i.tags])).toEqual([[null, []], [null, []]])
  })

  it('selects named columns only', async () => {
    const db = briefsDb({ runs: [runRow(1)], recipients: [onList(1)] })
    await getBrief(db, person(1), rid(1))
    expect(db.calls.map((c) => [c.table, c.select])).toEqual([
      ['agent_runs', BRIEF_RUN_COLUMNS],
      ['agent_job_recipients', 'job_id'],
    ])
  })

  it('throws when a read fails', async () => {
    await expect(getBrief(briefsDb({ errors: { agent_runs: { message: 'boom' } } }), person(2, 'manager'), rid(1))).rejects.toThrow(/boom/)
    const db = briefsDb({ runs: [runRow(1)], errors: { agent_job_recipients: { message: 'bang' } } })
    await expect(getBrief(db, person(1), rid(1))).rejects.toThrow(/bang/)
  })
})

// BIZBRIEF.1 — the business brief is read only by people who hold the
// Business dashboard at the studio, on top of Contacts.
describe('a brief whose kind asks for one more permission (business_brief)', () => {
  const businessDoc = () => briefDoc({ kind: 'business_brief', title: 'Weekly business brief', report: true, items: [] })
  const withBusiness = (user) => ({ ...user, activeAssignment: { permissions: { contacts: true, dashboard_business: true } } })
  const withoutBusiness = (user) => ({ ...user, activeAssignment: { permissions: { dashboard_business: false } } })

  it('a recipient with Contacts but not the Business dashboard does not see it', () => {
    expect(canSeeBrief(person(1), { locationId: STUDIO, isRecipient: true, kind: 'business_brief' })).toBe(false)
    expect(canSeeBrief(person(1), { locationId: STUDIO, isRecipient: true, kind: 'sales_brief' })).toBe(true)
  })

  it('a recipient granted the Business dashboard sees it', () => {
    expect(canSeeBrief(withBusiness(person(1)), { locationId: STUDIO, isRecipient: true, kind: 'business_brief' })).toBe(true)
  })

  it('an admin role does not stand in for the permission', () => {
    expect(canSeeBrief(person(2, 'owner'), { locationId: STUDIO, kind: 'business_brief' })).toBe(true)
    expect(canSeeBrief(withoutBusiness(person(2, 'owner')), { locationId: STUDIO, kind: 'business_brief' })).toBe(false)
  })

  it('the Business dashboard without Contacts is not enough', () => {
    const user = { ...person(2, 'owner'), activeAssignment: { permissions: { contacts: false, dashboard_business: true } } }
    expect(canSeeBrief(user, { locationId: STUDIO, kind: 'business_brief' })).toBe(false)
  })

  it('listBriefs leaves it out for a recipient without the permission and keeps their other briefs', async () => {
    const runs = [runRow(1, { result: businessDoc() }), runRow(2)]
    const recipients = [onList(1)]
    expect((await listBriefs(briefsDb({ runs, recipients }), person(1))).map((row) => row.id)).toEqual([rid(2)])
    expect((await listBriefs(briefsDb({ runs, recipients }), withBusiness(person(1)))).map((row) => row.id)).toEqual([rid(2), rid(1)])
  })

  it('getBrief answers null for a recipient or a manager without the permission', async () => {
    const runs = [runRow(1, { result: businessDoc() })]
    expect(await getBrief(briefsDb({ runs, recipients: [onList(1)] }), person(1), rid(1))).toBeNull()
    expect(await getBrief(briefsDb({ runs }), withoutBusiness(person(2, 'manager')), rid(1))).toBeNull()
    expect((await getBrief(briefsDb({ runs }), person(2, 'owner'), rid(1)))?.id).toBe(rid(1))
  })
})
