// @vitest-environment jsdom
//
// MCPAGENT.2 — a stored brief on /briefs/[id]: the same content and copy as
// the email, and every word of it shown as text.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, within } from '@testing-library/react'
import BriefView from './BriefView'
import { BRIEF_PLAIN_NOTICE, BRIEF_EMPTY_BODY, BRIEF_GROUP_EMPTY, BRIEF_GROUPED_EMPTY_BODY, BRIEF_GROUPED_EMPTY_PARTIAL_BODY } from '@/lib/studio-agents/brief-email'
import { briefDoc, groupedBriefDoc } from '@/lib/studio-agents/briefs.test-helpers'

afterEach(cleanup)

describe('BriefView', () => {
  it('shows the title, date, studio and who prepared it', () => {
    render(<BriefView brief={briefDoc()} />)
    expect(screen.getByRole('heading', { level: 2, name: "Today's classes" })).toBeTruthy()
    expect(screen.getByText('Wednesday 2 December 2026')).toBeTruthy()
    expect(screen.getByText('Test Studio')).toBeTruthy()
    expect(screen.getByText('Prepared by Morning Agent')).toBeTruthy()
  })

  it('shows the summary and each item with its lines and its suggested approach', () => {
    render(<BriefView brief={briefDoc()} />)
    expect(screen.getByText('Summary')).toBeTruthy()
    expect(screen.getByText('Two classes are nearly full.')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 3, name: '06:30 Strength' })).toBeTruthy()
    expect(screen.getByText('18 of 20 booked')).toBeTruthy()
    expect(screen.getByText('Coach: Sam')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 3, name: '18:00 Conditioning' })).toBeTruthy()
    // One item has advice, one does not: one label.
    expect(screen.getAllByText('Suggested approach')).toHaveLength(1)
    expect(screen.getByText('Offer the two free places to the waitlist.')).toBeTruthy()
    expect(screen.queryByText(BRIEF_PLAIN_NOTICE)).toBeNull()
    expect(screen.queryByText(BRIEF_EMPTY_BODY)).toBeNull()
  })

  it('a plain brief shows the email\'s notice and no summary', () => {
    const doc = briefDoc({ plain: true, summary: 'ignored', items: [{ id: 'c1', title: '06:30 Strength', meta: [], advice: null }] })
    render(<BriefView brief={doc} />)
    expect(screen.getByText(BRIEF_PLAIN_NOTICE)).toBeTruthy()
    expect(screen.queryByText('Summary')).toBeNull()
    expect(screen.queryByText('ignored')).toBeNull()
    expect(screen.queryByText('Suggested approach')).toBeNull()
    expect(screen.getByText('06:30 Strength')).toBeTruthy()
  })

  it('an empty brief shows the email\'s empty text and no items', () => {
    render(<BriefView brief={briefDoc({ empty: true, items: [], summary: null })} />)
    expect(screen.getByText(BRIEF_EMPTY_BODY)).toBeTruthy()
    expect(screen.queryByText('Summary')).toBeNull()
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull()
  })

  it('shows markup in the agent\'s words as text, never as elements', () => {
    const doc = briefDoc({
      summary: '<img src=x onerror=alert(1)> see <a href="https://evil.example">here</a>',
      items: [{ id: 'c1', title: '<script>t()</script>', meta: ['<b>bold</b>'], advice: '<a href="https://evil.example">click</a>' }],
    })
    const { container } = render(<BriefView brief={doc} />)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('b')).toBeNull()
    expect(container.querySelector('a')).toBeNull()
    expect(screen.getByText('<a href="https://evil.example">click</a>')).toBeTruthy()
    expect(screen.getByText('<b>bold</b>')).toBeTruthy()
  })

  it('renders nothing it cannot read without failing', () => {
    const { container } = render(<BriefView brief={{ title: 'T', local_date: 'x', items: null }} />)
    expect(container.textContent).toContain('T')
  })
})

describe('BriefView, grouped (MCPAGENT.3)', () => {
  const section = (name) => screen.getByRole('region', { name })

  it('shows a heading per group in order, with the summary on top', () => {
    render(<BriefView brief={groupedBriefDoc()} />)
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['06:30 Strength', '12:15 Conditioning', '18:00 HYROX'])
    expect(screen.getByText('Summary')).toBeTruthy()
    expect(screen.getByText('Two people to speak to today.')).toBeTruthy()
    expect(screen.queryByText(BRIEF_EMPTY_BODY)).toBeNull()
    expect(screen.queryByText(BRIEF_GROUPED_EMPTY_BODY)).toBeNull()
  })

  it('lists each group\'s own people, in order, under it', () => {
    render(<BriefView brief={groupedBriefDoc()} />)
    const names = (name) => within(section(name)).queryAllByRole('heading', { level: 4 }).map((h) => h.textContent)
    expect(names('06:30 Strength')).toEqual(['Person One'])
    expect(names('12:15 Conditioning')).toEqual([])
    expect(names('18:00 HYROX')).toEqual(['Person Two', 'Person One'])
  })

  it('a group with nobody shows the email\'s line, and only that group', () => {
    render(<BriefView brief={groupedBriefDoc()} />)
    expect(screen.getAllByText(BRIEF_GROUP_EMPTY)).toHaveLength(1)
    expect(within(section('12:15 Conditioning')).getByText(BRIEF_GROUP_EMPTY)).toBeTruthy()
  })

  it('shows the tags as neutral chips and the facts as lines', () => {
    render(<BriefView brief={groupedBriefDoc()} />)
    const first = within(section('06:30 Strength'))
    const chip = first.getByText('Final trial class')
    expect(chip.className).toContain('bg-tone-neutral')
    expect(chip.className).toContain('text-tone-neutral-ink')
    expect(first.getByText('Free trial').className).toContain('bg-tone-neutral')
    expect(first.getByText('Classes attended: 2')).toBeTruthy()
    expect(within(section('18:00 HYROX')).getByText('Credits: unknown')).toBeTruthy()
  })

  it('advice sits under its own item only (Review Focus 1)', () => {
    render(<BriefView brief={groupedBriefDoc()} />)
    expect(screen.getAllByText('Suggested approach')).toHaveLength(1)
    expect(within(section('06:30 Strength')).getByText('Catch her before the warm-up.')).toBeTruthy()
    expect(within(section('18:00 HYROX')).queryByText('Catch her before the warm-up.')).toBeNull()
  })

  it('shows a group note after its people', () => {
    render(<BriefView brief={groupedBriefDoc()} />)
    const note = within(section('18:00 HYROX')).getByText('and 3 more')
    const lastPerson = within(section('18:00 HYROX')).getAllByRole('heading', { level: 4 })[1]
    expect(lastPerson.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getAllByText('and 3 more')).toHaveLength(1)
  })

  it('a plain grouped brief shows the notice, the groups and no suggestion', () => {
    // A plain brief is stored without the agent's words.
    const doc = groupedBriefDoc({ plain: true, summary: null })
    doc.items = doc.items.map((item) => ({ ...item, advice: null }))
    render(<BriefView brief={doc} />)
    expect(screen.getByText(BRIEF_PLAIN_NOTICE)).toBeTruthy()
    expect(screen.queryByText('Summary')).toBeNull()
    expect(screen.queryByText('Suggested approach')).toBeNull()
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(3)
  })

  it('an empty grouped brief shows the email\'s line, then every group with nobody', () => {
    render(<BriefView brief={groupedBriefDoc({ empty: true, items: [], summary: null })} />)
    expect(screen.getByText(BRIEF_GROUPED_EMPTY_BODY)).toBeTruthy()
    expect(screen.queryByText(BRIEF_EMPTY_BODY)).toBeNull()
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(3)
    expect(screen.getAllByText(BRIEF_GROUP_EMPTY)).toHaveLength(3)
    expect(screen.queryByRole('heading', { level: 4 })).toBeNull()
  })

  describe('a notes group (an id beginning with "_", a note, no items)', () => {
    const notes = { id: '_notes', title: 'Not everything could be read today', note: 'Some facts are marked unknown.' }
    const withNotes = (over = {}) => {
      const doc = groupedBriefDoc(over)
      return { ...doc, groups: [...doc.groups, notes] }
    }

    it('shows its heading and its note only, never Nobody to flag', () => {
      render(<BriefView brief={withNotes()} />)
      const region = section('Not everything could be read today')
      expect(within(region).getByText('Some facts are marked unknown.')).toBeTruthy()
      expect(within(region).queryByText(BRIEF_GROUP_EMPTY)).toBeNull()
      expect(screen.getAllByText(BRIEF_GROUP_EMPTY)).toHaveLength(1)
    })

    it('an empty brief with a notes group: the partial line on top, and the classes still say nobody', () => {
      render(<BriefView brief={withNotes({ empty: true, items: [], summary: null })} />)
      expect(screen.getByText(BRIEF_GROUPED_EMPTY_PARTIAL_BODY)).toBeTruthy()
      expect(screen.queryByText(BRIEF_GROUPED_EMPTY_BODY)).toBeNull()
      expect(screen.getAllByText(BRIEF_GROUP_EMPTY)).toHaveLength(3)
    })

    it('a "_" group with no note still says Nobody to flag', () => {
      const doc = groupedBriefDoc({ empty: true, items: [], summary: null })
      render(<BriefView brief={{ ...doc, groups: [{ id: '_x', title: 'Odd' }] }} />)
      expect(screen.getAllByText(BRIEF_GROUP_EMPTY)).toHaveLength(1)
      expect(screen.getByText(BRIEF_GROUPED_EMPTY_BODY)).toBeTruthy()
    })
  })

  it('shows markup in tags, group titles and notes as text, never as elements', () => {
    const doc = groupedBriefDoc({
      groups: [{ id: 'c1', title: '<u>Class</u>', note: '<i>and more</i>' }],
      items: [{ id: 'c1:p1', group_id: 'c1', title: 'Person One', tags: ['<b>Trial</b>', '<a href="https://evil.example">x</a>'], meta: [], advice: null }],
    })
    const { container } = render(<BriefView brief={doc} />)
    for (const tag of ['u', 'i', 'b', 'a', 'img', 'script']) expect(container.querySelector(tag)).toBeNull()
    expect(screen.getByText('<b>Trial</b>')).toBeTruthy()
    expect(screen.getByText('<a href="https://evil.example">x</a>')).toBeTruthy()
    expect(screen.getByText('<u>Class</u>')).toBeTruthy()
    expect(screen.getByText('<i>and more</i>')).toBeTruthy()
  })

  it('a stored item whose group is missing is still shown, after the groups', () => {
    const doc = groupedBriefDoc()
    doc.items.push({ id: 'zz', group_id: 'gone', title: 'Stray Person', tags: [], meta: [], advice: null })
    render(<BriefView brief={doc} />)
    const stray = screen.getByRole('heading', { level: 4, name: 'Stray Person' })
    expect(section('18:00 HYROX').compareDocumentPosition(stray) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(section('18:00 HYROX').contains(stray)).toBe(false)
  })

  it('reads groups and tags it cannot use without failing', () => {
    const doc = groupedBriefDoc({ groups: [null, 'x', { id: 'c1', title: 'Class' }], items: [{ id: 'c1:p1', group_id: 'c1', title: 'P', tags: [null, 7, 'Ok'], meta: null, advice: null }] })
    render(<BriefView brief={doc} />)
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(1)
    expect(screen.getByText('Ok')).toBeTruthy()
  })
})

describe('BriefView, laid out (SALESBRIEF.2)', () => {
  const CONTACT = '00000000-0000-4000-8000-0000000000c1'
  const laidOut = (over = {}) => groupedBriefDoc({
    headline: '1 to speak to today, 1 to chase',
    stats: [{ value: 1, label: 'in the room today' }, { value: 1, label: 'to chase, not booked in' }],
    sections: [
      { id: 'room', title: 'In the room today', sub: 'Speak to these people at their class.' },
      { id: 'chase', title: 'Chase today' },
      { id: 'last', title: 'Last brief' },
    ],
    groups: [
      { id: 'q1', section_id: 'room', title: '06:00 HAUL' },
      { id: 'q2', section_id: 'room', title: '07:00 HAUL' },
      { id: 'r1', section_id: 'room', title: '12:30 HAUL' },
      { id: '_chase', section_id: 'chase', title: 'Not booked in' },
      { id: '_last', section_id: 'last', title: 'Tuesday 1 December: 5 people flagged', stats: [{ value: 4, label: 'came' }], lines: ['Missed: Person Nine'] },
    ],
    items: [
      { id: 'r1:p1', group_id: 'r1', contact_id: CONTACT, title: 'Person One', tags: ['14 Day Reset'], alerts: ['Trial ends tomorrow'], meta: ['Trial: day 11, ends Fri 4 Dec'], advice: 'Book her next class.' },
      { id: '_chase:p2', group_id: '_chase', title: 'Person Two', tags: [], alerts: ['Nothing booked'], meta: [], advice: null },
    ],
    ...over,
  })

  it('shows the counts on top and each section under its heading', () => {
    render(<BriefView brief={laidOut()} />)
    expect(screen.getByText('in the room today')).toBeTruthy()
    expect(screen.getByText('to chase, not booked in')).toBeTruthy()
    for (const heading of ['In the room today', 'Chase today', 'Last brief']) expect(screen.getByRole('heading', { name: heading })).toBeTruthy()
    expect(screen.getByText('Speak to these people at their class.')).toBeTruthy()
    expect(screen.getByText('Missed: Person Nine')).toBeTruthy()
    expect(screen.getByText('came')).toBeTruthy()
  })

  it('folds the classes with nobody into one line: no heading and no "Nobody to flag" of their own', () => {
    render(<BriefView brief={laidOut()} />)
    expect(screen.getByText('Nobody to flag: 06:00 HAUL, 07:00 HAUL')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: '06:00 HAUL' })).toBeNull()
    expect(screen.queryByText(BRIEF_GROUP_EMPTY)).toBeNull()
    expect(screen.getByRole('heading', { name: '12:30 HAUL' })).toBeTruthy()
  })

  it('an alert is an apricot chip beside the neutral tags', () => {
    render(<BriefView brief={laidOut()} />)
    expect(screen.getByText('Trial ends tomorrow').className).toMatch(/bg-tone-apricot .*text-tone-apricot-ink/)
    expect(screen.getByText('14 Day Reset').className).toMatch(/bg-tone-neutral .*text-tone-neutral-ink/)
  })

  it('a name links to the contact page when the item has a contact id, and is text when it has none', () => {
    render(<BriefView brief={laidOut()} />)
    expect(screen.getByRole('link', { name: 'Person One' }).getAttribute('href')).toBe(`/contacts/${CONTACT}`)
    expect(screen.queryByRole('link', { name: 'Person Two' })).toBeNull()
    expect(screen.getAllByRole('link')).toHaveLength(1)
  })

  it('a contact id that is not one is never made into a link', () => {
    const doc = laidOut()
    doc.items[0].contact_id = '../admin'
    render(<BriefView brief={doc} />)
    expect(screen.queryByRole('link')).toBeNull()
  })
})

