// MCPAGENT.2 — the brief document: facts from code, order and advice from the model.
// MCPAGENT.3 — a grouped document: the order is code's too, the model gives advice only.
import { describe, it, expect } from 'vitest'
import { briefResultSchema, buildBriefDoc, BRIEF_TAGS_MAX } from './brief-doc'

const kind = { key: 'todays_classes', title: ({ studio }) => `Today's classes at ${studio.name}` }
const studio = { id: '00000000-0000-4000-8000-0000000000a2', name: 'Test Studio' }
const agent = { name: 'Test Agent' }
const localDate = '2026-12-02'
const facts = [
  { id: 'a', title: '06:15 Strength', meta: ['12 booked', 'Coach: Sam'] },
  { id: 'b', title: '09:30 Conditioning', meta: ['4 booked'] },
  { id: 'c', title: '18:30 HYROX', meta: [] },
]
const build = (over = {}) => buildBriefDoc({ kind, studio, agent, localDate, facts, modelResult: null, ...over })

describe('briefResultSchema', () => {
  it('accepts the ModelResult shape', () => {
    const parsed = briefResultSchema.safeParse({ summary: 'Three classes.', items: [{ id: 'a', advice: 'Say hello.' }] })
    expect(parsed.success).toBe(true)
  })

  it('refuses a summary over 400, advice over 240, and more than 50 items', () => {
    expect(briefResultSchema.safeParse({ summary: 'x'.repeat(401), items: [] }).success).toBe(false)
    expect(briefResultSchema.safeParse({ summary: '', items: [{ id: 'a', advice: 'x'.repeat(241) }] }).success).toBe(false)
    const many = Array.from({ length: 51 }, (_, i) => ({ id: `i${i}`, advice: '' }))
    expect(briefResultSchema.safeParse({ summary: '', items: many }).success).toBe(false)
  })

  it('refuses a missing summary or an item without an id', () => {
    expect(briefResultSchema.safeParse({ items: [] }).success).toBe(false)
    expect(briefResultSchema.safeParse({ summary: '', items: [{ advice: 'x' }] }).success).toBe(false)
  })
})

describe('buildBriefDoc', () => {
  it('builds the plain doc when there is no model result', () => {
    const doc = build()
    expect(doc).toEqual({
      kind: 'todays_classes',
      title: "Today's classes at Test Studio",
      local_date: '2026-12-02',
      studio_name: 'Test Studio',
      agent_name: 'Test Agent',
      plain: true,
      empty: false,
      summary: null,
      groups: [],
      items: [
        { id: 'a', group_id: null, title: '06:15 Strength', tags: [], meta: ['12 booked', 'Coach: Sam'], advice: null },
        { id: 'b', group_id: null, title: '09:30 Conditioning', tags: [], meta: ['4 booked'], advice: null },
        { id: 'c', group_id: null, title: '18:30 HYROX', tags: [], meta: [], advice: null },
      ],
    })
  })

  it('passes the studio and the local date to the kind title', () => {
    const seen = []
    build({ kind: { key: 'k', title: (arg) => { seen.push(arg); return 'T' } } })
    expect(seen).toEqual([{ studio, localDate }])
  })

  it('marks an empty doc when gather returned nothing', () => {
    const doc = build({ facts: [] })
    expect(doc.empty).toBe(true)
    expect(doc.items).toEqual([])
    expect(build().empty).toBe(false)
  })

  it('takes the model order and its advice', () => {
    const doc = build({ modelResult: { summary: 'Start with the evening.', items: [{ id: 'c', advice: 'Busy one.' }, { id: 'a', advice: 'Quiet.' }, { id: 'b', advice: 'Small group.' }] } })
    expect(doc.plain).toBe(false)
    expect(doc.summary).toBe('Start with the evening.')
    expect(doc.items.map((i) => [i.id, i.advice])).toEqual([['c', 'Busy one.'], ['a', 'Quiet.'], ['b', 'Small group.']])
  })

  it('drops an id gather never produced (Review Focus 3)', () => {
    const doc = build({ modelResult: { summary: 's', items: [{ id: 'zzz', advice: 'Invented person.' }, { id: 'b', advice: 'Real.' }] } })
    expect(doc.items.map((i) => i.id)).toEqual(['b', 'a', 'c'])
    expect(JSON.stringify(doc)).not.toContain('Invented person.')
  })

  it('keeps the first of a repeated id and drops the rest (Review Focus 3)', () => {
    const doc = build({ modelResult: { summary: 's', items: [{ id: 'b', advice: 'First.' }, { id: 'b', advice: 'Second.' }, { id: 'a', advice: 'A.' }] } })
    expect(doc.items.map((i) => i.id)).toEqual(['b', 'a', 'c'])
    expect(doc.items[0].advice).toBe('First.')
    expect(JSON.stringify(doc)).not.toContain('Second.')
  })

  it('appends the facts the model left out, in facts order, without advice', () => {
    const doc = build({ modelResult: { summary: 's', items: [{ id: 'c', advice: 'Only this.' }] } })
    expect(doc.items.map((i) => [i.id, i.advice])).toEqual([['c', 'Only this.'], ['a', null], ['b', null]])
  })

  it('renders title and meta from the facts, never from the model', () => {
    const doc = build({ modelResult: { summary: 's', items: [{ id: 'a', advice: 'x', title: 'Hacked', meta: ['Hacked'] }] } })
    expect(doc.items[0]).toEqual({ id: 'a', group_id: null, title: '06:15 Strength', tags: [], meta: ['12 booked', 'Coach: Sam'], advice: 'x' })
  })

  it('trims summary and advice and removes control characters', () => {
    const doc = build({ modelResult: { summary: '  Two\u0000 lines\nhere\u001b[31m \u007f ', items: [{ id: 'a', advice: '\t Ask\r\nher\u0007 now  ' }] } })
    expect(doc.summary).toBe('Two lines here[31m')
    expect(doc.items[0].advice).toBe('Ask her now')
  })

  describe('model text never carries a link', () => {
    const cleaned = (advice, summary = 'Three classes.') => {
      const doc = build({ modelResult: { summary, items: [{ id: 'a', advice }] } })
      return { advice: doc.items[0].advice, summary: doc.summary }
    }

    it('removes a URL in the middle of a sentence', () => {
      expect(cleaned('Check https://evil.example/login?next=1 before the 09:30 class.').advice).toBe('Check before the 09:30 class.')
    })

    it('removes a URL at the end, and keeps the full stop', () => {
      expect(cleaned('Greet the new member, details at http://evil.example/a.').advice).toBe('Greet the new member, details at.')
      expect(cleaned('Details: HTTPS://EVIL.EXAMPLE').advice).toBe('Details:')
    })

    it('removes the www form and a mailto', () => {
      expect(cleaned('Book at www.evil.example/offer today.').advice).toBe('Book at today.')
      expect(cleaned('Write to mailto:someone@evil.example now.').advice).toBe('Write to now.')
      expect(cleaned('Go to WWW.Evil.Example').advice).toBe('Go to')
    })

    it('removes every link, and any other scheme', () => {
      expect(cleaned('See https://a.example and www.b.example, or ftp://c.example/file (now).').advice).toBe('See and, or (now).')
    })

    it('removes bare host names, email addresses and addresses hidden with invisible characters', () => {
      expect(cleaned('Book at evil.example/offer today.').advice).toBe('Book at today.')
      expect(cleaned('Go to un1t.online now.').advice).toBe('Go to now.')
      expect(cleaned('Write to someone@evil.example about it.').advice).toBe('Write to about it.')
      expect(cleaned('See ev\u200bil.exa\u00admple/x for more.').advice).toBe('See for more.')
      expect(cleaned('Try ht\u200btps://evil.example now.').advice).toBe('Try now.')
    })

    it('leaves ordinary dotted words alone', () => {
      expect(cleaned('Ask at 6.30 p.m. about the 3.5 kg bells, e.g. after class.').advice).toBe('Ask at 6.30 p.m. about the 3.5 kg bells, e.g. after class.')
    })

    it('a line that was only a link is stored as null', () => {
      expect(cleaned('https://evil.example').advice).toBeNull()
      expect(cleaned('Say hello.', ' www.evil.example ').summary).toBeNull()
    })

    it('cleans the summary the same way', () => {
      expect(cleaned('Say hello.', 'Busy morning, see https://evil.example/x for more.').summary).toBe('Busy morning, see for more.')
    })

    it('leaves ordinary text alone: times, ratios and a full stop', () => {
      expect(cleaned('The 09:30 is 4/12 full. Say hello to Sam: first class.').advice).toBe('The 09:30 is 4/12 full. Say hello to Sam: first class.')
    })

    it('never touches a fact: titles and meta come from the CRM', () => {
      const doc = buildBriefDoc({
        kind, studio, agent, localDate,
        facts: [{ id: 'a', title: 'Workshop www.un1t.example', meta: ['https://un1t.example/x'] }],
        modelResult: { summary: '', items: [{ id: 'a', advice: '' }] },
      })
      expect(doc.items[0]).toMatchObject({ title: 'Workshop www.un1t.example', meta: ['https://un1t.example/x'] })
    })
  })

  it('stores blank summary and blank advice as null', () => {
    const doc = build({ modelResult: { summary: '   ', items: [{ id: 'a', advice: ' \n ' }] } })
    expect(doc.summary).toBeNull()
    expect(doc.items[0].advice).toBeNull()
    expect(doc.plain).toBe(false)
  })

  it('falls back to the plain doc when the model result does not match the schema', () => {
    const doc = build({ modelResult: { summary: 'x'.repeat(401), items: [{ id: 'c', advice: 'x' }] } })
    expect(doc.plain).toBe(true)
    expect(doc.summary).toBeNull()
    expect(doc.items.map((i) => [i.id, i.advice])).toEqual([['a', null], ['b', null], ['c', null]])
  })

  it('does not share the meta array with the facts', () => {
    const doc = build()
    doc.items[0].meta.push('x')
    expect(facts[0].meta).toEqual(['12 booked', 'Coach: Sam'])
  })
})

describe('buildBriefDoc, grouped (MCPAGENT.3)', () => {
  const groups = [
    { id: 'c1', title: '06:15 Strength' },
    { id: 'c2', title: '09:30 Conditioning' },
    { id: 'c3', title: '18:30 HYROX' },
  ]
  const grouped = [
    { id: 'c1:p1', group_id: 'c1', title: 'Person One', tags: ['Final trial class', 'Free trial'], meta: ['Classes attended: 2'] },
    { id: 'c1:p2', group_id: 'c1', title: 'Person Two', tags: ['Class pack, 1 credit left'], meta: [] },
    { id: 'c2:p1', group_id: 'c2', title: 'Person One', tags: ['Final trial class', 'Free trial'], meta: ['Classes attended: 2'] },
  ]
  const buildGrouped = (over = {}) => build({ facts: grouped, groups, ...over })

  it('builds the plain grouped doc: groups in the given order, items in the facts order', () => {
    const doc = buildGrouped()
    expect(doc.plain).toBe(true)
    expect(doc.empty).toBe(false)
    expect(doc.groups).toEqual(groups)
    expect(doc.items).toEqual([
      { id: 'c1:p1', group_id: 'c1', title: 'Person One', tags: ['Final trial class', 'Free trial'], meta: ['Classes attended: 2'], advice: null },
      { id: 'c1:p2', group_id: 'c1', title: 'Person Two', tags: ['Class pack, 1 credit left'], meta: [], advice: null },
      { id: 'c2:p1', group_id: 'c2', title: 'Person One', tags: ['Final trial class', 'Free trial'], meta: ['Classes attended: 2'], advice: null },
    ])
  })

  it('keeps the facts order even when the model returns another one', () => {
    const doc = buildGrouped({ modelResult: { summary: 'Start with the evening.', items: [{ id: 'c2:p1', advice: 'Third.' }, { id: 'c1:p2', advice: 'Second.' }, { id: 'c1:p1', advice: 'First.' }] } })
    expect(doc.plain).toBe(false)
    expect(doc.summary).toBe('Start with the evening.')
    expect(doc.items.map((i) => [i.id, i.advice])).toEqual([['c1:p1', 'First.'], ['c1:p2', 'Second.'], ['c2:p1', 'Third.']])
  })

  it('an item the model said nothing about has no advice', () => {
    const doc = buildGrouped({ modelResult: { summary: 's', items: [{ id: 'c1:p2', advice: 'Only this.' }] } })
    expect(doc.items.map((i) => i.advice)).toEqual([null, 'Only this.', null])
  })

  it('one person in two classes is two items, and advice for one is not shown under the other (Review Focus 1)', () => {
    const doc = buildGrouped({ modelResult: { summary: 's', items: [{ id: 'c1:p1', advice: 'Catch her before the warm-up.' }] } })
    const [first, , second] = doc.items
    expect([first.id, first.group_id, first.advice]).toEqual(['c1:p1', 'c1', 'Catch her before the warm-up.'])
    expect([second.id, second.group_id, second.advice]).toEqual(['c2:p1', 'c2', null])
    expect(second.tags).toEqual(first.tags)
    expect(second.tags).not.toBe(first.tags)
  })

  it('matches advice by the exact id only: an unknown id and a repeat are ignored', () => {
    const doc = buildGrouped({ modelResult: { summary: 's', items: [
      { id: 'p1', advice: 'By person, not by item.' },
      { id: 'C1:P1', advice: 'Wrong case.' },
      { id: 'zzz', advice: 'Invented person.' },
      { id: 'c1:p2', advice: 'First.' },
      { id: 'c1:p2', advice: 'Second.' },
    ] } })
    expect(doc.items.map((i) => i.advice)).toEqual([null, 'First.', null])
    const stored = JSON.stringify(doc)
    for (const gone of ['By person', 'Wrong case', 'Invented person', 'Second.']) expect(stored).not.toContain(gone)
  })

  it('takes the title, tags, meta and group from the facts, never from the model', () => {
    const doc = buildGrouped({ modelResult: { summary: 's', items: [{ id: 'c1:p2', advice: 'x', title: 'Hacked', tags: ['Hacked'], group_id: 'c3', meta: ['Hacked'] }] } })
    expect(doc.items[1]).toEqual({ id: 'c1:p2', group_id: 'c1', title: 'Person Two', tags: ['Class pack, 1 credit left'], meta: [], advice: 'x' })
  })

  it('cleans the advice of links and control characters as in an ungrouped doc', () => {
    const doc = buildGrouped({ modelResult: { summary: 's', items: [{ id: 'c1:p1', advice: ' Ask\r\nher at www.evil.example now. ' }] } })
    expect(doc.items[0].advice).toBe('Ask her at now.')
  })

  it('drops a fact whose group is not in the list, or that names none', () => {
    const doc = buildGrouped({ facts: [
      ...grouped,
      { id: 'c9:p1', group_id: 'c9', title: 'Elsewhere', tags: [], meta: [] },
      { id: 'x', title: 'No group', meta: [] },
    ] })
    expect(doc.items.map((i) => i.id)).toEqual(['c1:p1', 'c1:p2', 'c2:p1'])
    expect(JSON.stringify(doc)).not.toContain('Elsewhere')
  })

  it('counts a repeated fact id once', () => {
    const doc = buildGrouped({ facts: [grouped[0], { ...grouped[0], title: 'Again' }, grouped[1]] })
    expect(doc.items.map((i) => [i.id, i.title])).toEqual([['c1:p1', 'Person One'], ['c1:p2', 'Person Two']])
  })

  it('keeps strings only as tags, cleaned of control characters, at most six', () => {
    expect(BRIEF_TAGS_MAX).toBe(6)
    const doc = buildGrouped({ facts: [{
      id: 'c1:p1', group_id: 'c1', title: 'Person One', meta: [],
      tags: [' One\u0000 ', 7, null, 'Two\nlines', '', ' \u200b ', { a: 1 }, 'Three', 'Four', 'Five', 'Six', 'Seven'],
    }] })
    expect(doc.items[0].tags).toEqual(['One', 'Two lines', 'Three', 'Four', 'Five', 'Six'])
  })

  it('a fact without tags has an empty list, and tags are not touched as links', () => {
    const doc = buildGrouped({ facts: [
      { id: 'c1:p1', group_id: 'c1', title: 'A', meta: [] },
      { id: 'c1:p2', group_id: 'c1', title: 'B', tags: 'Free trial', meta: [] },
      { id: 'c2:p1', group_id: 'c2', title: 'C', tags: ['un1t.online promo, nothing bought'], meta: [] },
    ] })
    expect(doc.items.map((i) => i.tags)).toEqual([[], [], ['un1t.online promo, nothing bought']])
  })

  it('does not share the tags array with the facts', () => {
    const doc = buildGrouped()
    doc.items[0].tags.push('x')
    expect(grouped[0].tags).toEqual(['Final trial class', 'Free trial'])
  })

  it('keeps a group note, and only id, title and note of a group', () => {
    const doc = buildGrouped({ groups: [
      { id: 'c1', title: '06:15 Strength', note: ' and 3\u0000 more ', booked: 12 },
      { id: 'c2', title: '09:30 Conditioning', note: '  ' },
      { id: 'c3', title: '18:30 HYROX', note: 5 },
    ] })
    expect(doc.groups).toEqual([
      { id: 'c1', title: '06:15 Strength', note: 'and 3 more' },
      { id: 'c2', title: '09:30 Conditioning' },
      { id: 'c3', title: '18:30 HYROX' },
    ])
  })

  it('leaves out a group without an id and the second of a repeated id', () => {
    const doc = buildGrouped({ groups: [{ id: 'c1', title: 'First' }, { title: 'No id' }, null, { id: 'c1', title: 'Again' }, { id: 'c2' }] })
    expect(doc.groups).toEqual([{ id: 'c1', title: 'First' }, { id: 'c2', title: '' }])
  })

  it('an empty grouped doc keeps its groups', () => {
    const doc = buildGrouped({ facts: [] })
    expect(doc.empty).toBe(true)
    expect(doc.items).toEqual([])
    expect(doc.groups).toEqual(groups)
  })

  it('is empty when every fact was dropped', () => {
    const doc = buildGrouped({ facts: [{ id: 'c9:p1', group_id: 'c9', title: 'Elsewhere', meta: [] }] })
    expect(doc.empty).toBe(true)
    expect(doc.items).toEqual([])
  })

  it('an empty groups list is still a grouped doc: nothing can be listed', () => {
    const doc = buildGrouped({ groups: [] })
    expect(doc.groups).toEqual([])
    expect(doc.items).toEqual([])
    expect(doc.empty).toBe(true)
  })

  it('an ungrouped doc ignores group_id and tags on its facts', () => {
    const doc = build({ facts: grouped })
    expect(doc.groups).toEqual([])
    expect(doc.items.map((i) => [i.group_id, i.tags])).toEqual([[null, []], [null, []], [null, []]])
  })
})

describe('buildBriefDoc, laid out (SALESBRIEF.2)', () => {
  const CONTACT = '00000000-0000-4000-8000-0000000000c1'
  const groups = [
    { id: 'c1', section_id: 'room', title: '06:15 Strength' },
    { id: '_chase', section_id: 'chase', title: 'Not booked in' },
    { id: '_last', section_id: 'last', title: 'Tuesday 1 December: 5 people flagged', stats: [{ value: 4, label: 'came' }, { value: 1.5, label: 'bad' }, { value: -1, label: 'bad' }, { value: 2 }], lines: ['Missed: Person Nine', 7, '  ', 'two\nlines'] },
  ]
  const facts = [
    { id: 'c1:p1', group_id: 'c1', contact_id: CONTACT, title: 'Person One', tags: ['Free trial'], alerts: ['Trial ends tomorrow', 3, 'a\u0000b'], meta: ['Trial: day 6'] },
    { id: '_chase:p2', group_id: '_chase', contact_id: 'not-an-id', title: 'Person Two', tags: [], alerts: [], meta: [] },
  ]
  const layout = {
    headline: '1 to speak to today,\n1 to chase',
    stats: [{ value: 1, label: 'in the room today' }, { value: 1, label: 'to chase, not booked in' }, { value: '1', label: 'no' }],
    sections: [{ id: 'room', title: 'In the room today', sub: 'Speak to them.' }, { id: 'chase', title: 'Chase today' }, { id: 'room', title: 'Twice' }, { title: 'no id' }],
  }
  const laidOut = (over = {}) => build({ facts, groups, layout, ...over })

  it('stores the headline, the counts and the sections, cleaned, and only what is a whole number or a string', () => {
    const doc = laidOut()
    expect(doc.headline).toBe('1 to speak to today, 1 to chase')
    expect(doc.stats).toEqual([{ value: 1, label: 'in the room today' }, { value: 1, label: 'to chase, not booked in' }])
    expect(doc.sections).toEqual([{ id: 'room', title: 'In the room today', sub: 'Speak to them.' }, { id: 'chase', title: 'Chase today' }])
  })

  it('a group keeps its section, its counts and its lines', () => {
    const doc = laidOut()
    expect(doc.groups).toEqual([
      { id: 'c1', title: '06:15 Strength', section_id: 'room' },
      { id: '_chase', title: 'Not booked in', section_id: 'chase' },
      { id: '_last', title: 'Tuesday 1 December: 5 people flagged', section_id: 'last', stats: [{ value: 4, label: 'came' }], lines: ['Missed: Person Nine', 'two lines'] },
    ])
  })

  it('an item keeps its alerts and a contact id that is one; neither comes from the model', () => {
    const doc = laidOut({ modelResult: { summary: 'One.', items: [{ id: 'c1:p1', advice: 'Say hello.', alerts: ['Invented'], contact_id: 'x' }] } })
    expect(doc.items[0]).toEqual({
      id: 'c1:p1', group_id: 'c1', title: 'Person One', tags: ['Free trial'], meta: ['Trial: day 6'], advice: 'Say hello.',
      alerts: ['Trial ends tomorrow', 'ab'], contact_id: CONTACT,
    })
    // No alerts and no real id: the item is stored as it always was.
    expect(doc.items[1]).toEqual({ id: '_chase:p2', group_id: '_chase', title: 'Person Two', tags: [], meta: [], advice: null })
  })

  it('a kind with no layout stores none, and an ungrouped doc ignores one', () => {
    expect(build({ facts, groups })).not.toHaveProperty('sections')
    const ungrouped = build({ layout })
    expect(ungrouped).not.toHaveProperty('sections')
    expect(ungrouped).not.toHaveProperty('headline')
  })

  it('a brief with only the last-brief block and nobody to flag is still empty', () => {
    expect(laidOut({ facts: [] })).toMatchObject({ empty: true, items: [] })
  })
})

