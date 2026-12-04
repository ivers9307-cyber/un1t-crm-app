// MCPAGENT.4 — a brief's display rules, once, for the web page and the phone
// screen (Review Focus 5: the phone shows exactly what the web page shows).
import { describe, it, expect } from 'vitest'
import {
  BRIEF_PLAIN_NOTICE, BRIEF_EMPTY_BODY, BRIEF_GROUP_EMPTY, BRIEF_GROUPED_EMPTY_BODY, BRIEF_GROUPED_EMPTY_PARTIAL_BODY,
  BRIEF_FOOTER_LIST, BRIEF_BUTTON_LABEL, BRIEF_SUMMARY_LABEL, BRIEF_ADVICE_LABEL, BRIEF_PREPARED_BY,
  formatBriefDate, isBriefNotesGroup, briefSections, BRIEF_QUIET_STEM,
} from './brief-view.js'

const doc = (over = {}) => ({
  kind: 'todays_classes',
  title: "Today's classes",
  local_date: '2026-12-02',
  studio_name: 'Test Studio',
  agent_name: 'Morning Agent',
  plain: false,
  empty: false,
  summary: 'Two classes are nearly full.',
  groups: [],
  items: [
    { id: 'c1', group_id: null, title: '06:30 Strength', tags: [], meta: ['18 of 20 booked', 'Coach: Sam'], advice: 'Offer the two free places to the waitlist.' },
    { id: 'c2', group_id: null, title: '18:00 Conditioning', tags: [], meta: ['4 of 20 booked'], advice: null },
  ],
  ...over,
})

const grouped = (over = {}) => doc({
  kind: 'sales_brief',
  title: 'Sales brief',
  summary: 'Two people to speak to today.',
  groups: [
    { id: 'c1', title: '06:30 Strength' },
    { id: 'c2', title: '12:15 Conditioning' },
    { id: 'c3', title: '18:00 HYROX', note: 'and 3 more' },
  ],
  items: [
    { id: 'c1:p1', group_id: 'c1', title: 'Person One', tags: ['Final trial class', 'Free trial'], meta: ['Classes attended: 2'], advice: 'Catch her before the warm-up.' },
    { id: 'c3:p2', group_id: 'c3', title: 'Person Two', tags: ['Class pack, 1 credit left'], meta: ['Credits: unknown'], advice: null },
    { id: 'c3:p1', group_id: 'c3', title: 'Person One', tags: ['Final trial class', 'Free trial'], meta: ['Classes attended: 2'], advice: null },
  ],
  ...over,
})

const NOTES = { id: '_notes', title: 'Not everything could be read today', note: 'Some facts are marked unknown.' }

describe('the copy', () => {
  it('is the wording the email and the web page have always used', () => {
    expect(BRIEF_PLAIN_NOTICE).toBe("Today's brief is the plain list: the suggestions could not be prepared.")
    expect(BRIEF_EMPTY_BODY).toBe('Nobody to flag today.')
    expect(BRIEF_GROUP_EMPTY).toBe('Nobody to flag')
    expect(BRIEF_GROUPED_EMPTY_BODY).toBe("Nobody to flag in today's classes.")
    expect(BRIEF_GROUPED_EMPTY_PARTIAL_BODY).toBe('Nobody to flag from what could be read today.')
    expect(BRIEF_FOOTER_LIST).toBe("Sent to the people on this brief's list.")
    expect(BRIEF_BUTTON_LABEL).toBe('Open in the CRM')
    expect(BRIEF_SUMMARY_LABEL).toBe('Summary')
    expect(BRIEF_ADVICE_LABEL).toBe('Suggested approach')
    expect(BRIEF_PREPARED_BY).toBe('Prepared by')
  })
})

describe('formatBriefDate', () => {
  it('reads the studio\'s day from the string', () => {
    expect(formatBriefDate('2026-12-02')).toBe('Wednesday 2 December')
    expect(formatBriefDate('2026-12-02', { year: true })).toBe('Wednesday 2 December 2026')
  })
  it('hands back what is not a real date', () => {
    expect(formatBriefDate('2026-02-30')).toBe('2026-02-30')
    expect(formatBriefDate('x')).toBe('x')
    expect(formatBriefDate(null)).toBe('')
  })
})

describe('isBriefNotesGroup', () => {
  it('an id beginning with "_", a note, nobody under it', () => {
    expect(isBriefNotesGroup(NOTES)).toBe(true)
    expect(isBriefNotesGroup(NOTES, 1)).toBe(false)
    expect(isBriefNotesGroup({ id: '_x', title: 'Odd' })).toBe(false)
    expect(isBriefNotesGroup({ id: '_x', note: '   ' })).toBe(false)
    expect(isBriefNotesGroup({ id: 'c1', note: 'and 3 more' })).toBe(false)
    expect(isBriefNotesGroup(null)).toBe(false)
  })
})

describe('briefSections', () => {
  it('an ungrouped brief: the summary, then every item loose, in order', () => {
    const s = briefSections(doc())
    expect(s.notice).toBeNull()
    expect(s.summary).toBe('Two classes are nearly full.')
    expect(s.emptyBody).toBeNull()
    expect(s.groups).toEqual([])
    expect(s.loose).toEqual([
      { id: 'c1', group_id: null, title: '06:30 Strength', tags: [], meta: ['18 of 20 booked', 'Coach: Sam'], advice: 'Offer the two free places to the waitlist.' },
      { id: 'c2', group_id: null, title: '18:00 Conditioning', tags: [], meta: ['4 of 20 booked'], advice: null },
    ])
  })

  it('a grouped brief: every group in order with its own items, a class with nobody says so', () => {
    const s = briefSections(grouped())
    expect(s.summary).toBe('Two people to speak to today.')
    expect(s.emptyBody).toBeNull()
    expect(s.loose).toEqual([])
    expect(s.groups.map((g) => [g.id, g.title, g.note, g.items.map((i) => i.title), g.isNotes, g.emptyLine])).toEqual([
      ['c1', '06:30 Strength', null, ['Person One'], false, null],
      ['c2', '12:15 Conditioning', null, [], false, BRIEF_GROUP_EMPTY],
      ['c3', '18:00 HYROX', 'and 3 more', ['Person Two', 'Person One'], false, null],
    ])
    expect(s.groups[0].items[0]).toEqual({
      id: 'c1:p1', group_id: 'c1', title: 'Person One', tags: ['Final trial class', 'Free trial'], meta: ['Classes attended: 2'], advice: 'Catch her before the warm-up.',
    })
  })

  it('a plain brief: the notice, no summary, the items as stored', () => {
    const s = briefSections(doc({ plain: true, summary: 'ignored', items: [{ id: 'c1', title: '06:30 Strength', meta: [], advice: null }] }))
    expect(s.notice).toBe(BRIEF_PLAIN_NOTICE)
    expect(s.summary).toBeNull()
    expect(s.emptyBody).toBeNull()
    expect(s.loose.map((i) => i.title)).toEqual(['06:30 Strength'])
  })

  it('a plain grouped brief: the notice and the groups', () => {
    const s = briefSections(grouped({ plain: true, summary: null }))
    expect(s.notice).toBe(BRIEF_PLAIN_NOTICE)
    expect(s.summary).toBeNull()
    expect(s.groups).toHaveLength(3)
  })

  it('an empty ungrouped brief: its one line and nothing else', () => {
    expect(briefSections(doc({ empty: true, items: [], summary: null }))).toEqual({
      notice: null, summary: null, emptyBody: BRIEF_EMPTY_BODY, groups: [], loose: [], headline: null, stats: [], sections: [],
    })
  })

  it('an empty brief shows no notice, no summary and no item, whatever is stored', () => {
    const s = briefSections(doc({ empty: true, plain: true, summary: 'stored' }))
    expect(s).toEqual({ notice: null, summary: null, emptyBody: BRIEF_EMPTY_BODY, groups: [], loose: [], headline: null, stats: [], sections: [] })
    const g = briefSections(grouped({ empty: true }))
    expect(g.groups.every((group) => group.items.length === 0)).toBe(true)
    expect(g.loose).toEqual([])
  })

  it('an empty grouped brief: the classes line, then every class with nobody', () => {
    const s = briefSections(grouped({ empty: true, items: [], summary: null }))
    expect(s.emptyBody).toBe(BRIEF_GROUPED_EMPTY_BODY)
    expect(s.groups.map((g) => g.emptyLine)).toEqual([BRIEF_GROUP_EMPTY, BRIEF_GROUP_EMPTY, BRIEF_GROUP_EMPTY])
    expect(s.groups[2].note).toBe('and 3 more')
  })

  it('a notes group shows its heading and its note, never Nobody to flag', () => {
    const base = grouped()
    const s = briefSections({ ...base, groups: [...base.groups, NOTES] })
    expect(s.groups[3]).toEqual({ id: '_notes', title: NOTES.title, note: NOTES.note, items: [], isNotes: true, emptyLine: null })
    expect(s.groups.filter((g) => g.emptyLine)).toHaveLength(1)
    expect(s.emptyBody).toBeNull()
  })

  it('an empty brief with a notes group: the partial line, and the classes still say nobody', () => {
    const base = grouped({ empty: true, items: [], summary: null })
    const s = briefSections({ ...base, groups: [...base.groups, NOTES] })
    expect(s.emptyBody).toBe(BRIEF_GROUPED_EMPTY_PARTIAL_BODY)
    expect(s.groups.map((g) => g.emptyLine)).toEqual([BRIEF_GROUP_EMPTY, BRIEF_GROUP_EMPTY, BRIEF_GROUP_EMPTY, null])
  })

  it('a "_" group with no note is a class with nobody', () => {
    const s = briefSections({ ...grouped({ empty: true, items: [], summary: null }), groups: [{ id: '_x', title: 'Odd' }] })
    expect(s.emptyBody).toBe(BRIEF_GROUPED_EMPTY_BODY)
    expect(s.groups).toEqual([{ id: '_x', title: 'Odd', note: null, items: [], isNotes: false, emptyLine: BRIEF_GROUP_EMPTY }])
  })

  it('a "_" group with a note and somebody under it is a class', () => {
    const s = briefSections(grouped({ groups: [{ id: '_n', title: 'T', note: 'n' }], items: [{ id: 'a', group_id: '_n', title: 'P' }] }))
    expect(s.groups[0].isNotes).toBe(false)
    expect(s.groups[0].emptyLine).toBeNull()
    expect(s.groups[0].items.map((i) => i.title)).toEqual(['P'])
  })

  it('an item whose group is not on the brief is loose, after the groups', () => {
    const base = grouped()
    const s = briefSections({ ...base, items: [...base.items, { id: 'zz', group_id: 'gone', title: 'Stray Person', tags: [], meta: [], advice: null }] })
    expect(s.loose.map((i) => i.title)).toEqual(['Stray Person'])
    expect(s.groups.flatMap((g) => g.items).map((i) => i.title)).not.toContain('Stray Person')
  })

  it('keeps only the tags, lines and advice that say something', () => {
    const s = briefSections(grouped({
      groups: [null, 'x', { id: 'c1', title: 'Class' }, { title: 'no id' }],
      items: [null, 'x', { id: 'c1:p1', group_id: 'c1', title: 'P', tags: [null, 7, ' ', 'Ok'], meta: null, advice: '   ' }],
    }))
    expect(s.groups).toHaveLength(1)
    expect(s.groups[0].items).toEqual([{ id: 'c1:p1', group_id: 'c1', title: 'P', tags: ['Ok'], meta: [], advice: null }])
  })

  it('reads nothing without failing', () => {
    const nothing = { notice: null, summary: null, emptyBody: null, groups: [], loose: [], headline: null, stats: [], sections: [] }
    expect(briefSections(null)).toEqual(nothing)
    expect(briefSections(undefined)).toEqual(nothing)
    expect(briefSections('x')).toEqual(nothing)
    expect(briefSections({ title: 'T', local_date: 'x', items: null, groups: 'no', summary: 9 })).toEqual(nothing)
  })
})

describe('briefSections: sections (SALESBRIEF.2)', () => {
  const CONTACT = '00000000-0000-4000-8000-0000000000a1'
  const laidOut = (over = {}) => grouped({
    headline: '2 to speak to today, 1 to chase',
    stats: [{ value: 2, label: 'in the room today' }, { value: 1, label: 'to chase, not booked in' }, { value: -1, label: 'bad' }, { value: 3 }, 'x'],
    sections: [
      { id: 'room', title: 'In the room today', sub: 'Speak to these people at their class.' },
      { id: 'chase', title: 'Chase today', sub: 'A message or a call.' },
      { id: 'last', title: 'Last brief' },
    ],
    groups: [
      { id: 'c1', section_id: 'room', title: '06:30 Strength' },
      { id: 'c2', section_id: 'room', title: '12:15 Conditioning' },
      { id: 'c4', section_id: 'room', title: '17:00 Engine' },
      { id: 'c3', section_id: 'room', title: '18:00 HYROX', note: 'and 3 more' },
      { id: '_chase', section_id: 'chase', title: 'Not booked in' },
      { id: '_last', section_id: 'last', title: 'Tuesday 1 December: 5 people flagged', stats: [{ value: 4, label: 'came' }, { value: 1, label: 'missed' }], lines: ['Missed: Person Nine', ' '] },
      NOTES,
    ],
    items: [
      { id: 'c1:p1', group_id: 'c1', contact_id: CONTACT, title: 'Person One', tags: ['Free trial'], alerts: ['Trial ends tomorrow', ' '], meta: ['Trial: day 6, ends Thu 3 Dec'], advice: 'Book her next class.' },
      { id: 'c3:p2', group_id: 'c3', title: 'Person Two', tags: ['Class pack, 1 credit left'], meta: [], advice: null },
      { id: '_chase:p3', group_id: '_chase', contact_id: CONTACT, title: 'Person Three', tags: [], alerts: ['Missed first class, Tue 1 Dec', 'Nothing booked'], meta: [], advice: null },
    ],
    ...over,
  })

  it('carries the headline and only the counts that are whole numbers with a label', () => {
    const s = briefSections(laidOut())
    expect(s.headline).toBe('2 to speak to today, 1 to chase')
    expect(s.stats).toEqual([{ value: 2, label: 'in the room today' }, { value: 1, label: 'to chase, not booked in' }])
  })

  it('lays the groups out in the brief\'s own sections, and what names no section goes last, untitled', () => {
    const s = briefSections(laidOut())
    expect(s.sections.map((section) => [section.id, section.title, section.sub])).toEqual([
      ['room', 'In the room today', 'Speak to these people at their class.'],
      ['chase', 'Chase today', 'A message or a call.'],
      ['last', 'Last brief', null],
      [null, '', null],
    ])
    expect(s.sections[3].groups.map((group) => group.id)).toEqual(['_notes'])
  })

  it('folds the classes with nobody into one line, so a quiet day is not a column of empty headings', () => {
    const [room] = briefSections(laidOut()).sections
    expect(room.groups.map((group) => group.title)).toEqual(['06:30 Strength', '18:00 HYROX'])
    expect(room.quietLine).toBe(`${BRIEF_QUIET_STEM}12:15 Conditioning, 17:00 Engine`)
    expect(BRIEF_QUIET_STEM).toBe('Nobody to flag: ')
  })

  it('an item carries its alerts apart from its tags, and its contact id', () => {
    const s = briefSections(laidOut())
    const one = s.sections[0].groups[0].items[0]
    expect(one.tags).toEqual(['Free trial'])
    expect(one.alerts).toEqual(['Trial ends tomorrow'])
    expect(one.contact_id).toBe(CONTACT)
    const two = s.sections[0].groups[1].items[0]
    expect(two.alerts).toEqual([])
    expect(two.contact_id).toBeNull()
  })

  it('a group of counts and lines is never "Nobody to flag" and is never folded away', () => {
    const s = briefSections(laidOut())
    const [last] = s.sections[2].groups
    expect(last.emptyLine).toBeNull()
    expect(last.stats).toEqual([{ value: 4, label: 'came' }, { value: 1, label: 'missed' }])
    expect(last.lines).toEqual(['Missed: Person Nine'])
    expect(s.sections[2].quietLine).toBeNull()
  })

  it('a section with nothing under it is left out', () => {
    const base = laidOut()
    const s = briefSections({ ...base, groups: base.groups.filter((group) => group.id !== '_chase'), items: base.items.slice(0, 2) })
    expect(s.sections.map((section) => section.id)).toEqual(['room', 'last', null])
  })

  it('a brief stored before sections is one untitled section holding every group, each as it always was', () => {
    const s = briefSections(grouped())
    expect(s.sections).toHaveLength(1)
    expect(s.sections[0]).toMatchObject({ id: null, title: '', sub: null, quietLine: null })
    expect(s.sections[0].groups.map((group) => [group.id, group.emptyLine])).toEqual([['c1', null], ['c2', BRIEF_GROUP_EMPTY], ['c3', null]])
    expect(s.headline).toBeNull()
    expect(s.stats).toEqual([])
  })

  it('an empty brief keeps its sections and shows no person', () => {
    const s = briefSections(laidOut({ empty: true }))
    expect(s.sections.flatMap((section) => section.groups).flatMap((group) => group.items)).toEqual([])
    expect(s.sections[0].quietLine).toBe(`${BRIEF_QUIET_STEM}06:30 Strength, 12:15 Conditioning, 17:00 Engine, 18:00 HYROX`)
  })
})


// BRIEFSHARE.1 — a report brief as a WhatsApp message a person sends by hand.
describe('briefShareText', async () => {
  const { briefShareText, whatsappShareUrl } = await import('./brief-view.js')
  const report = (over = {}) => doc({
    kind: 'business_brief',
    title: 'Weekly business brief',
    local_date: '2026-12-07',
    report: true,
    headline: '183 active members, up 3',
    summary: 'Active members rose by 3.   Two more members paused.',
    stats: [{ value: 183, label: 'active members, up 3' }, { value: 7, label: 'paused, up 2' }],
    sections: [{ id: 'week', title: 'Week of Mon 30 Nov to Sun 6 Dec', sub: 'Each number against the week before.' }],
    groups: [
      { id: '_members', section_id: 'week', title: 'Members', lines: ['Active members: 183, up 3 on last week (180)', 'Net this week: up 3 (6 joined, 3 cancelled)'] },
      { id: 'pauses', section_id: 'week', title: 'Pauses', lines: ['Paused now: 7 (no figure for last week yet)'] },
      { id: 'studio', section_id: 'week', title: 'Studio', lines: [] },
      { id: '_notes', title: 'Not everything could be read', note: 'Class visits could not be read.' },
    ],
    items: [],
    ...over,
  })

  it('is the title, where and when, the headline, the summary, then each heading with its lines', () => {
    expect(briefShareText(report())).toBe([
      '*Weekly business brief*\nTest Studio · Monday 7 December 2026',
      '183 active members, up 3',
      'Active members rose by 3. Two more members paused.',
      '*Week of Mon 30 Nov to Sun 6 Dec*',
      '*Members*\nActive members: 183, up 3 on last week (180)\nNet this week: up 3 (6 joined, 3 cancelled)',
      '*Pauses*\nPaused now: 7 (no figure for last week yet)',
      '*Not everything could be read*\nClass visits could not be read.',
    ].join('\n\n'))
  })

  it('leaves out the tiles (each repeats a line) and a heading with nothing under it', () => {
    const out = briefShareText(report())
    expect(out).not.toContain('paused, up 2')
    expect(out).not.toContain('*Studio*')
  })

  it('is null for every brief that is not a report, so a brief that names people is never shared', () => {
    expect(briefShareText(doc())).toBeNull()
    expect(briefShareText(grouped())).toBeNull()
    // Only the stored flag counts: a people brief that merely has lines is still not a report.
    expect(briefShareText(grouped({ report: 'true' }))).toBeNull()
    expect(briefShareText(null)).toBeNull()
    expect(briefShareText(undefined)).toBeNull()
  })

  it('never carries an item, even if a report doc somehow stored one', () => {
    const out = briefShareText(report({ items: [{ id: 'x', group_id: '_members', title: 'Person One', tags: [], meta: ['Phone 0851234567'], advice: 'Call her.' }] }))
    expect(out).not.toMatch(/Person One|0851234567|Call her/)
  })

  it('a star in a heading cannot break the bold, and a report with no summary has none', () => {
    const out = briefShareText(report({ title: 'Weekly *business* brief', summary: null }))
    expect(out.startsWith('*Weekly business brief*\n')).toBe(true)
    expect(out).not.toContain('rose by 3')
  })

  it('whatsappShareUrl is WhatsApp\'s own link with no recipient and the text encoded', () => {
    expect(whatsappShareUrl('*A & B*\nup 3 · 50%')).toBe('https://wa.me/?text=*A%20%26%20B*%0Aup%203%20%C2%B7%2050%25')
    expect(new URL(whatsappShareUrl(briefShareText(report()))).searchParams.get('text')).toBe(briefShareText(report()))
  })
})
