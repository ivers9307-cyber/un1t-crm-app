// MCPAGENT.2 — who a brief may be emailed to (spec 2.5, plan Review Focus 4).
import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'
import { studioContactsHolders, recipientCandidates, qualifyingRecipients, qualifyingRecipientIds } from './recipients'

const STUDIO = '00000000-0000-4000-8000-000000000001'
const OTHER_STUDIO = '00000000-0000-4000-8000-000000000002'
const ORG = '00000000-0000-4000-8000-0000000000a1'
const JOB = '00000000-0000-4000-8000-0000000000b1'
const OTHER_JOB = '00000000-0000-4000-8000-0000000000b2'
const BUSINESS_JOB = '00000000-0000-4000-8000-0000000000b3'
const pid = (n) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`

const studio = (over = {}) => ({ id: STUDIO, name: 'Test Studio', organization_id: ORG, features: {}, ...over })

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

// agent_job_recipients (mig 889) is not in the schema snapshot until the
// migration is applied, so the checked fake cannot serve it yet. This stands
// in for that one table only; every other table goes through createFakeDb.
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

// Everyone below is on JOB's list. Only Ann, Olive and Mags still qualify.
function world({ errors = {}, recipientsError = null, extraRecipients = [] } = {}) {
  const profiles = [
    person(1, 'Ann'),
    person(2, 'Olive'),
    person(3, 'Rory'), // no longer at this studio (assigned at another one)
    person(4, 'Olga'), // Contacts switched off for her at this studio
    person(5, 'Tom', { employment_type: 'casual' }), // head_coach: the role template takes Contacts away
    person(6, 'Gone', { active: false, deleted_at: '2026-11-30T10:00:00Z', email: 'deleted+x@deleted.invalid' }),
    person(7, 'Agent', { active: false, is_service_account: true, email: 'agent+x@agents.invalid' }),
    person(8, 'Ina', { active: false }),
    person(9, 'Mags', { role: 'master' }), // a master WITH a row at the studio
    person(10, 'Max', { role: 'master' }), // a master with no row here
  ]
  const profile_locations = [
    link(1, 'staff'),
    link(2, 'owner'),
    link(3, 'manager', { location_id: OTHER_STUDIO }),
    link(4, 'manager', { permissions: { contacts: false } }),
    link(5, 'head_coach'),
    link(8, 'staff'),
    link(9, 'staff'),
  ]
  const location_role_permissions = [
    { location_id: STUDIO, role: 'head_coach', employment_type: 'all', permissions: { contacts: false } },
    // Contacts is not a coach default (ROLEDEFAULTS.1): this studio gives it.
    { location_id: STUDIO, role: 'staff', employment_type: 'all', permissions: { contacts: true } },
    // Another studio's template never applies here.
    { location_id: OTHER_STUDIO, role: 'staff', employment_type: 'all', permissions: { contacts: false } },
  ]
  const agent_jobs = [
    { id: JOB, kind: 'todays_classes' },
    { id: OTHER_JOB, kind: 'todays_classes' },
    { id: BUSINESS_JOB, kind: 'business_brief' },
  ]
  const db = createFakeDb({ tables: { profiles, profile_locations, location_role_permissions, agent_jobs }, errors })
  const recipients = [
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({ job_id: JOB, profile_id: pid(n) })),
    { job_id: OTHER_JOB, profile_id: pid(1) },
    ...extraRecipients,
  ]
  return recipientsTable(db, recipients, { error: recipientsError })
}

describe('studioContactsHolders', () => {
  it('lists the people assigned at the studio who hold Contacts there, by name', async () => {
    const out = await studioContactsHolders(world(), studio())
    expect(out).toEqual([
      { id: pid(1), full_name: 'Ann', email: 'ann@example.com', role: 'staff' },
      { id: pid(9), full_name: 'Mags', email: 'mags@example.com', role: 'master' },
      { id: pid(2), full_name: 'Olive', email: 'olive@example.com', role: 'owner' },
    ])
  })

  it('lists nobody when the studio has Contacts switched off', async () => {
    expect(await studioContactsHolders(world(), studio({ features: { contacts: false } }))).toEqual([])
  })

  it('a variant role template for the person\'s employment type applies', async () => {
    const db = world()
    db.tables.location_role_permissions.push({ location_id: STUDIO, role: 'staff', employment_type: 'fte', permissions: { contacts: false } })
    const out = await studioContactsHolders(db, studio())
    // Ann is fte staff; Mags is a master, whom a template never changes.
    expect(out.map((p) => p.full_name)).toEqual(['Mags', 'Olive'])
  })

  it('an override that switches Contacts on beats a template that takes it away', async () => {
    const db = world()
    db.tables.profile_locations.find((l) => l.profile_id === pid(5)).permissions = { contacts: true }
    const out = await studioContactsHolders(db, studio())
    expect(out.map((p) => p.full_name)).toContain('Tom')
  })

  it('reads every assignment past the 1,000-row page', async () => {
    const db = world()
    for (let n = 0; n < 1100; n += 1) {
      const id = `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
      db.tables.profiles.push(person(0, `Zed${String(n).padStart(4, '0')}`, { id }))
      db.tables.profile_locations.push(link(0, 'staff', { id: `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`, profile_id: id }))
    }
    const out = await studioContactsHolders(db, studio())
    expect(out).toHaveLength(1103)
  })

  it('throws when a read fails, so nobody is emailed on a guess', async () => {
    await expect(studioContactsHolders(world({ errors: { profile_locations: { select: { message: 'boom' } } } }), studio())).rejects.toThrow(/boom/)
    await expect(studioContactsHolders(world({ errors: { profiles: { select: { message: 'bang' } } } }), studio())).rejects.toThrow(/bang/)
    // The role templates too: without them the code defaults stand, and by
    // default everyone holds Contacts.
    await expect(studioContactsHolders(world({ errors: { location_role_permissions: { select: { message: 'tpl' } } } }), studio())).rejects.toThrow(/tpl/)
  })

  it('throws without a studio', async () => {
    await expect(studioContactsHolders(world(), null)).rejects.toThrow(/studio/)
  })
})

describe('recipientCandidates', () => {
  it('is the same list without the email address', async () => {
    const out = await recipientCandidates(world(), studio())
    expect(out).toEqual([
      { id: pid(1), full_name: 'Ann', role: 'staff' },
      { id: pid(9), full_name: 'Mags', role: 'master' },
      { id: pid(2), full_name: 'Olive', role: 'owner' },
    ])
    for (const row of out) expect(row).not.toHaveProperty('email')
  })
})

describe('qualifyingRecipients', () => {
  it('sends to those who still qualify and counts everyone else', async () => {
    const out = await qualifyingRecipients(world(), { jobId: JOB, studio: studio() })
    expect(out.send).toEqual([
      { id: pid(1), full_name: 'Ann', email: 'ann@example.com' },
      { id: pid(9), full_name: 'Mags', email: 'mags@example.com' },
      { id: pid(2), full_name: 'Olive', email: 'olive@example.com' },
    ])
    // Rory, Olga, Tom, the tombstone, the agent, Ina and Max.
    expect(out.skipped).toBe(7)
  })

  it.each([
    ['removed from the studio', 3],
    ['Contacts switched off by an override', 4],
    ['Contacts taken away by the role template', 5],
    ['a tombstone', 6],
    ['a service account', 7],
    ['inactive', 8],
    ['a master with no assignment at the studio', 10],
  ])('skips and counts a recipient who is %s', async (_why, n) => {
    const db = recipientsTable(world(), [{ job_id: JOB, profile_id: pid(n) }])
    expect(await qualifyingRecipients(db, { jobId: JOB, studio: studio() })).toEqual({ send: [], skipped: 1 })
  })

  it('an owner on the list qualifies', async () => {
    const db = recipientsTable(world(), [{ job_id: JOB, profile_id: pid(2) }])
    expect(await qualifyingRecipients(db, { jobId: JOB, studio: studio() })).toEqual({
      send: [{ id: pid(2), full_name: 'Olive', email: 'olive@example.com' }],
      skipped: 0,
    })
  })

  it('never emails a Contacts holder who is not on this job\'s list', async () => {
    const db = recipientsTable(world(), [{ job_id: OTHER_JOB, profile_id: pid(1) }, { job_id: JOB, profile_id: pid(2) }])
    const out = await qualifyingRecipients(db, { jobId: JOB, studio: studio() })
    expect(out.send.map((p) => p.full_name)).toEqual(['Olive'])
  })

  it('a recipient whose profile row is gone is skipped and counted', async () => {
    const db = recipientsTable(world(), [{ job_id: JOB, profile_id: pid(99) }])
    expect(await qualifyingRecipients(db, { jobId: JOB, studio: studio() })).toEqual({ send: [], skipped: 1 })
  })

  it('a qualifying person with no address is skipped and counted', async () => {
    const db = world()
    db.tables.profiles.find((p) => p.id === pid(1)).email = '  '
    const only = recipientsTable(db, [{ job_id: JOB, profile_id: pid(1) }])
    expect(await qualifyingRecipients(only, { jobId: JOB, studio: studio() })).toEqual({ send: [], skipped: 1 })
  })

  it('an empty list reads no staff at all', async () => {
    const db = recipientsTable(world(), [])
    expect(await qualifyingRecipients(db, { jobId: JOB, studio: studio() })).toEqual({ send: [], skipped: 0 })
    expect(db.calls).toEqual([])
  })

  it('throws when the list cannot be read', async () => {
    await expect(qualifyingRecipients(world({ recipientsError: { message: 'nope' } }), { jobId: JOB, studio: studio() })).rejects.toThrow(/nope/)
  })

  it('throws without a job id', async () => {
    await expect(qualifyingRecipients(world(), { jobId: null, studio: studio() })).rejects.toThrow(/job/)
  })
})

// MCPAGENT.4 — the push list: the same judgement, before the email filter.
describe('qualifyingRecipientIds', () => {
  it('is the ids of everyone on the list who still qualifies', async () => {
    const out = await qualifyingRecipientIds(world(), { jobId: JOB, studio: studio() })
    expect(out).toEqual([pid(1), pid(9), pid(2)])
  })

  it('keeps a person with no email address, whom qualifyingRecipients leaves out', async () => {
    const db = world()
    db.tables.profiles.find((p) => p.id === pid(1)).email = null
    db.tables.profiles.find((p) => p.id === pid(2)).email = '   '
    expect(await qualifyingRecipientIds(db, { jobId: JOB, studio: studio() })).toEqual([pid(1), pid(9), pid(2)])
    const emailed = await qualifyingRecipients(db, { jobId: JOB, studio: studio() })
    expect(emailed.send.map((p) => p.id)).toEqual([pid(9)])
    expect(emailed.skipped).toBe(9)
  })

  it.each([
    ['removed from the studio', 3],
    ['Contacts switched off by an override', 4],
    ['Contacts taken away by the role template', 5],
    ['a tombstone', 6],
    ['a service account', 7],
    ['inactive', 8],
    ['a master with no assignment at the studio', 10],
  ])('leaves out a recipient who is %s', async (_why, n) => {
    const db = recipientsTable(world(), [{ job_id: JOB, profile_id: pid(n) }])
    expect(await qualifyingRecipientIds(db, { jobId: JOB, studio: studio() })).toEqual([])
  })

  it('never includes a Contacts holder who is not on this job\'s list', async () => {
    const db = recipientsTable(world(), [{ job_id: OTHER_JOB, profile_id: pid(1) }, { job_id: JOB, profile_id: pid(2) }])
    expect(await qualifyingRecipientIds(db, { jobId: JOB, studio: studio() })).toEqual([pid(2)])
  })

  it('an empty list is nobody, and a repeated id counts once', async () => {
    expect(await qualifyingRecipientIds(recipientsTable(world(), []), { jobId: JOB, studio: studio() })).toEqual([])
    const twice = recipientsTable(world(), [{ job_id: JOB, profile_id: pid(1) }, { job_id: JOB, profile_id: pid(1) }])
    expect(await qualifyingRecipientIds(twice, { jobId: JOB, studio: studio() })).toEqual([pid(1)])
  })

  it('throws when a read fails, without a job id and without a studio', async () => {
    await expect(qualifyingRecipientIds(world({ recipientsError: { message: 'list down' } }), { jobId: JOB, studio: studio() })).rejects.toThrow(/list down/)
    await expect(qualifyingRecipientIds(world({ errors: { profiles: { select: { message: 'bang' } } } }), { jobId: JOB, studio: studio() })).rejects.toThrow(/bang/)
    await expect(qualifyingRecipientIds(world(), { jobId: null, studio: studio() })).rejects.toThrow(/job id/)
    await expect(qualifyingRecipientIds(world(), { jobId: JOB, studio: null })).rejects.toThrow(/studio/)
  })
})

// BIZBRIEF.1 — the business brief's numbers are the Business dashboard's, so
// its list, email and push need that permission on top of Contacts.
describe('a kind that asks for one more permission (business_brief)', () => {
  const onBusinessList = [1, 2, 4, 9].map((n) => ({ job_id: BUSINESS_JOB, profile_id: pid(n) }))

  it('the picker lists only people who hold Contacts and the Business dashboard', async () => {
    const out = await recipientCandidates(world(), studio(), { kind: 'business_brief' })
    // Ann is staff: Contacts, but not the Business dashboard.
    expect(out.map((p) => p.full_name)).toEqual(['Mags', 'Olive'])
  })

  it('any other kind, or none, still lists everyone who holds Contacts', async () => {
    expect((await recipientCandidates(world(), studio(), { kind: 'sales_brief' })).map((p) => p.full_name)).toEqual(['Ann', 'Mags', 'Olive'])
    expect((await recipientCandidates(world(), studio())).map((p) => p.full_name)).toEqual(['Ann', 'Mags', 'Olive'])
  })

  it('a person on the list without the Business dashboard is never emailed or pushed', async () => {
    const db = world({ extraRecipients: onBusinessList })
    const { send, skipped } = await qualifyingRecipients(db, { jobId: BUSINESS_JOB, studio: studio() })
    expect(send.map((p) => p.full_name)).toEqual(['Mags', 'Olive'])
    expect(skipped).toBe(2)
    expect(await qualifyingRecipientIds(db, { jobId: BUSINESS_JOB, studio: studio() })).toEqual([pid(9), pid(2)])
  })

  it('an override that grants the Business dashboard lets a staff member in', async () => {
    const db = world({ extraRecipients: onBusinessList })
    db.tables.profile_locations.find((l) => l.profile_id === pid(1)).permissions = { dashboard_business: true }
    expect(await qualifyingRecipientIds(db, { jobId: BUSINESS_JOB, studio: studio() })).toContain(pid(1))
  })

  it('the Business dashboard alone is not enough: Contacts is still needed', async () => {
    const db = world({ extraRecipients: onBusinessList })
    db.tables.profile_locations.find((l) => l.profile_id === pid(4)).permissions = { contacts: false, dashboard_business: true }
    expect(await qualifyingRecipientIds(db, { jobId: BUSINESS_JOB, studio: studio() })).not.toContain(pid(4))
  })

  it('throws when the job cannot be read or is gone, so a list is never judged on Contacts alone', async () => {
    const failing = world({ extraRecipients: onBusinessList, errors: { agent_jobs: { select: { message: 'no jobs' } } } })
    await expect(qualifyingRecipients(failing, { jobId: BUSINESS_JOB, studio: studio() })).rejects.toThrow(/no jobs/)
    const gone = world({ extraRecipients: [{ job_id: '00000000-0000-4000-8000-0000000000b9', profile_id: pid(1) }] })
    await expect(qualifyingRecipientIds(gone, { jobId: '00000000-0000-4000-8000-0000000000b9', studio: studio() })).rejects.toThrow(/not found/)
  })
})
