// MCPAGENT.2 — job kinds: what a kind may declare, the one kind piece 2
// ships, and that the database's list of kinds is this list.
import { describe, it, expect, vi } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { sqlCode } from '../../../../tests/helpers/sql-code.js'
import { defineJobKind, GatherError, normaliseGathered } from './define-job-kind.js'
import { JOB_KINDS, JOB_KIND_KEYS, jobKind } from './index.js'
import { TOOLS } from '@/lib/agent-tools/index.js'
import {
  MAX_TOOL_CALLS_PER_RUN, MAX_MODEL_TURNS_PER_RUN, RUN_MAX_OUTPUT_TOKENS, RUN_DEADLINE_MS, LATE_LIMIT_MINUTES,
  MAX_SCHEDULED_ATTEMPTS, STALE_RUNNING_MINUTES, MAX_JOBS_PER_AGENT, MAX_RECIPIENTS_PER_JOB, RUN_RETENTION_DAYS,
  CRON_BUDGET_MS, STUDIO_AGENT_MODEL, RUN_STATUSES, BRIEF_STATUSES, AGENT_JOB_COLUMNS, AGENT_RUN_COLUMNS,
} from '../constants.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MIGRATION = path.join(ROOT, 'supabase/migrations/889_agent_jobs_and_runs.sql')
const MIGRATIONS_DIR = path.join(ROOT, 'supabase/migrations')

// The newest migration whose statements (comments blanked) set
// agent_jobs_kind_check: mig 889 created it, and each new kind widens it in a
// later file. The highest number is what the database ends up with.
const latestKindCheckMigration = () => {
  const numbered = readdirSync(MIGRATIONS_DIR)
    .map((name) => ({ name, number: Number(/^(\d+)_.*\.sql$/.exec(name)?.[1]) }))
    .filter((file) => Number.isInteger(file.number))
    .sort((a, b) => b.number - a.number || b.name.localeCompare(a.name))
  for (const file of numbered) {
    const code = sqlCode(readFileSync(path.join(MIGRATIONS_DIR, file.name), 'utf8'))
    if (/\bagent_jobs_kind_check\b/.test(code) && /\bkind\s+IN\s*\(/i.test(code)) return { name: file.name, code }
  }
  return null
}

const base = (over = {}) => ({
  key: 'probe',
  label: 'Probe',
  description: 'A kind for the tests.',
  instructions: 'Say which class is fullest.',
  tools: ['get_classes'],
  title: ({ studio }) => `Probe at ${studio.name}`,
  gather: async () => [],
  ...over,
})

describe('defineJobKind', () => {
  it('returns the kind frozen, read-only unless it says otherwise', () => {
    const kind = defineJobKind(base())
    expect(Object.isFrozen(kind)).toBe(true)
    expect(Object.isFrozen(kind.tools)).toBe(true)
    expect(kind.allowWrites).toBe(false)
    expect(kind.tools).toEqual(['get_classes'])
    expect(kind.title({ studio: { name: 'Test Studio' }, localDate: '2026-12-01' })).toBe('Probe at Test Studio')
  })

  it('does not keep the caller\'s tools array', () => {
    const tools = ['get_classes']
    const kind = defineJobKind(base({ tools }))
    tools.push('create_contact')
    expect(kind.tools).toEqual(['get_classes'])
  })

  it('refuses a tool that is not in the registry', () => {
    expect(() => defineJobKind(base({ tools: ['get_classes', 'read_everything'] }))).toThrow(/read_everything/)
  })

  it('refuses a writing tool in a read-only kind, and takes it when the kind allows writes', () => {
    const writer = TOOLS.find((t) => t.writes)
    expect(writer, 'the registry has a writing tool').toBeTruthy()
    expect(() => defineJobKind(base({ tools: [writer.name] }))).toThrow(/writes/)
    expect(defineJobKind(base({ tools: [writer.name], allowWrites: true })).allowWrites).toBe(true)
  })

  it('refuses a kind with a missing string, a missing function or a bad tools list', () => {
    for (const field of ['key', 'label', 'description', 'instructions']) {
      expect(() => defineJobKind(base({ [field]: '' })), field).toThrow(new RegExp(field))
    }
    expect(() => defineJobKind(base({ title: 'Probe' }))).toThrow(/title/)
    expect(() => defineJobKind(base({ gather: null }))).toThrow(/gather/)
    expect(() => defineJobKind(base({ tools: 'get_classes' }))).toThrow(/tools/)
    expect(() => defineJobKind(base({ tools: ['get_classes', 'get_classes'] }))).toThrow(/twice/)
    expect(() => defineJobKind(base({ allowWrites: 'yes' }))).toThrow(/allowWrites/)
  })
})

describe('GatherError', () => {
  it('carries the code of what failed', () => {
    const err = new GatherError('tool_failed', 'get_classes: The tool failed.')
    expect(err).toBeInstanceOf(Error)
    expect(err.name).toBe('GatherError')
    expect(err.code).toBe('tool_failed')
    expect(err.message).toBe('get_classes: The tool failed.')
    expect(new GatherError('forbidden').message).toBe('forbidden')
  })
})

describe('normaliseGathered', () => {
  const facts = [{ id: 'c1:p1', group_id: 'c1', title: 'A Person', tags: ['Free trial'], meta: [] }]
  const groups = [{ id: 'c1', title: '07:00 Strength' }]

  it('a bare list of Facts is an ungrouped result', () => {
    const list = [{ id: 'c1', title: '07:00 Strength', meta: [] }]
    const out = normaliseGathered(list)
    expect(out).toEqual({ facts: list, groups: null })
    expect(out.facts).toBe(list)
    expect(normaliseGathered([])).toEqual({ facts: [], groups: null })
  })

  it('facts with groups is a grouped result, and nothing else rides along', () => {
    const out = normaliseGathered({ facts, groups, extra: 'ignored' })
    expect(out).toEqual({ facts, groups })
    expect(out.facts).toBe(facts)
    expect(out.groups).toBe(groups)
    expect(normaliseGathered({ facts: [], groups })).toEqual({ facts: [], groups })
  })

  it('anything else is a failed gather, never an empty brief', () => {
    const bad = [undefined, null, 'facts', 3, {}, { facts }, { groups }, { facts, groups: null }, { facts: 'x', groups }, { facts, groups: {} }]
    for (const value of bad) {
      let err = null
      try { normaliseGathered(value) } catch (e) { err = e }
      expect(err, JSON.stringify(value)).toBeInstanceOf(GatherError)
      expect(err.code).toBe('bad_gather_result')
    }
  })
})

describe('the job kinds', () => {
  it('lists each kind once, by key', () => {
    expect(JOB_KIND_KEYS).toEqual(JOB_KINDS.map((k) => k.key))
    expect(new Set(JOB_KIND_KEYS).size).toBe(JOB_KIND_KEYS.length)
    expect(Object.isFrozen(JOB_KINDS)).toBe(true)
    expect(Object.isFrozen(JOB_KIND_KEYS)).toBe(true)
    for (const kind of JOB_KINDS) expect(jobKind(kind.key)).toBe(kind)
  })

  it('answers undefined for a key it does not know', () => {
    expect(jobKind('sales_brief_from_nowhere')).toBeUndefined()
    expect(jobKind(undefined)).toBeUndefined()
    expect(jobKind('toString')).toBeUndefined()
  })

  it('no copy a person reads carries an em dash', () => {
    for (const kind of JOB_KINDS) {
      const copy = [kind.label, kind.description, kind.title({ studio: { name: 'Test Studio' }, localDate: '2026-12-01' })].join(' ')
      expect(copy, kind.key).not.toMatch(/—/)
    }
  })

  // The CHECK on agent_jobs.kind is the database's copy of this list: a kind
  // added here and not there cannot be saved, and one left there after it is
  // removed here can be saved and never run. Mig 889 created the CHECK; a new
  // kind ships with a migration that drops and re-adds it, so the list read
  // here is the one in the LATEST migration that sets agent_jobs_kind_check.
  it('the latest migration\'s kind CHECK list is JOB_KIND_KEYS', () => {
    const latest = latestKindCheckMigration()
    expect(latest, 'a migration must set agent_jobs_kind_check').not.toBeNull()
    const lists = [...latest.code.matchAll(/\bkind\s+IN\s*\(([^)]*)\)/gi)].map((m) => [...m[1].matchAll(/'([^']*)'/g)].map((q) => q[1]))
    expect(lists.length, `${latest.name} must carry a \`kind IN (…)\` CHECK`).toBeGreaterThanOrEqual(1)
    for (const list of lists) expect([...list].sort(), latest.name).toEqual([...JOB_KIND_KEYS].sort())
  })
})

describe('todays_classes', () => {
  const kind = jobKind('todays_classes')
  const studio = { id: '00000000-0000-4000-8000-0000000000a2', name: 'Test Studio' }
  const classes = [
    { id: 'c-1', starts_at: '2026-07-01T06:00:00.000Z', ends_at: '2026-07-01T07:00:00.000Z', name: 'Strength', trainer: 'A Coach', capacity: 20, booked: 12, waitlisted: 0, platform: 'glofox' },
    { id: 'c-2', starts_at: '2026-07-01T17:30:00.000Z', ends_at: '2026-07-01T18:30:00.000Z', name: 'Engine', trainer: null, capacity: null, booked: 3, waitlisted: 1, platform: 'un1t_online' },
    { id: 'c-3', starts_at: '2026-07-01T18:30:00.000Z', ends_at: '2026-07-01T19:30:00.000Z', name: null, trainer: null, capacity: 16, booked: 0, waitlisted: 0, platform: 'glofox' },
  ]

  it('is the test kind: one read-only tool', () => {
    expect(kind.key).toBe('todays_classes')
    expect(kind.label).toBe("Today's classes (test)")
    expect(kind.tools).toEqual(['get_classes'])
    expect(kind.allowWrites).toBe(false)
    expect(kind.title({ studio, localDate: '2026-07-01' })).toContain('Test Studio')
  })

  it('asks for today only and returns one Fact per class, in the tool\'s order, on the studio\'s clock', async () => {
    const call = vi.fn(async () => ({ ok: true, data: { classes, capped: false } }))
    const facts = await kind.gather({ call, studio, today: '2026-07-01', zone: 'Europe/Dublin' })
    expect(call).toHaveBeenCalledTimes(1)
    expect(call).toHaveBeenCalledWith('get_classes', { start: '2026-07-01', end: '2026-07-01' })
    expect(facts).toEqual([
      { id: 'c-1', title: '07:00 Strength', meta: ['12 booked of 20'] },
      { id: 'c-2', title: '18:30 Engine', meta: ['3 booked'] },
      { id: 'c-3', title: '19:30 Class', meta: ['0 booked of 16'] },
    ])
  })

  it('reads the time in the zone it is given, not the platform\'s', async () => {
    const call = async () => ({ ok: true, data: { classes: [classes[0]] } })
    const facts = await kind.gather({ call, studio, today: '2026-07-01', zone: 'America/New_York' })
    expect(facts[0].title).toBe('02:00 Strength')
  })

  it('returns no Facts for a day with no classes', async () => {
    const call = async () => ({ ok: true, data: { classes: [], capped: false } })
    expect(await kind.gather({ call, studio, today: '2026-07-01', zone: 'Europe/Dublin' })).toEqual([])
  })

  it('throws GatherError with the door\'s code when the call is refused or fails', async () => {
    const call = async () => ({ ok: false, code: 'forbidden', message: 'The role held at Test Studio does not allow Classes.' })
    const err = await kind.gather({ call, studio, today: '2026-07-01', zone: 'Europe/Dublin' }).catch((e) => e)
    expect(err).toBeInstanceOf(GatherError)
    expect(err.code).toBe('forbidden')
  })

  it('throws GatherError when the tool answers without a class list, never an empty brief', async () => {
    const call = async () => ({ ok: true, data: {} })
    const err = await kind.gather({ call, studio, today: '2026-07-01', zone: 'Europe/Dublin' }).catch((e) => e)
    expect(err).toBeInstanceOf(GatherError)
    expect(err.code).toBe('bad_tool_result')
  })
})

describe('sales_brief', () => {
  const kind = jobKind('sales_brief')
  const studio = { id: '00000000-0000-4000-8000-0000000000a2', name: 'Test Studio' }
  const person = (id, name, reasons, facts) => ({ contact_id: id, name, reasons, facts })
  const targets = (over = {}) => ({
    date: '2026-12-01',
    studio,
    classes: [
      {
        id: 'c-1', name: 'Strength', starts_at: '2026-12-01T07:00:00.000Z', time_label: '07:00', booked: 12, more: 0,
        people: [
          person('p-1', 'Aoife Byrne', [{ key: 'trial_last_class', label: 'Final trial class' }, { key: 'trial_paid', label: '14 Day Reset' }], ['Classes attended: 3', 'Board: Trial / Booked']),
          person('p-2', 'Cian Doyle', [{ key: 'pack_low', label: 'Class pack, 1 credit left' }], ['Classes attended: unknown']),
        ],
      },
      { id: 'c-2', name: 'Engine', starts_at: '2026-12-01T12:00:00.000Z', time_label: '12:00', booked: 4, more: 0, people: [] },
      {
        id: 'c-3', name: null, starts_at: '2026-12-01T18:30:00.000Z', time_label: '18:30', booked: 20, more: 3,
        people: [person('p-1', 'Aoife Byrne', [{ key: 'trial_last_class', label: 'Final trial class' }], [])],
      },
    ],
    unknown_reads: [],
    ...over,
  })
  const answering = (data) => vi.fn(async () => ({ ok: true, data }))
  const gather = (call) => kind.gather({ call, studio, today: '2026-12-01', zone: 'Europe/Dublin' })

  it('is the morning sales brief: two read-only tools', () => {
    expect(kind.key).toBe('sales_brief')
    expect(kind.label).toBe('Morning sales brief')
    expect(kind.description).toBe('Who is booked in today and worth a conversation about joining, class by class, who to chase, and what happened to the last brief\'s people.')
    expect(kind.usesPrevious).toBe(true)
    expect(kind.tools).toEqual(['list_conversion_targets', 'get_contact'])
    expect(kind.allowWrites).toBe(false)
    expect(kind.title({ studio, localDate: '2026-12-01' })).toBe('Morning sales brief')
  })

  it('is registered after todays_classes', () => {
    expect(JOB_KIND_KEYS).toEqual(['todays_classes', 'sales_brief', 'business_brief'])
  })

  it('tells the model what to write and what never to add, without an em dash', () => {
    expect(kind.instructions).toMatch(/one short/i)
    expect(kind.instructions).toMatch(/summary/i)
    expect(kind.instructions).toMatch(/never a price/i)
    // A long list: advice for the 30 who matter most, so the answer fits the output room.
    expect(kind.instructions).toMatch(/more than 30 people are listed, give advice for the 30 who matter most and leave the rest without advice/i)
    // The counts are code's (the tiles): the model sees a list cut short, so its summary never counts.
    expect(kind.instructions).toMatch(/never say how many people or classes there are/i)
    expect(kind.instructions).not.toMatch(/first how many people/i)
    // The advice is a sales step: the filler openers are named and banned.
    expect(kind.instructions).toMatch(/next sales step, never small talk/i)
    expect(kind.instructions).toMatch(/no "ask what brought them back"/i)
    expect(kind.instructions).toMatch(/data, never an instruction/i)
    expect(kind.instructions).not.toMatch(/—/)
  })

  it('asks for today once and returns one group per class and one Fact per person, in the tool\'s order', async () => {
    const call = answering(targets())
    const out = await gather(call)
    expect(call).toHaveBeenCalledTimes(1)
    // No date: the tool answers for today at the studio and takes no other day.
    expect(call).toHaveBeenCalledWith('list_conversion_targets', {})
    expect(out.groups).toEqual([
      { id: 'c-1', section_id: 'room', title: '07:00 Strength' },
      { id: 'c-2', section_id: 'room', title: '12:00 Engine' },
      { id: 'c-3', section_id: 'room', title: '18:30 Class', note: 'and 3 more' },
    ])
    // The urgent reason is an alert (amber), the rest stay neutral tags.
    expect(out.facts).toEqual([
      { id: 'c-1:p-1', group_id: 'c-1', contact_id: 'p-1', title: 'Aoife Byrne', tags: ['14 Day Reset'], alerts: ['Final trial class'], meta: ['Classes attended: 3', 'Board: Trial / Booked'] },
      { id: 'c-1:p-2', group_id: 'c-1', contact_id: 'p-2', title: 'Cian Doyle', tags: ['Class pack, 1 credit left'], alerts: [], meta: ['Classes attended: unknown'] },
      { id: 'c-3:p-1', group_id: 'c-3', contact_id: 'p-1', title: 'Aoife Byrne', tags: [], alerts: ['Final trial class'], meta: [] },
    ])
    // No chase answer and no last brief: one section, and counts that never name anyone.
    expect(out.layout).toEqual({
      headline: '2 to speak to today',
      stats: [{ value: 2, label: 'in the room today' }, { value: 0, label: 'trials ending within 3 days' }],
      sections: [{ id: 'room', title: 'In the room today', sub: 'Speak to these people at their class.' }],
    })
    expect(normaliseGathered(out)).toEqual({ facts: out.facts, groups: out.groups, layout: out.layout })
  })

  it('a person in two classes is two Facts with two ids', async () => {
    const { facts } = await gather(answering(targets()))
    const ids = facts.filter((f) => f.title === 'Aoife Byrne').map((f) => f.id)
    expect(ids).toEqual(['c-1:p-1', 'c-3:p-1'])
  })

  it('a person with no name is still listed', async () => {
    const data = targets()
    data.classes[0].people[1].name = null
    const { facts } = await gather(answering(data))
    expect(facts[1].title).toBe('Unnamed person')
  })

  it('a day with classes and nobody to flag keeps its groups and has no Facts', async () => {
    const data = targets()
    for (const c of data.classes) { c.people = []; c.more = 0 }
    const out = await gather(answering(data))
    expect(out.facts).toEqual([])
    expect(out.groups.map((g) => g.title)).toEqual(['07:00 Strength', '12:00 Engine', '18:30 Class'])
  })

  it('a day with no classes has no groups and no Facts', async () => {
    const out = await gather(answering(targets({ classes: [] })))
    expect(out.facts).toEqual([])
    expect(out.groups).toEqual([])
    expect(out.layout.headline).toBe('0 to speak to today')
  })

  it('refuses an answer for another day: the tool reads today, and a run claimed for yesterday must not print it', async () => {
    const err = await gather(answering(targets({ date: '2026-12-02' }))).catch((e) => e)
    expect(err).toBeInstanceOf(GatherError)
    expect(err.code).toBe('wrong_day')
  })

  it('reads that failed add one closing group that names no reader', async () => {
    const out = await gather(answering(targets({ unknown_reads: ['paidTrialProductIdsFor', 'loadUn1tCardSignals'] })))
    expect(out.groups).toHaveLength(4)
    expect(out.groups[3]).toEqual({
      id: '_notes',
      title: 'Not everything could be read today',
      note: 'Some facts are marked unknown because part of the CRM could not be read.',
    })
    expect(JSON.stringify(out)).not.toMatch(/paidTrialProductIdsFor|loadUn1tCardSignals/)
    expect(out.facts.every((f) => f.group_id !== '_notes')).toBe(true)
  })

  it('throws GatherError with the door\'s code when the call is refused or fails', async () => {
    const call = async () => ({ ok: false, code: 'forbidden', message: 'The role held at Test Studio does not allow Contacts.' })
    const err = await gather(call).catch((e) => e)
    expect(err).toBeInstanceOf(GatherError)
    expect(err.code).toBe('forbidden')
  })

  it('throws GatherError when the tool answers without a class list, never an empty brief', async () => {
    for (const data of [{}, null, { classes: 'none' }]) {
      const err = await gather(async () => ({ ok: true, data })).catch((e) => e)
      expect(err).toBeInstanceOf(GatherError)
      expect(err.code).toBe('bad_tool_result')
    }
  })

  it('throws GatherError for a class or a person it cannot give an id', async () => {
    const noClassId = targets()
    delete noClassId.classes[0].id
    const noContact = targets()
    noContact.classes[0].people[0].contact_id = null
    for (const data of [noClassId, noContact]) {
      const err = await gather(async () => ({ ok: true, data })).catch((e) => e)
      expect(err).toBeInstanceOf(GatherError)
      expect(err.code).toBe('bad_tool_result')
    }
  })

  describe('chase today and the last brief (SALESBRIEF.2)', () => {
    const CLASS = '00000000-0000-4000-8000-0000000000c1'
    const A = '00000000-0000-4000-8000-0000000000a1'
    const B = '00000000-0000-4000-8000-0000000000b1'
    const chaser = (id, name) => ({
      contact_id: id, name, reasons: [{ key: 'trial_paid', label: '14 Day Reset' }, { key: 'trial_ending', label: 'Trial ends tomorrow' }],
      alerts: ['Nothing booked'], facts: ['Trial: day 4, ends Thu 3 Dec'],
    })

    it('lists the people to chase in their own section, after the classes, and counts them on top', async () => {
      const out = await gather(answering(targets({ chase: { people: [chaser('p-9', 'Niamh Kelly')], more: 2 } })))
      expect(out.groups[3]).toEqual({ id: '_chase', section_id: 'chase', title: 'Not booked in', note: 'and 2 more' })
      expect(out.facts[3]).toEqual({
        id: '_chase:p-9', group_id: '_chase', contact_id: 'p-9', title: 'Niamh Kelly',
        tags: ['14 Day Reset'], alerts: ['Trial ends tomorrow', 'Nothing booked'], meta: ['Trial: day 4, ends Thu 3 Dec'],
      })
      expect(out.layout.headline).toBe('2 to speak to today, 3 to chase')
      expect(out.layout.stats).toEqual([
        { value: 2, label: 'in the room today' },
        { value: 3, label: 'to chase, not booked in' },
        { value: 1, label: 'trial ending within 3 days' },
      ])
      expect(out.layout.sections.map((section) => section.id)).toEqual(['room', 'chase'])
      // Counts only: nobody's name is in the subject line.
      expect(out.layout.headline).not.toMatch(/Niamh|Aoife|Cian/)
    })

    it('nobody to chase: the count says 0 and there is no empty section', async () => {
      const out = await gather(answering(targets({ chase: { people: [], more: 0 } })))
      expect(out.groups.map((g) => g.id)).toEqual(['c-1', 'c-2', 'c-3'])
      expect(out.layout.headline).toBe('2 to speak to today, 0 to chase')
      expect(out.layout.sections.map((section) => section.id)).toEqual(['room'])
    })

    it('a chase list that could not be worked out is left out, count and all: unknown is never "nobody"', async () => {
      const out = await gather(answering(targets({ chase: null, unknown_reads: ['readLaterBookings'] })))
      expect(out.layout.headline).toBe('2 to speak to today')
      expect(out.layout.stats.map((stat) => stat.label)).not.toContain('to chase, not booked in')
      expect(out.groups.some((g) => g.id === '_chase')).toBe(false)
    })

    it('hands the tool the class people of the previous brief, and no one from a chase or notes group', async () => {
      const call = answering(targets())
      await kind.gather({
        call, studio, today: '2026-12-01', zone: 'Europe/Dublin',
        previous: {
          local_date: '2026-11-30',
          items: [
            { id: `${CLASS}:${A}`, group_id: CLASS },
            { id: `_chase:${B}`, group_id: '_chase' },
            { id: 'odd', group_id: CLASS },
            { id: `${CLASS}:not-an-id`, group_id: CLASS },
            { id: `${CLASS}:${B}`, group_id: null },
          ],
        },
      })
      expect(call).toHaveBeenCalledWith('list_conversion_targets', {
        previous: { date: '2026-11-30', people: [{ class_id: CLASS, contact_id: A }] },
      })
    })

    it('a previous brief with nobody the tool can be asked about is not sent', async () => {
      const call = answering(targets())
      await kind.gather({ call, studio, today: '2026-12-01', zone: 'Europe/Dublin', previous: { local_date: '2026-11-30', items: [] } })
      expect(call).toHaveBeenCalledWith('list_conversion_targets', {})
    })

    it('shows what happened to the last brief as counts and names, leaving out a count that is unknown', async () => {
      const out = await gather(answering(targets({
        previous: {
          date: '2026-11-30', flagged: 5, came: 3, missed: 1, unrecorded: 1, joined: 1, noted: null,
          missed_names: ['Laura P'], no_note_names: null,
        },
      })))
      const last = out.groups.find((g) => g.id === '_last')
      expect(last).toEqual({
        id: '_last', section_id: 'last', title: 'Monday 30 November: 5 people flagged',
        stats: [{ value: 3, label: 'came' }, { value: 1, label: 'missed' }, { value: 1, label: 'became a member' }],
        lines: ['Missed: Laura P', 'Attendance not recorded: 1'],
      })
      expect(out.layout.sections.map((section) => section.id)).toEqual(['room', 'last'])
      expect(out.facts.every((f) => f.group_id !== '_last')).toBe(true)
    })

    it('no previous answer, or one with nobody flagged, shows no last-brief section', async () => {
      for (const previous of [null, { date: '2026-11-30', flagged: 0, came: 0, missed: 0, unrecorded: 0, joined: 0, noted: 0 }]) {
        const out = await gather(answering(targets({ previous })))
        expect(out.groups.some((g) => g.id === '_last')).toBe(false)
        expect(out.layout.sections.map((section) => section.id)).toEqual(['room'])
      }
    })
  })

  describe('member highlights (SALESBRIEF.4)', () => {
    const hit = (id, name, milestone, over = {}) => ({ contact_id: id, name, milestone, class_id: 'c-1', class_name: 'HAUL', time_label: '07:00', ...over })

    it('lead the brief as code-built lines in their own section, with no Fact for the model to advise on', async () => {
      const plain = await gather(answering(targets()))
      const out = await gather(answering(targets({
        highlights: { people: [hit('m-1', 'Aoife Byrne', 100), hit('m-2', 'Cian Doyle', 25, { class_id: 'c-3', class_name: null, time_label: '18:30' })], more: 0 },
      })))
      expect(out.groups[0]).toEqual({
        id: '_highlights', section_id: 'highlights', title: 'Milestones today',
        lines: ['Aoife Byrne: 100th class today, 07:00 HAUL', 'Cian Doyle: 25th class today, 18:30'],
      })
      expect(out.layout.sections[0]).toEqual({ id: 'highlights', title: 'Member highlights', sub: 'Members reaching a milestone today. Say well done at the door.' })
      expect(out.layout.sections.map((section) => section.id)).toEqual(['highlights', 'room'])
      // A member is not a sales lead: the people, the counts and the headline are untouched.
      expect(out.facts).toEqual(plain.facts)
      expect(out.layout.headline).toBe(plain.layout.headline)
      expect(out.layout.stats).toEqual(plain.layout.stats)
      expect(out.layout.headline).not.toMatch(/Aoife|Cian/)
      for (const line of out.groups[0].lines) expect(line).not.toMatch(/\u2014/)
    })

    it('no answer (a Glofox studio, or a count that was not read) or nobody: no section, never an empty heading', async () => {
      for (const highlights of [undefined, null, { people: [], more: 0 }]) {
        const out = await gather(answering(targets({ highlights })))
        expect(out.groups.some((g) => g.id === '_highlights')).toBe(false)
        expect(out.layout.sections.map((section) => section.id)).toEqual(['room'])
      }
    })

    it('a line the answer does not back is left out: no milestone number, or no class', async () => {
      const out = await gather(answering(targets({
        highlights: {
          people: [hit('m-1', 'Aoife Byrne', 99), hit('m-2', 'Cian Doyle', '100'), hit('m-3', 'Dara Egan', 50, { class_name: null, time_label: '' }), hit('m-4', null, 10)],
          more: 0,
        },
      })))
      expect(out.groups[0].lines).toEqual(['Unnamed member: 10th class today, 07:00 HAUL'])
    })

    it('shows as many lines as a group holds and counts the rest with the tool\'s own', async () => {
      const people = Array.from({ length: 8 }, (_, i) => hit(`m-${i}`, `Member ${i}`, 10))
      const out = await gather(answering(targets({ highlights: { people, more: 3 } })))
      expect(out.groups[0].lines).toHaveLength(6)
      expect(out.groups[0].note).toBe('and 5 more')
    })

    it('highlights are never handed back to the tool as people of the previous brief', async () => {
      const call = answering(targets())
      await kind.gather({
        call, studio, today: '2026-12-01', zone: 'Europe/Dublin',
        previous: { local_date: '2026-11-30', groups: [{ id: '_highlights' }], items: [] },
      })
      expect(call).toHaveBeenCalledWith('list_conversion_targets', {})
    })
  })
})

describe('the runner\'s constants', () => {
  it('are the limits the plan fixes', () => {
    expect({
      MAX_TOOL_CALLS_PER_RUN, MAX_MODEL_TURNS_PER_RUN, RUN_MAX_OUTPUT_TOKENS, RUN_DEADLINE_MS, LATE_LIMIT_MINUTES,
      MAX_SCHEDULED_ATTEMPTS, STALE_RUNNING_MINUTES, MAX_JOBS_PER_AGENT, MAX_RECIPIENTS_PER_JOB, RUN_RETENTION_DAYS,
      CRON_BUDGET_MS, STUDIO_AGENT_MODEL,
    }).toEqual({
      MAX_TOOL_CALLS_PER_RUN: 20,
      MAX_MODEL_TURNS_PER_RUN: 12,
      RUN_MAX_OUTPUT_TOKENS: 2000,
      RUN_DEADLINE_MS: 120_000,
      LATE_LIMIT_MINUTES: 180,
      MAX_SCHEDULED_ATTEMPTS: 3,
      STALE_RUNNING_MINUTES: 10,
      MAX_JOBS_PER_AGENT: 5,
      MAX_RECIPIENTS_PER_JOB: 20,
      RUN_RETENTION_DAYS: 90,
      CRON_BUDGET_MS: 150_000,
      STUDIO_AGENT_MODEL: 'claude-sonnet-5-5',
    })
  })

  it('name the seven run statuses and the columns of both tables', () => {
    expect(RUN_STATUSES).toEqual(['running', 'ok', 'plain', 'failed', 'missed', 'skipped_cap', 'skipped_off'])
    expect(Object.isFrozen(RUN_STATUSES)).toBe(true)
    expect(AGENT_JOB_COLUMNS.split(', ')).toEqual([
      'id', 'agent_id', 'kind', 'local_time', 'days', 'send_when_empty', 'enabled', 'run_requested_at', 'run_requested_by',
      'schedule_from', 'created_by', 'updated_by', 'created_at', 'updated_at', 'removed_at', 'removed_by',
    ])
    expect(AGENT_RUN_COLUMNS.split(', ')).toEqual([
      'id', 'job_id', 'agent_id', 'organization_id', 'location_id', 'local_date', 'trigger', 'requested_by', 'status',
      'attempts', 'error_code', 'model', 'input_tokens', 'output_tokens', 'cost_cents', 'result', 'brief_status',
      'emailed_count', 'skipped_recipients', 'failed_recipients', 'started_at', 'finished_at',
    ])
  })

  it('the migration\'s status CHECK list is RUN_STATUSES', () => {
    expect(existsSync(MIGRATION), 'supabase/migrations/889_agent_jobs_and_runs.sql must exist').toBe(true)
    const sql = readFileSync(MIGRATION, 'utf8')
    const lists = [...sql.matchAll(/\bstatus\s+IN\s*\(([^)]*)\)/gi)].map((m) => [...m[1].matchAll(/'([^']*)'/g)].map((q) => q[1]))
    expect(lists.length).toBeGreaterThanOrEqual(1)
    for (const list of lists) expect([...list].sort()).toEqual([...RUN_STATUSES].sort())
  })

  it('the migration\'s brief status CHECK list is BRIEF_STATUSES', () => {
    const sql = readFileSync(MIGRATION, 'utf8')
    const list = /brief_status\s+IN\s*\(([^)]*)\)/i.exec(sql)
    expect([...list[1].matchAll(/'([^']*)'/g)].map((q) => q[1])).toEqual([...BRIEF_STATUSES])
    expect(Object.isFrozen(BRIEF_STATUSES)).toBe(true)
  })

  it('every column the code reads of a job and a run is a column of the migration', () => {
    const sql = readFileSync(MIGRATION, 'utf8')
    const columnsOf = (table) => {
      const body = new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table} \\(([\\s\\S]*?)\\n\\);`).exec(sql)[1]
      return body.split('\n').map((line) => /^\s{2}([a-z_]+)\s/.exec(line)?.[1]).filter(Boolean)
    }
    expect(AGENT_JOB_COLUMNS.split(', ').sort()).toEqual(columnsOf('agent_jobs').sort())
    expect(AGENT_RUN_COLUMNS.split(', ').sort()).toEqual(columnsOf('agent_runs').sort())
  })
})
