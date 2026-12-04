// MCPAGENT.2 — the brief email: a BriefDoc as escaped, table-layout HTML.
import { describe, it, expect } from 'vitest'
import { renderBriefEmail, formatBriefDate, BRIEF_GROUP_EMPTY, BRIEF_GROUPED_EMPTY_BODY, BRIEF_GROUPED_EMPTY_PARTIAL_BODY } from './brief-email'
import { buildBriefDoc } from './brief-doc'

const PLAIN_NOTICE = "Today's brief is the plain list: the suggestions could not be prepared."
const EMPTY_BODY = 'Nobody to flag today.'
const FOOTER_LIST = "Sent to the people on this brief's list."
// The escape helper turns the apostrophe into an entity; a mail client shows the exact copy.
const html = (s) => s.replace(/'/g, '&#039;')

const kind = { key: 'todays_classes', title: () => "Today's classes" }
const studio = { id: '00000000-0000-4000-8000-0000000000a2', name: 'Test Studio' }
const agent = { name: 'Test Agent' }
const facts = [
  { id: 'a', title: '06:15 Strength', meta: ['12 booked', 'Coach: Sam'] },
  { id: 'b', title: '09:30 Conditioning', meta: ['4 booked'] },
]
const doc = (over = {}) => buildBriefDoc({ kind, studio, agent, localDate: '2026-12-02', facts, modelResult: null, ...over })
const withAdvice = (over = {}) => doc({ modelResult: { summary: 'Two classes today.', items: [{ id: 'b', advice: 'Small group, greet each one.' }, { id: 'a', advice: 'Full class.' }] }, ...over })
const branding = { companyName: 'Test Brand', shortName: 'TB', locationName: 'Test Studio', logoUrl: null }
const briefUrl = 'https://crm.example.test/briefs/00000000-0000-4000-8000-0000000000e1'
const render = (d, over = {}) => renderBriefEmail(d, { branding, briefUrl, ...over })

describe('formatBriefDate', () => {
  it('reads the weekday, day and month from the date string itself', () => {
    expect(formatBriefDate('2026-12-02')).toBe('Wednesday 2 December')
    expect(formatBriefDate('2026-03-29')).toBe('Sunday 29 March')
    expect(formatBriefDate('2027-01-01')).toBe('Friday 1 January')
  })

  it('adds the year when asked', () => {
    expect(formatBriefDate('2026-12-02', { year: true })).toBe('Wednesday 2 December 2026')
  })

  it('hands back a string it cannot read', () => {
    expect(formatBriefDate('not-a-date')).toBe('not-a-date')
    expect(formatBriefDate('2026-02-30')).toBe('2026-02-30')
  })
})

describe('renderBriefEmail', () => {
  it('builds the subject from the title, the studio and the date', () => {
    expect(render(withAdvice()).subject).toBe("Today's classes: Test Studio, Wednesday 2 December")
  })

  it('keeps line breaks out of the subject', () => {
    const d = { ...withAdvice(), title: 'Brief\r\nBcc: x@example.test' }
    expect(render(d).subject).not.toMatch(/[\r\n]/)
  })

  it('shows the header, title, date, summary, items in order and the footer', () => {
    const { htmlBody } = render(withAdvice())
    expect(htmlBody).toContain('max-width:600px')
    expect(htmlBody).toContain('role="presentation"')
    expect(htmlBody).toContain('>TB<')
    expect(htmlBody).toContain('>Test Studio<')
    expect(htmlBody).toContain(html("Today's classes"))
    expect(htmlBody).toContain('Wednesday 2 December 2026')
    expect(htmlBody).toContain('>Summary<')
    expect(htmlBody).toContain('Two classes today.')
    expect(htmlBody.indexOf('09:30 Conditioning')).toBeLessThan(htmlBody.indexOf('06:15 Strength'))
    expect(htmlBody).toContain('12 booked')
    expect(htmlBody).toContain('Coach: Sam')
    expect(htmlBody.match(/>Suggested approach</g)).toHaveLength(2)
    expect(htmlBody).toContain('Small group, greet each one.')
    expect(htmlBody).toContain(html(FOOTER_LIST))
    expect(htmlBody).toContain('Prepared by Test Agent')
    expect(htmlBody).not.toContain(html(PLAIN_NOTICE))
    expect(htmlBody).not.toContain(EMPTY_BODY)
  })

  it('has one button, Open in the CRM, to the brief', () => {
    const { htmlBody } = render(withAdvice())
    const anchors = htmlBody.match(/<a\b[^>]*>/g) || []
    expect(anchors).toHaveLength(1)
    expect(anchors[0]).toContain(`href="${briefUrl}"`)
    expect(htmlBody).toContain('>Open in the CRM</a>')
  })

  it('leaves the button out when the link is not an http address', () => {
    for (const bad of [null, '', 'javascript:alert(1)', '/briefs/1']) {
      const { htmlBody } = render(withAdvice(), { briefUrl: bad })
      expect(htmlBody).not.toContain('<a')
      expect(htmlBody).not.toContain('Open in the CRM')
    }
  })

  it('plain variant: the exact notice, no summary and no suggestions', () => {
    const { htmlBody } = render(doc())
    expect(htmlBody).toContain(html(PLAIN_NOTICE))
    expect(htmlBody).not.toContain('>Summary<')
    expect(htmlBody).not.toContain('Suggested approach')
    expect(htmlBody).toContain('06:15 Strength')
    expect(htmlBody).toContain('09:30 Conditioning')
    expect(htmlBody).toContain(html(FOOTER_LIST))
    expect(htmlBody).toContain('Prepared by Test Agent')
  })

  it('empty variant: the exact body, no notice, still the button and footer', () => {
    const { htmlBody, subject } = render(doc({ facts: [] }))
    expect(htmlBody).toContain(EMPTY_BODY)
    expect(htmlBody).not.toContain(html(PLAIN_NOTICE))
    expect(htmlBody).not.toContain('Suggested approach')
    expect(htmlBody).toContain('>Open in the CRM</a>')
    expect(htmlBody).toContain(html(FOOTER_LIST))
    expect(subject).toBe("Today's classes: Test Studio, Wednesday 2 December")
  })

  it('an item without advice has no Suggested approach line', () => {
    const { htmlBody } = render(doc({ modelResult: { summary: 's', items: [{ id: 'a', advice: 'Only one.' }] } }))
    expect(htmlBody.match(/>Suggested approach</g)).toHaveLength(1)
  })

  it('advice with markup and a link arrives as escaped text, never markup or an anchor (Review Focus 3)', () => {
    const advice = '<script>alert(1)</script> <a href="https://evil.example/x">click</a> see https://evil.example/y <img src=x onerror=1>'
    const d = doc({ modelResult: { summary: '<b>Bold</b> & "quoted" https://evil.example/s', items: [{ id: 'a', advice }] } })
    const { htmlBody } = render(d)
    expect(htmlBody).not.toContain('<script')
    expect(htmlBody).not.toContain('<img src=x')
    expect(htmlBody).not.toContain('<b>')
    expect(htmlBody).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(htmlBody).toContain('&lt;b&gt;Bold&lt;/b&gt; &amp; &quot;quoted&quot;')
    // The brief document already took the links out of the model's words.
    expect(htmlBody).not.toContain('evil.example')
    const anchors = htmlBody.match(/<a\b[^>]*>/g) || []
    expect(anchors).toHaveLength(1)
  })

  it('a stored brief that somehow holds a link in its advice still renders it as text, never an anchor', () => {
    const d = withAdvice()
    d.summary = 'see https://evil.example/s'
    d.items[0].advice = '<a href="https://evil.example/x">click</a> see https://evil.example/y'
    const { htmlBody } = render(d)
    expect(htmlBody).toContain('&lt;a href=&quot;https://evil.example/x&quot;&gt;click&lt;/a&gt;')
    expect(htmlBody).toContain('see https://evil.example/y')
    const anchors = htmlBody.match(/<a\b[^>]*>/g) || []
    expect(anchors).toHaveLength(1)
    expect(anchors[0]).not.toContain('evil.example')
    expect(htmlBody).not.toMatch(/href="[^"]*evil/)
  })

  it('escapes every other dynamic string', () => {
    const d = {
      ...withAdvice(),
      title: '<i>Title</i>',
      studio_name: 'Studio <x>',
      agent_name: 'Agent "<y>"',
      items: [{ id: 'a', group_id: null, title: '<u>Item</u>', tags: [], meta: ['<em>meta</em> & more'], advice: null }],
    }
    const { htmlBody } = render(d, { branding: { ...branding, shortName: '<s>Brand</s>' }, briefUrl: 'https://crm.example.test/briefs/1?a=1&b="2"' })
    for (const raw of ['<i>', '<x>', '<y>', '<u>', '<em>', '<s>']) expect(htmlBody).not.toContain(raw)
    expect(htmlBody).toContain('&lt;i&gt;Title&lt;/i&gt;')
    expect(htmlBody).toContain('Studio &lt;x&gt;')
    expect(htmlBody).toContain('Prepared by Agent &quot;&lt;y&gt;&quot;')
    expect(htmlBody).toContain('&lt;em&gt;meta&lt;/em&gt; &amp; more')
    expect(htmlBody).toContain('&lt;s&gt;Brand&lt;/s&gt;')
    expect(htmlBody).toContain('href="https://crm.example.test/briefs/1?a=1&amp;b=&quot;2&quot;"')
  })

  it('uses the logo when branding has one, with the brand name as its alt text', () => {
    const { htmlBody } = render(withAdvice(), { branding: { ...branding, logoUrl: 'https://cdn.example.test/logo.png?a=1&b=2' } })
    expect(htmlBody).toContain('<img src="https://cdn.example.test/logo.png?a=1&amp;b=2"')
    expect(htmlBody).toContain('alt="TB"')
    expect(htmlBody).toContain('>Test Studio<')
  })

  it('puts a logo on a white bar and the text wordmark on the black one', () => {
    const withLogo = render(withAdvice(), { branding: { ...branding, logoUrl: 'https://cdn.example.test/logo.png' } }).htmlBody
    const header = withLogo.slice(0, withLogo.indexOf('<img'))
    expect(header).toContain('background-color:#ffffff;border-bottom:2px solid #111111')
    expect(header).not.toContain('background-color:#111111;padding:18px 20px;')
    const textOnly = render(withAdvice(), { branding }).htmlBody
    expect(textOnly).toContain('background-color:#111111;padding:18px 20px;')
  })

  it('ignores a logo that is not an http address', () => {
    const { htmlBody } = render(withAdvice(), { branding: { ...branding, logoUrl: 'javascript:alert(1)' } })
    expect(htmlBody).not.toContain('<img')
    expect(htmlBody).toContain('>TB<')
  })

  it('falls back to the studio name as text when there is no branding', () => {
    for (const b of [null, undefined, {}, { companyName: '', shortName: '', logoUrl: null }]) {
      const { htmlBody } = renderBriefEmail(withAdvice(), { branding: b, briefUrl })
      expect(htmlBody).not.toContain('<img')
      expect(htmlBody.match(/>Test Studio</g)).toHaveLength(1)
    }
  })

  it('has no em dash in any variant', () => {
    for (const d of [withAdvice(), doc(), doc({ facts: [] })]) {
      const out = render(d)
      expect(out.htmlBody).not.toContain('\u2014')
      expect(out.htmlBody).not.toContain('&mdash;')
      expect(out.subject).not.toContain('\u2014')
    }
  })
})

describe('renderBriefEmail, grouped (MCPAGENT.3)', () => {
  const groups = [
    { id: 'c1', title: '06:15 Strength' },
    { id: 'c2', title: '09:30 Conditioning' },
    { id: 'c3', title: '18:30 HYROX', note: 'and 3 more' },
  ]
  const grouped = [
    { id: 'c1:p1', group_id: 'c1', title: 'Person One', tags: ['Final trial class', 'Free trial'], meta: ['Classes attended: 2'] },
    { id: 'c3:p2', group_id: 'c3', title: 'Person Two', tags: ['Class pack, 1 credit left'], meta: ['Credits: unknown'] },
    { id: 'c3:p1', group_id: 'c3', title: 'Person One', tags: ['Final trial class', 'Free trial'], meta: ['Classes attended: 2'] },
  ]
  const groupedDoc = (over = {}) => doc({ facts: grouped, groups, ...over })
  const advised = (over = {}) => groupedDoc({ modelResult: { summary: 'Two people today.', items: [{ id: 'c1:p1', advice: 'Catch her before the warm-up.' }] }, ...over })
  const count = (body, needle) => body.split(needle).length - 1

  it('exports the two exact lines', () => {
    expect(BRIEF_GROUP_EMPTY).toBe('Nobody to flag')
    expect(BRIEF_GROUPED_EMPTY_BODY).toBe("Nobody to flag in today's classes.")
  })

  it('shows a heading per group in order, each with its own items', () => {
    const { htmlBody } = render(advised())
    const at = (needle, from = 0) => htmlBody.indexOf(needle, from)
    const c1 = at('>06:15 Strength<')
    const c2 = at('>09:30 Conditioning<')
    const c3 = at('>18:30 HYROX<')
    expect(c1).toBeGreaterThan(-1)
    expect(c1).toBeLessThan(c2)
    expect(c2).toBeLessThan(c3)
    // Person One under the first class and again under the third; Person Two only under the third.
    const firstOne = at('>Person One<')
    const secondOne = at('>Person One<', firstOne + 1)
    expect(firstOne).toBeGreaterThan(c1)
    expect(firstOne).toBeLessThan(c2)
    expect(secondOne).toBeGreaterThan(c3)
    expect(count(htmlBody, '>Person One<')).toBe(2)
    expect(at('>Person Two<')).toBeGreaterThan(c3)
    expect(at('>Person Two<')).toBeLessThan(secondOne)
    expect(htmlBody).toContain('>Summary<')
    expect(htmlBody).toContain('Two people today.')
  })

  it('the group heading is bold 15px with a thin rule above', () => {
    const { htmlBody } = render(advised())
    const heading = htmlBody.slice(htmlBody.lastIndexOf('<td', htmlBody.indexOf('>06:15 Strength<')), htmlBody.indexOf('>06:15 Strength<'))
    expect(heading).toContain('font-size:15px')
    expect(heading).toContain('font-weight:700')
    expect(heading).toContain('border-top:1px solid #e5e5e5')
  })

  it('a group with no items shows the exact line, in grey, and no other group does', () => {
    const { htmlBody } = render(advised())
    expect(count(htmlBody, `>${BRIEF_GROUP_EMPTY}<`)).toBe(1)
    const line = htmlBody.indexOf(`>${BRIEF_GROUP_EMPTY}<`)
    expect(line).toBeGreaterThan(htmlBody.indexOf('>09:30 Conditioning<'))
    expect(line).toBeLessThan(htmlBody.indexOf('>18:30 HYROX<'))
    expect(htmlBody.slice(htmlBody.lastIndexOf('<td', line), line)).toContain('color:#737373')
  })

  it('shows the tags as slate chips and the facts as grey lines', () => {
    const { htmlBody } = render(advised())
    const chips = htmlBody.match(/<span style="[^"]*background-color:#f1f5f9;[^"]*">[^<]*<\/span>/g) || []
    expect(chips).toHaveLength(5)
    for (const chip of chips) {
      expect(chip).toContain('color:#334155')
      expect(chip).toContain('font-size:12px')
      expect(chip).toContain('display:inline-block')
      expect(chip).toContain('border-radius:')
      expect(chip).not.toContain('white-space:nowrap')
    }
    expect(chips[0]).toContain('>Final trial class<')
    expect(chips[2]).toContain('>Class pack, 1 credit left<')
    expect(htmlBody).toContain('>Classes attended: 2<')
    expect(htmlBody).toContain('>Credits: unknown<')
  })

  it('advice sits under its own item only (Review Focus 1)', () => {
    const { htmlBody } = render(advised())
    expect(count(htmlBody, '>Suggested approach<')).toBe(1)
    expect(count(htmlBody, 'Catch her before the warm-up.')).toBe(1)
    const advice = htmlBody.indexOf('Catch her before the warm-up.')
    expect(advice).toBeGreaterThan(htmlBody.indexOf('>06:15 Strength<'))
    expect(advice).toBeLessThan(htmlBody.indexOf('>09:30 Conditioning<'))
  })

  it('shows a group note as a small grey line after its items', () => {
    const { htmlBody } = render(advised())
    expect(count(htmlBody, '>and 3 more<')).toBe(1)
    const note = htmlBody.indexOf('>and 3 more<')
    expect(note).toBeGreaterThan(htmlBody.lastIndexOf('>Person One<'))
    const cell = htmlBody.slice(htmlBody.lastIndexOf('<td', note), note)
    expect(cell).toContain('font-size:12px')
    expect(cell).toContain('color:#737373')
  })

  it('plain grouped doc: the notice, the groups and chips, no suggestions', () => {
    const { htmlBody } = render(groupedDoc())
    expect(htmlBody).toContain(html(PLAIN_NOTICE))
    expect(htmlBody).not.toContain('>Summary<')
    expect(htmlBody).not.toContain('Suggested approach')
    expect(htmlBody).toContain('>06:15 Strength<')
    expect(htmlBody).toContain('>Final trial class<')
    expect(count(htmlBody, `>${BRIEF_GROUP_EMPTY}<`)).toBe(1)
  })

  it('empty grouped doc: the exact line, then every group with Nobody to flag', () => {
    const { htmlBody } = render(groupedDoc({ facts: [] }))
    expect(htmlBody).toContain(html(BRIEF_GROUPED_EMPTY_BODY))
    expect(htmlBody).not.toContain(EMPTY_BODY)
    expect(htmlBody).not.toContain(html(PLAIN_NOTICE))
    for (const group of groups) expect(htmlBody).toContain(`>${group.title}<`)
    expect(count(htmlBody, `>${BRIEF_GROUP_EMPTY}<`)).toBe(3)
    expect(htmlBody.indexOf(html(BRIEF_GROUPED_EMPTY_BODY))).toBeLessThan(htmlBody.indexOf('>06:15 Strength<'))
    expect(htmlBody).toContain('>Open in the CRM</a>')
    expect(htmlBody).toContain(html(FOOTER_LIST))
  })

  describe('a notes group (an id beginning with "_", a note, no items)', () => {
    const notes = { id: '_notes', title: 'Not everything could be read today', note: 'Some facts are marked unknown.' }

    it('exports the exact partial line', () => {
      expect(BRIEF_GROUPED_EMPTY_PARTIAL_BODY).toBe('Nobody to flag from what could be read today.')
    })

    it('shows its heading and its note only, never Nobody to flag', () => {
      const { htmlBody } = render(advised({ groups: [...groups, notes] }))
      expect(htmlBody).toContain('>Not everything could be read today<')
      expect(count(htmlBody, '>Some facts are marked unknown.<')).toBe(1)
      // Only the class with nobody (c2) says so.
      expect(count(htmlBody, `>${BRIEF_GROUP_EMPTY}<`)).toBe(1)
      expect(htmlBody.indexOf(`>${BRIEF_GROUP_EMPTY}<`)).toBeLessThan(htmlBody.indexOf('>Not everything could be read today<'))
    })

    it('an empty doc with a notes group: the partial line on top, and the classes still say Nobody to flag', () => {
      const { htmlBody } = render(groupedDoc({ facts: [], groups: [...groups, notes] }))
      expect(htmlBody).toContain(`>${BRIEF_GROUPED_EMPTY_PARTIAL_BODY}<`)
      expect(htmlBody).not.toContain(html(BRIEF_GROUPED_EMPTY_BODY))
      expect(count(htmlBody, `>${BRIEF_GROUP_EMPTY}<`)).toBe(3)
      expect(htmlBody).toContain('>Some facts are marked unknown.<')
    })

    it('a "_" group with no note, and a class with a note and nobody, still say Nobody to flag', () => {
      const { htmlBody } = render(groupedDoc({ facts: [], groups: [{ id: '_x', title: 'Odd' }, groups[2]] }))
      expect(count(htmlBody, `>${BRIEF_GROUP_EMPTY}<`)).toBe(2)
      expect(htmlBody).toContain(html(BRIEF_GROUPED_EMPTY_BODY))
    })
  })

  it('an empty doc with no groups reads as the ungrouped empty brief', () => {
    const { htmlBody } = render(groupedDoc({ facts: [], groups: [] }))
    expect(htmlBody).toContain(EMPTY_BODY)
    expect(htmlBody).not.toContain(html(BRIEF_GROUPED_EMPTY_BODY))
  })

  it('escapes tags, group titles and notes: text, never markup', () => {
    const d = groupedDoc({
      groups: [{ id: 'c1', title: '<u>Class</u> & co', note: '<i>and more</i>' }],
      facts: [{ id: 'c1:p1', group_id: 'c1', title: 'Person One', tags: ['<b>Trial</b> & "more"', '<a href="https://evil.example">x</a>'], meta: [] }],
    })
    const { htmlBody } = render(d)
    for (const raw of ['<u>', '<i>', '<b>']) expect(htmlBody).not.toContain(raw)
    expect(htmlBody).toContain('&lt;u&gt;Class&lt;/u&gt; &amp; co')
    expect(htmlBody).toContain('&lt;i&gt;and more&lt;/i&gt;')
    expect(htmlBody).toContain('&lt;b&gt;Trial&lt;/b&gt; &amp; &quot;more&quot;')
    expect(htmlBody).toContain('&lt;a href=&quot;https://evil.example&quot;&gt;x&lt;/a&gt;')
    expect(htmlBody.match(/<a\b[^>]*>/g) || []).toHaveLength(1)
  })

  it('a stored item whose group is missing is still shown, after the groups', () => {
    const d = advised()
    d.items.push({ id: 'zz', group_id: 'gone', title: 'Stray Person', tags: [], meta: [], advice: null })
    const { htmlBody } = render(d)
    expect(count(htmlBody, '>Stray Person<')).toBe(1)
    expect(htmlBody.indexOf('>Stray Person<')).toBeGreaterThan(htmlBody.indexOf('>and 3 more<'))
  })

  it('an ungrouped doc has no chip, no group line and no Nobody to flag', () => {
    const { htmlBody } = render(withAdvice())
    expect(htmlBody).not.toContain('#f1f5f9')
    expect(htmlBody).not.toContain(BRIEF_GROUP_EMPTY)
  })

  it('has no em dash in any grouped variant', () => {
    for (const d of [advised(), groupedDoc(), groupedDoc({ facts: [] })]) {
      const out = render(d)
      expect(out.htmlBody).not.toContain('\u2014')
      expect(out.htmlBody).not.toContain('&mdash;')
      expect(out.subject).not.toContain('\u2014')
    }
  })
})

describe('renderBriefEmail, laid out (SALESBRIEF.2)', () => {
  const CONTACT = '00000000-0000-4000-8000-0000000000c1'
  const salesKind = { key: 'sales_brief', title: () => 'Morning sales brief' }
  const groups = [
    { id: 'c1', section_id: 'room', title: '06:00 HAUL' },
    { id: 'c2', section_id: 'room', title: '07:00 HAUL' },
    { id: 'c3', section_id: 'room', title: '12:30 HAUL' },
    { id: '_chase', section_id: 'chase', title: 'Not booked in', note: 'and 2 more' },
    { id: '_last', section_id: 'last', title: 'Tuesday 1 December: 5 people flagged', stats: [{ value: 4, label: 'came' }, { value: 1, label: 'missed' }], lines: ['Missed: Person <Nine>'] },
  ]
  const people = [
    { id: 'c3:p1', group_id: 'c3', contact_id: CONTACT, title: 'Person <One>', tags: ['14 Day Reset'], alerts: ['Trial ends tomorrow', 'Nothing booked after today'], meta: ['Trial: day 11, ends Fri 4 Dec'] },
    { id: '_chase:p2', group_id: '_chase', title: 'Person Two', tags: [], alerts: ['Missed first class, Tue 1 Dec', 'Nothing booked'], meta: [] },
  ]
  const layout = {
    headline: '1 to speak to today, 3 to chase',
    stats: [{ value: 1, label: 'in the room today' }, { value: 3, label: 'to chase, not booked in' }, { value: 1, label: 'trial ending within 3 days' }],
    sections: [
      { id: 'room', title: 'In the room today', sub: 'Speak to these people at their class.' },
      { id: 'chase', title: 'Chase today', sub: 'Not booked into any class today. A message or a call.' },
      { id: 'last', title: 'Last brief' },
    ],
  }
  const laidOut = (over = {}) => buildBriefDoc({
    kind: salesKind, studio, agent, localDate: '2026-12-02', facts: people, groups, layout,
    modelResult: { summary: 'One person today.', items: [{ id: 'c3:p1', advice: 'Book her next class before she leaves.' }] }, ...over,
  })

  it('the subject opens with the counts, never the title and never a name', () => {
    const { subject } = render(laidOut())
    expect(subject).toBe(`1 to speak to today, 3 to chase: Test Studio, ${formatBriefDate('2026-12-02')}`)
    expect(subject).not.toMatch(/Person/)
    // A brief with no headline keeps the subject it always had.
    expect(render(laidOut({ layout: null })).subject).toBe(`Morning sales brief: Test Studio, ${formatBriefDate('2026-12-02')}`)
  })

  it('shows the counts, then each section heading with its line, in order', () => {
    const { htmlBody } = render(laidOut())
    const order = ['in the room today', 'to chase, not booked in', 'trial ending within 3 days', 'One person today.',
      'In the room today', 'Speak to these people at their class.', '12:30 HAUL', 'Chase today', 'Not booked in', 'Person Two', 'and 2 more',
      'Last brief', 'Tuesday 1 December: 5 people flagged', 'came', 'missed', 'Missed: Person &lt;Nine&gt;', 'Open in the CRM']
    let from = 0
    for (const piece of order) {
      const found = htmlBody.indexOf(piece, from)
      expect(found, piece).toBeGreaterThan(-1)
      from = found + piece.length
    }
  })

  it('SALESBRIEF.4: member highlights lead the sections as plain lines, and never reach the subject', () => {
    const withHighlights = laidOut({
      groups: [{ id: '_highlights', section_id: 'highlights', title: 'Milestones today', lines: ['Person <Ten>: 100th class today, 07:00 HAUL'] }, ...groups],
      layout: { ...layout, sections: [{ id: 'highlights', title: 'Member highlights', sub: 'Members reaching a milestone today. Say well done at the door.' }, ...layout.sections] },
    })
    const { subject, htmlBody } = render(withHighlights)
    expect(subject).toBe(`1 to speak to today, 3 to chase: Test Studio, ${formatBriefDate('2026-12-02')}`)
    const order = ['One person today.', 'Member highlights', 'Members reaching a milestone today. Say well done at the door.', 'Milestones today',
      'Person &lt;Ten&gt;: 100th class today, 07:00 HAUL', 'In the room today', '12:30 HAUL']
    let from = 0
    for (const piece of order) {
      const found = htmlBody.indexOf(piece, from)
      expect(found, piece).toBeGreaterThan(-1)
      from = found + piece.length
    }
    // A group of lines is a report, never a class with nobody in it.
    expect(htmlBody).not.toMatch(/Nobody to flag:[^<]*Milestones today/)
    // On a day with nobody to flag the highlights still show.
    const quiet = render(laidOut({ facts: [], groups: withHighlights.groups, layout: { ...layout, sections: withHighlights.sections } }))
    expect(quiet.htmlBody).toContain('Person &lt;Ten&gt;: 100th class today, 07:00 HAUL')
  })

  it('folds the classes with nobody into one grey line, with no heading of their own', () => {
    const { htmlBody } = render(laidOut())
    expect(htmlBody).toContain('Nobody to flag: 06:00 HAUL, 07:00 HAUL')
    expect(htmlBody).not.toContain('>06:00 HAUL<')
    expect(htmlBody).not.toContain(`>${BRIEF_GROUP_EMPTY}<`)
  })

  it('an alert is an amber chip and a reason a slate one', () => {
    const { htmlBody } = render(laidOut())
    expect(htmlBody).toMatch(/background-color:#fef3c7;color:#b45309;[^>]*>Trial ends tomorrow</)
    expect(htmlBody).toMatch(/background-color:#fef3c7;color:#b45309;[^>]*>Missed first class, Tue 1 Dec</)
    expect(htmlBody).toMatch(/background-color:#f1f5f9;color:#334155;[^>]*>14 Day Reset</)
  })

  it('a person\'s name links to their contact on the CRM the brief is on; without that address, or an id, it is text', () => {
    const { htmlBody } = render(laidOut())
    expect(htmlBody).toContain(`<a href="https://crm.example.test/contacts/${CONTACT}" style="color:#111111;text-decoration:underline;">Person &lt;One&gt;</a>`)
    // Person Two has no contact id: no link.
    expect(htmlBody).not.toMatch(/<a [^>]*>Person Two/)
    const anchors = htmlBody.match(/<a /g)
    expect(anchors).toHaveLength(2)
    expect(render(laidOut(), { briefUrl: null }).htmlBody).not.toContain('<a ')
    expect(render(laidOut(), { briefUrl: 'javascript:alert(1)' }).htmlBody).not.toContain('<a ')
  })

  it('escapes every new string and has no em dash', () => {
    const { htmlBody, subject } = render(laidOut())
    expect(htmlBody).not.toContain('<One>')
    expect(htmlBody).not.toContain('<Nine>')
    expect(`${subject}${htmlBody}`).not.toMatch(/[–—]/)
  })

  it('a quiet day: the counts and the folded line, and the last brief still shows', () => {
    // With nobody to chase the job kind sends no chase group at all.
    const { htmlBody } = render(laidOut({ facts: [], groups: groups.filter((group) => group.id !== '_chase'), modelResult: null }))
    expect(htmlBody).toContain(html(BRIEF_GROUPED_EMPTY_BODY))
    expect(htmlBody).toContain('Nobody to flag: 06:00 HAUL, 07:00 HAUL, 12:30 HAUL')
    expect(htmlBody).toContain('Tuesday 1 December: 5 people flagged')
  })
})


// BRIEFPRINT.1 — the email is printed from the inbox, so it has to come out
// right on paper (Richard, 3 Dec 2026).
describe('renderBriefEmail: printing', () => {
  const laidOut = () => ({
    kind: 'sales_brief', title: 'Morning sales brief', local_date: '2026-12-02', studio_name: 'Test Studio', agent_name: 'Morning Agent',
    plain: false, empty: false, headline: '1 to speak to today', summary: 'One trial ends this week.',
    stats: [{ value: 1, label: 'in the room today' }],
    sections: [{ id: 'room', title: 'In the room today', sub: 'Speak to these people at their class.' }],
    groups: [{ id: 'c1', section_id: 'room', title: '12:30 HAUL' }],
    items: [{ id: 'c1:p1', group_id: 'c1', title: 'Person One', tags: ['Trial'], alerts: ['Ends Friday'], meta: ['Day 11 of 14'], advice: 'Book the next class.' }],
  })
  const html = (options = { briefUrl: 'https://crm.example.test/briefs/x' }) => renderBriefEmail(laidOut(), options).htmlBody
  const KEEP = 'page-break-inside:avoid;break-inside:avoid;'
  const HOLD = 'page-break-after:avoid;break-after:avoid;'
  const EXACT = '-webkit-print-color-adjust:exact;print-color-adjust:exact;'

  it('on paper: a white page, the brief at full width, and no button', () => {
    const style = html().match(/<style>@media print\{(.*?)\}<\/style>/s)?.[1] || ''
    expect(style).toContain('body{background-color:#ffffff !important;padding:0 !important;}')
    expect(style).toContain('.brief-wrap{max-width:none !important;}')
    expect(style).toContain('.brief-sheet{border:0 !important;}')
    expect(style).toContain('.brief-button{display:none !important;}')
    expect(html()).toContain('class="brief-wrap" style="max-width:600px;"')
    expect(html()).toMatch(/<tr class="brief-button">.*?>Open in the CRM<\/a>/s)
    // Only print is styled: nothing in the block changes the email on a screen.
    expect(html().match(/<style>/g)).toHaveLength(1)
  })

  it('a card, a tile and a grey panel are never cut in two by a page end', () => {
    const out = html()
    expect(out).toContain(`border-radius:8px;background-color:#ffffff;${KEEP}"`) // a person's card
    expect(out).toContain(`border:1px solid #e5e5e5;border-radius:8px;${KEEP}"`) // a number tile
    expect(out.match(new RegExp(`border-left:2px solid #a3a3a3;[^"]*${KEEP}`, 'g'))).toHaveLength(2) // summary + advice
  })

  it('a heading is never left alone at the foot of a page', () => {
    const out = html()
    expect(out).toMatch(new RegExp(`<tr style="${HOLD}"><td style="padding:6px 20px 0 20px;">.*?>In the room today</td>`, 's'))
    expect(out).toContain(`<tr style="${HOLD}"><td style="padding:0 20px 10px 20px;`) // the section's line
    expect(out).toMatch(new RegExp(`<tr style="${HOLD}"><td style="padding:0 20px;">.*?>12:30 HAUL</td>`, 's'))
  })

  it('the black bar, the chips and the panels print in their colours, so white text is never white on white', () => {
    const out = html()
    expect(out).toContain(`background-color:#111111;padding:18px 20px;${EXACT}"`)
    expect(out).toMatch(new RegExp(`background-color:#f1f5f9;color:#334155;[^"]*${EXACT}"[^>]*>Trial<`))
    expect(out).toMatch(new RegExp(`background-color:#fef3c7;color:#b45309;[^"]*${EXACT}"[^>]*>Ends Friday<`))
    expect(out).toMatch(new RegExp(`background-color:#f6f6f6;[^"]*${EXACT}"`))
  })

  it('carries no script and no second anchor for printing: the one link is still the button', () => {
    const out = html()
    expect(out).not.toMatch(/<script|window\.print|onclick/i)
    expect(out.match(/<a /g)).toHaveLength(1)
  })
})
