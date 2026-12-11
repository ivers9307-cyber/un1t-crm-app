// @vitest-environment jsdom
//
// TIMELINEZONE.1 — the times on the contact Timeline (the profile page and the
// pipeline drawer). Each row is written on the clock of the studio it was
// filed at, and the server and the browser write the same text.
//
// Before, both variants formatted with `toLocaleString('en-IE', …)` and no
// zone, so each side wrote its own machine's time: the server UTC, the browser
// the viewer's. For a summer date the two were an hour apart, React reported a
// hydration error (418) and drew the page again in the browser.
//
// This file moves the machine's zone on purpose (process.env.TZ, as the other
// zone tests do): it stands for the server in one place and for the viewer's
// browser in another. No test here can pass on the machine's own zone: each
// one names two studios in different zones, or renders on two machines.
process.env.TZ = 'America/Los_Angeles' // neither studio's zone

import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup, within } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import ContactTimeline from './ContactTimeline.jsx'
import { mergeTimeline } from '@/lib/contact-view'

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
  process.env.TZ = 'America/Los_Angeles'
})

const DUBLIN = 'a0000000-0000-4000-8000-00000000000d'
const NEW_YORK = 'a0000000-0000-4000-8000-00000000000e'
const ELSEWHERE = 'a0000000-0000-4000-8000-00000000000f'
const ZONES = { [DUBLIN]: 'Europe/Dublin', [NEW_YORK]: 'America/New_York' }

// One instant in Irish and US summer time, one in winter time.
const SUMMER = '2026-07-14T16:34:00.000Z'
const WINTER = '2026-12-01T16:34:00.000Z'

const NOTES = [
  { id: 'n-dub-summer', content: 'Dublin studio, summer', location_id: DUBLIN, author: null, created_at: SUMMER },
  { id: 'n-dub-winter', content: 'Dublin studio, winter', location_id: DUBLIN, author: 'staff', created_at: WINTER },
]
const ACTIVITIES = [
  { id: 'a-ny-summer', type: 'call', subject: 'Call', note: 'New York studio, summer', location_id: NEW_YORK, created_at: SUMMER },
  { id: 'a-ny-winter', type: 'booking', subject: 'Class', note: 'New York studio, winter', location_id: NEW_YORK, created_at: WINTER },
]
const timeline = () => mergeTimeline(NOTES, ACTIVITIES)

// The time a row shows: the one span beside the row's label.
const rowOf = (el) => el.closest('.p-4.flex.gap-3')
const timeIn = (root, text) => rowOf(within(root).getByText(text)).querySelector('.justify-between > span').textContent
const timeOf = (text) => timeIn(document.body, text)

/** The machine this code runs on: the server, or the viewer's browser. */
const onMachineIn = (zone) => { process.env.TZ = zone }
const machineHour = () => new Date(SUMMER).getHours()

describe('this file can move the machine\'s zone', () => {
  it('or every test below would prove nothing', () => {
    onMachineIn('UTC')
    expect(machineHour()).toBe(16)
    onMachineIn('Europe/Dublin')
    expect(machineHour()).toBe(17)
    onMachineIn('Asia/Tokyo')
    expect(machineHour()).toBe(1)
  })
})

describe('ContactTimeline — each row on its own studio\'s clock', () => {
  it('a viewer in Dublin: Dublin rows as they always read, New York rows on New York\'s clock with the zone named', () => {
    onMachineIn('Europe/Dublin')
    render(<ContactTimeline timeline={timeline()} zones={ZONES} timezone="Europe/Dublin" />)
    expect(timeOf('Dublin studio, summer')).toBe('14 Jul, 17:34')
    expect(timeOf('Dublin studio, winter')).toBe('1 Dec, 16:34')
    expect(timeOf('New York studio, summer')).toBe('14 Jul, 12:34 EDT')
    expect(timeOf('New York studio, winter')).toBe('1 Dec, 11:34 EST')
  })

  it('a viewer in New York reads the same clocks: the times do not move with the viewer, only the zone that is named', () => {
    onMachineIn('America/New_York')
    render(<ContactTimeline timeline={timeline()} zones={ZONES} timezone="Europe/Dublin" />)
    expect(timeOf('Dublin studio, summer')).toBe('14 Jul, 17:34 IST')
    expect(timeOf('Dublin studio, winter')).toBe('1 Dec, 16:34 GMT')
    expect(timeOf('New York studio, summer')).toBe('14 Jul, 12:34')
    expect(timeOf('New York studio, winter')).toBe('1 Dec, 11:34')
  })

  it('a viewer whose zone is unknown (a browser that reports UTC) reads the studio clocks with no zone named', () => {
    onMachineIn('UTC')
    render(<ContactTimeline timeline={timeline()} zones={ZONES} timezone="Europe/Dublin" />)
    expect(timeOf('Dublin studio, summer')).toBe('14 Jul, 17:34')
    expect(timeOf('Dublin studio, winter')).toBe('1 Dec, 16:34')
    expect(timeOf('New York studio, summer')).toBe('14 Jul, 12:34')
    expect(timeOf('New York studio, winter')).toBe('1 Dec, 11:34')
  })

  it('a row with no studio, or a studio whose zone was not handed over, is on the contact\'s home studio clock', () => {
    onMachineIn('UTC')
    const rows = mergeTimeline(
      [{ id: 'n-none', content: 'No studio on the row', location_id: null, author: 'mia', created_at: SUMMER }],
      [{ id: 'a-other', type: 'email', subject: 'Email', note: 'A studio with no zone here', location_id: ELSEWHERE, created_at: WINTER }],
    )
    render(<ContactTimeline timeline={rows} zones={ZONES} timezone="America/New_York" />)
    expect(timeOf('No studio on the row')).toBe('14 Jul, 12:34')
    expect(timeOf('A studio with no zone here')).toBe('1 Dec, 11:34')
  })

  it('with no zone handed over at all it is the platform\'s clock, never the machine\'s', () => {
    onMachineIn('Asia/Tokyo')
    render(<ContactTimeline timeline={timeline()} />)
    expect(timeOf('Dublin studio, summer')).toBe('14 Jul, 17:34 IST')
    expect(timeOf('New York studio, winter')).toBe('1 Dec, 16:34 GMT')
  })
})

describe('ContactTimeline — a grouped person', () => {
  const A = 'c0000000-0000-4000-8000-00000000000a'
  const B = 'c0000000-0000-4000-8000-00000000000b'
  const item = (sourceContactId, body, createdAt, locationId) => ({
    sourceContactId, type: 'note', title: null, body, source: null, leftByPerson: false, createdAt, locationId,
  })
  const PERSON = {
    accounts: [{ contactId: A, name: 'Alex Example' }, { contactId: B, name: 'Alex E.' }],
    timeline: [
      item(A, 'Dublin studio, summer', SUMMER, DUBLIN),
      item(B, 'New York studio, summer', SUMMER, NEW_YORK),
      item(A, 'Dublin studio, winter', WINTER, DUBLIN),
      item(B, 'New York studio, winter', WINTER, NEW_YORK),
      item(B, 'No studio on the row', WINTER, null),
    ],
  }

  it('each merged row is on its own studio\'s clock too, and a row with no studio on the home studio\'s', () => {
    onMachineIn('Europe/Dublin')
    render(<ContactTimeline person={PERSON} zones={ZONES} timezone="America/New_York" />)
    expect(timeOf('Dublin studio, summer')).toBe('14 Jul, 17:34')
    expect(timeOf('Dublin studio, winter')).toBe('1 Dec, 16:34')
    expect(timeOf('New York studio, summer')).toBe('14 Jul, 12:34 EDT')
    expect(timeOf('New York studio, winter')).toBe('1 Dec, 11:34 EST')
    expect(timeOf('No studio on the row')).toBe('1 Dec, 11:34 EST')
  })

  it('a row with no date still shows no time', () => {
    onMachineIn('Europe/Dublin')
    const person = { ...PERSON, timeline: [item(A, 'Undated row', null, NEW_YORK), item(B, 'Dated row', SUMMER, NEW_YORK)] }
    render(<ContactTimeline person={person} zones={ZONES} timezone="Europe/Dublin" />)
    expect(timeOf('Undated row')).toBe('')
    expect(timeOf('Dated row')).toBe('14 Jul, 12:34 EDT')
  })
})

// The fault itself. The server writes the page once, in its own zone (UTC on
// the host); the browser then takes that HTML over ("hydrates" it) and checks
// that it would have written the same text. A recoverable error here is the
// live site's "Minified React error #418".
describe('ContactTimeline — the server and the browser write the same times', () => {
  const A = 'c0000000-0000-4000-8000-00000000000a'
  const B = 'c0000000-0000-4000-8000-00000000000b'
  const PERSON = {
    accounts: [{ contactId: A, name: 'Alex Example' }, { contactId: B, name: 'Alex E.' }],
    timeline: [
      { sourceContactId: A, type: 'note', title: null, body: 'Dublin studio, summer', source: null, leftByPerson: false, createdAt: SUMMER, locationId: DUBLIN },
      { sourceContactId: B, type: 'call', title: null, body: 'New York studio, winter', source: null, leftByPerson: false, createdAt: WINTER, locationId: NEW_YORK },
    ],
  }
  const VARIANTS = [
    ['one contact', () => <ContactTimeline timeline={timeline()} zones={ZONES} timezone="Europe/Dublin" showFilters />],
    ['a grouped person', () => <ContactTimeline person={PERSON} zones={ZONES} timezone="Europe/Dublin" />],
  ]
  const BROWSERS = ['Europe/Dublin', 'America/New_York', 'Asia/Tokyo']

  /** Server-render in UTC, then hydrate in a browser in `browserZone`. */
  function serverThenBrowser(ui, browserZone) {
    onMachineIn('UTC')
    const html = renderToString(ui())
    const container = document.createElement('div')
    container.innerHTML = html
    document.body.appendChild(container)
    const served = {
      dublinSummer: timeIn(container, 'Dublin studio, summer'),
      newYorkWinter: timeIn(container, 'New York studio, winter'),
    }
    onMachineIn(browserZone)
    const errors = []
    render(ui(), { container, hydrate: true, onRecoverableError: (err) => errors.push(String(err?.message || err)) })
    return { served, errors, container }
  }

  it.each(VARIANTS.flatMap(([name, ui]) => BROWSERS.map((zone) => [name, zone, ui])))(
    '%s, a browser in %s: the page is taken over with no hydration error',
    (_name, browserZone, ui) => {
      const { errors } = serverThenBrowser(ui, browserZone)
      expect(errors).toEqual([])
    },
  )

  it.each(VARIANTS)('%s: the server writes the studio\'s clock, not its own UTC', (_name, ui) => {
    const { served } = serverThenBrowser(ui, 'Europe/Dublin')
    expect(served).toEqual({ dublinSummer: '14 Jul, 17:34', newYorkWinter: '1 Dec, 11:34' })
  })

  it.each(VARIANTS)('%s: after the browser takes over, a Dublin viewer still reads what the server wrote, with New York named', (_name, ui) => {
    const { container } = serverThenBrowser(ui, 'Europe/Dublin')
    expect(timeIn(container, 'Dublin studio, summer')).toBe('14 Jul, 17:34')
    expect(timeIn(container, 'New York studio, winter')).toBe('1 Dec, 11:34 EST')
  })
})
