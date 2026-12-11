import { describe, it, expect } from 'vitest'
import { mergeTimeline, timelineFilterGroup, timelineStudioIds, cardStudioIds, deriveNeedsAttention, studioNameMap } from './contact-view'

describe('mergeTimeline', () => {
  it('merges notes and activities newest-first with type tags', () => {
    const notes = [{ id: 'n1', created_at: '2026-07-10T10:00:00Z', content: 'hello' }]
    const activities = [
      { id: 'a1', created_at: '2026-07-11T10:00:00Z', type: 'booking' },
      { id: 'a2', created_at: '2026-07-09T10:00:00Z', type: null },
    ]
    const tl = mergeTimeline(notes, activities)
    expect(tl.map((t) => t.id)).toEqual(['a1', 'n1', 'a2'])
    // NB: matches the original page.js spread order — the raw activity
    // row wins the `type` key (so type === the activity's own type, not
    // the 'activity' tag). activityType is the reliable discriminator.
    expect(tl[0]).toMatchObject({ type: 'booking', activityType: 'booking' })
    expect(tl[1]).toMatchObject({ type: 'note', activityType: 'note' })
    expect(tl[2].activityType).toBe('task') // null type falls back to task
  })
  it('handles empty inputs', () => {
    expect(mergeTimeline([], [])).toEqual([])
    expect(mergeTimeline(null, undefined)).toEqual([])
  })

  // NOTEAUTHOR.1 — each item says whether a person left it. The timeline's
  // orange highlight reads this stamp, never the row's own keys.
  const note = (extra) => ({ id: 'n1', created_at: '2026-07-10T10:00:00Z', content: 'Rang back.', ...extra })

  it('marks a note a staff member typed as left by a person', () => {
    expect(mergeTimeline([note({ author: 'staff' })], [])[0].leftByPerson).toBe(true)
  })

  it.each([
    ["Mia's note", { author: 'mia' }],
    ['a note code wrote', { author: 'system' }],
    ['a note with no recorded author', { author: null }],
    ['a note read without the column', {}],
  ])('does not mark %s', (_label, extra) => {
    expect(mergeTimeline([note(extra)], [])[0].leftByPerson).toBe(false)
  })

  it('a note row cannot mark itself: the stamp is the rule\'s answer', () => {
    expect(mergeTimeline([note({ author: 'mia', leftByPerson: true })], [])[0].leftByPerson).toBe(false)
  })

  it('never marks an activity, whatever the row carries', () => {
    const tl = mergeTimeline([], [
      { id: 'a1', created_at: '2026-07-12T10:00:00Z', type: 'note', source: 'crm', note: 'Step 2 was not sent.' },
      { id: 'a2', created_at: '2026-07-11T10:00:00Z', type: 'note', source: 'glofox', note: 'Left at the front desk.' },
      { id: 'a3', created_at: '2026-07-10T10:00:00Z', type: 'note', author: 'staff', leftByPerson: true },
    ])
    expect(tl.map((t) => t.leftByPerson)).toEqual([false, false, false])
  })
})

describe('timelineFilterGroup', () => {
  it('maps activity types to filter pills', () => {
    expect(timelineFilterGroup({ activityType: 'booking' })).toBe('classes')
    expect(timelineFilterGroup({ activityType: 'whatsapp_sent' })).toBe('messages')
    expect(timelineFilterGroup({ activityType: 'whatsapp_received' })).toBe('messages')
    expect(timelineFilterGroup({ activityType: 'sms_sent' })).toBe('messages')
    expect(timelineFilterGroup({ activityType: 'email' })).toBe('messages')
    expect(timelineFilterGroup({ activityType: 'note' })).toBe('notes')
    expect(timelineFilterGroup({ activityType: 'pipeline' })).toBe('system')
    expect(timelineFilterGroup({ activityType: 'task' })).toBe('system')
    expect(timelineFilterGroup({ activityType: 'call' })).toBe('system')
  })
})

// TIMELINEZONE.1 — the Timeline writes each row's time on the clock of the
// studio the row was filed at. This is the list of studios whose zones the
// contact page and the drawer's route read for it: one definition, so the two
// surfaces cannot drift.
describe('cardStudioIds (CONTACTDATES.1)', () => {
  it('names each studio a card on the contact page dates a record at, once', () => {
    const ids = cardStudioIds({
      conversations: [{ location_id: 'loc-wa' }, { location_id: 'loc-a' }],
      studioRows: [{ location_id: 'loc-a' }, { location_id: 'loc-b' }],
      un1tStudios: [{ locationId: 'loc-b' }, { locationId: 'loc-u' }],
      cancellationLink: { location_id: 'loc-cf' },
      person: { accounts: [{ locationId: 'loc-p' }, { locationId: null }] },
      consultRows: [[{ location_id: 'loc-k' }], [{ location_id: 'loc-g' }], null, [{ location_id: 'loc-a' }]],
    })
    expect(ids.sort()).toEqual(['loc-a', 'loc-b', 'loc-cf', 'loc-g', 'loc-k', 'loc-p', 'loc-u', 'loc-wa'])
  })

  it('nothing handed over, or rows with no studio, add nothing', () => {
    expect(cardStudioIds()).toEqual([])
    expect(cardStudioIds({ conversations: null, studioRows: [{ location_id: null }], un1tStudios: undefined, cancellationLink: null, person: null, consultRows: null })).toEqual([])
  })
})

describe('timelineStudioIds (TIMELINEZONE.1)', () => {
  it('names each studio a note or an activity was filed at, once', () => {
    const notes = [{ id: 'n1', location_id: 'loc-a' }, { id: 'n2', location_id: 'loc-b' }]
    const activities = [{ id: 'a1', location_id: 'loc-b' }, { id: 'a2', location_id: 'loc-c' }]
    expect(timelineStudioIds({ notes, activities }).sort()).toEqual(['loc-a', 'loc-b', 'loc-c'])
  })

  it("adds the studios of a grouped person's merged rows", () => {
    const person = { timeline: [{ locationId: 'loc-d' }, { locationId: 'loc-a' }, { locationId: null }] }
    expect(timelineStudioIds({ notes: [{ id: 'n1', location_id: 'loc-a' }], activities: [], person }).sort()).toEqual(['loc-a', 'loc-d'])
  })

  it('a row with no studio adds nothing, and no rows means no studios', () => {
    expect(timelineStudioIds({ notes: [{ id: 'n1', location_id: null }], activities: [{ id: 'a1' }] })).toEqual([])
    expect(timelineStudioIds({ notes: null, activities: undefined, person: null })).toEqual([])
    expect(timelineStudioIds()).toEqual([])
  })
})

describe('deriveNeedsAttention', () => {
  const base = { pipeline_stage_slug: 'first_class', trial_credits_remaining: 2, next_class_at: null }
  it('flags funnel contact with credits but no next class', () => {
    const items = deriveNeedsAttention({ contact: base, arrearsCents: 0, openTasks: [] })
    expect(items).toEqual([expect.objectContaining({ key: 'no_next_class', tone: 'danger' })])
  })
  it('does not flag when a next class is booked', () => {
    const items = deriveNeedsAttention({
      contact: { ...base, next_class_at: '2026-07-15T07:00:00Z' }, arrearsCents: 0, openTasks: [],
    })
    expect(items).toEqual([])
  })
  it('does not flag no_next_class off the funnel', () => {
    const items = deriveNeedsAttention({
      contact: { ...base, pipeline_stage_slug: 'member' }, arrearsCents: 0, openTasks: [],
    })
    expect(items).toEqual([])
  })
  it('flags arrears', () => {
    const items = deriveNeedsAttention({ contact: { ...base, next_class_at: 'x' }, arrearsCents: 4900, openTasks: [] })
    expect(items).toEqual([expect.objectContaining({ key: 'arrears', tone: 'danger' })])
  })
  it('overdue true with arrearsCents 0 still raises the Payment overdue item', () => {
    const items = deriveNeedsAttention({ contact: { ...base, next_class_at: 'x' }, arrearsCents: 0, openTasks: [], overdue: true })
    expect(items).toEqual([expect.objectContaining({ key: 'arrears', label: 'Payment overdue', tone: 'danger' })])
  })
  it('overdue true and arrears > 0 raises the item once', () => {
    const items = deriveNeedsAttention({ contact: { ...base, next_class_at: 'x' }, arrearsCents: 4900, openTasks: [], overdue: true })
    expect(items.filter((i) => i.key === 'arrears')).toHaveLength(1)
  })
  // The chase-list is Glofox's, so only the Glofox part may say "on the list".
  const arrearsDetail = (args) => deriveNeedsAttention({ contact: { ...base, next_class_at: 'x' }, openTasks: [], ...args }).find((i) => i.key === 'arrears')?.detail
  it('Glofox arrears only: "On the Overdue chase-list"', () => {
    expect(arrearsDetail({ arrearsCents: 4900, glofoxArrearsCents: 4900 })).toBe('On the Overdue chase-list')
    expect(arrearsDetail({ arrearsCents: 4900 })).toBe('On the Overdue chase-list')
  })
  it('un1t.online only (flag, amount reported or not): "Past due on un1t.online", never the chase-list', () => {
    expect(arrearsDetail({ arrearsCents: 0, glofoxArrearsCents: 0, overdue: true })).toBe('Past due on un1t.online')
    // the merged total includes un1t's EUR, but the Glofox part is 0
    expect(arrearsDetail({ arrearsCents: 8900, glofoxArrearsCents: 0, overdue: true })).toBe('Past due on un1t.online')
  })
  it('both: the two details are joined', () => {
    expect(arrearsDetail({ arrearsCents: 12900, glofoxArrearsCents: 4000, overdue: true })).toBe('On the Overdue chase-list · Past due on un1t.online')
  })
  it('overdue defaults to false', () => {
    expect(deriveNeedsAttention({ contact: { ...base, next_class_at: 'x' }, arrearsCents: 0, openTasks: [] })).toEqual([])
  })
  it('flags overdue tasks (due_date <= todayStr)', () => {
    const items = deriveNeedsAttention({
      contact: { ...base, next_class_at: 'x' }, arrearsCents: 0,
      openTasks: [{ id: 't1', subject: 'Call', due_date: '2026-07-10' }], todayStr: '2026-07-13',
    })
    expect(items).toEqual([expect.objectContaining({ key: 'task_overdue', tone: 'warn' })])
  })
  it('skips overdue detection without todayStr', () => {
    const items = deriveNeedsAttention({
      contact: { ...base, next_class_at: 'x' }, arrearsCents: 0,
      openTasks: [{ id: 't1', subject: 'Call', due_date: '2026-07-10' }],
    })
    expect(items).toEqual([])
  })
})

describe('studioNameMap (CARDLENS.2)', () => {
  const row = (id, name) => ({ location_id: id, location: { name } })
  it('maps each studio to a short name when the person has two or more', () => {
    expect(studioNameMap([row('s', 'UN1T Stillorgan'), row('h', 'UN1T Hatch Street')]))
      .toEqual({ s: 'Stillorgan', h: 'Hatch Street' })
  })
  it('is empty for a person with one studio, so no tag renders', () => {
    expect(studioNameMap([row('s', 'UN1T Stillorgan')])).toEqual({})
    expect(studioNameMap([])).toEqual({})
    expect(studioNameMap(null)).toEqual({})
  })
  it('keeps full names when they share no leading word', () => {
    expect(studioNameMap([row('a', 'CCF Autos'), row('s', 'UN1T Stillorgan')]))
      .toEqual({ a: 'CCF Autos', s: 'UN1T Stillorgan' })
  })
  it('never shortens a name to nothing', () => {
    expect(studioNameMap([row('a', 'UN1T'), row('b', 'UN1T Hatch Street')]))
      .toEqual({ a: 'UN1T', b: 'UN1T Hatch Street' })
  })
})
