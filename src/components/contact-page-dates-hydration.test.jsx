// @vitest-environment jsdom
//
// CONTACTDATES.1 — the client components on the contact page that the server
// renders too write the same day on both sides, and it is the studio's day.
//
// Each wrote its date with `toLocaleDateString('en-IE')` and no zone: the
// server wrote the UTC day and the browser the viewer's own day. Near a
// studio's midnight, or for a viewer outside Irish time, the two disagreed,
// React reported a hydration error (418) and drew the page again in the
// browser. A goal's target date is a `date` column (a calendar day, not an
// instant) and was moved a day back for any viewer west of UTC.
//
// This file moves the machine's zone (process.env.TZ): the server renders in
// UTC, then the browser takes the HTML over in another zone. Every studio is
// in a zone that is neither, so no assertion can pass on the machine's zone.
process.env.TZ = 'UTC'

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { renderToString } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }))
vi.mock('next/dynamic', () => ({ default: () => () => null }))

const { default: ConsultationsList } = await import('./ConsultationsList.jsx')
const { default: ContactGoalsCard } = await import('./ContactGoalsCard.jsx')
const { default: InBodyProgress } = await import('./InBodyProgress.jsx')
const { default: ProgressPhotos } = await import('./ProgressPhotos.jsx')
const { default: LinkedAccountsCard } = await import('./LinkedAccountsCard.jsx')

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
  process.env.TZ = 'UTC'
})

const NY = 'America/New_York'
const DUB = 'Europe/Dublin'
const NY_STUDIO = 'a0000000-0000-4000-8000-00000000000e'
const DUB_STUDIO = 'a0000000-0000-4000-8000-00000000000d'
const ZONES = { [NY_STUDIO]: NY, [DUB_STUDIO]: DUB }

// 23:30 on 14 Jul in New York (EDT): 15 Jul in UTC.
const NY_LAST_HOUR_SUMMER = '2026-07-15T03:30:00.000Z'
// 23:30 on 1 Dec in New York (EST): 2 Dec in UTC.
const NY_LAST_HOUR_WINTER = '2026-12-02T04:30:00.000Z'
// 00:30 on 15 Jul in Dublin (IST): 14 Jul in UTC.
const DUB_FIRST_HOUR_SUMMER = '2026-07-14T23:30:00.000Z'

const onMachineIn = (zone) => { process.env.TZ = zone }

// Each day, in the order the rows are drawn: a day on the wrong row fails.
function expectDaysInOrder(text, days) {
  let from = 0
  for (const day of days) {
    const at = text.indexOf(day, from)
    expect(at, `"${day}" after position ${from} in: ${text}`).toBeGreaterThanOrEqual(0)
    from = at + day.length
  }
}

const CARDS = [
  ['ConsultationsList', () => (
    <ConsultationsList
      contactId="c-1"
      zone={DUB}
      zones={ZONES}
      consultations={[
        { id: 'k-1', location_id: NY_STUDIO, consulted_at: NY_LAST_HOUR_SUMMER },
        { id: 'k-2', location_id: DUB_STUDIO, consulted_at: DUB_FIRST_HOUR_SUMMER },
        { id: 'k-3', location_id: null, consulted_at: NY_LAST_HOUR_WINTER },
      ]}
    />
  ), ['2 Dec 2026', '14 Jul 2026', '15 Jul 2026']], // newest first; the row with no studio is on the home (Dublin) clock
  ['ContactGoalsCard', () => (
    <ContactGoalsCard
      contactId="c-1"
      goals={[{ id: 'g-1', title: 'Run a 10k', status: 'open', target_date: '2026-07-14', location_id: NY_STUDIO }]}
    />
  ), ['by 14 Jul 2026']],
  ['InBodyProgress', () => (
    <InBodyProgress contactId="c-1" zones={ZONES} timezone={DUB} scans={[{ id: 's-1', location_id: NY_STUDIO, scanned_at: NY_LAST_HOUR_WINTER }]} />
  ), ['Latest scan · 1 Dec 2026']],
  ['ProgressPhotos', () => (
    <ProgressPhotos
      contactId="c-1"
      zones={ZONES}
      timezone={DUB}
      photos={[
        { id: 'p-1', url: 'https://example.test/p1.jpg', location_id: NY_STUDIO, taken_at: NY_LAST_HOUR_SUMMER, label: 'Front' },
        { id: 'p-2', url: 'https://example.test/p2.jpg', location_id: DUB_STUDIO, taken_at: DUB_FIRST_HOUR_SUMMER, label: 'Side' },
      ]}
    />
  ), ['14 Jul 2026', '15 Jul 2026']],
  ['LinkedAccountsCard', () => (
    <LinkedAccountsCard
      contactId="c-1"
      locationId={DUB_STUDIO}
      zones={ZONES}
      timezone={DUB}
      person={{
        accounts: [
          { contactId: 'c-1', name: 'Alex Example', isPrimary: true, locationId: NY_STUDIO, attended30d: 2, lastAttendedAt: NY_LAST_HOUR_SUMMER },
          { contactId: 'c-2', name: 'Alex E.', isPrimary: false, locationId: DUB_STUDIO, attended30d: 0, lastAttendedAt: DUB_FIRST_HOUR_SUMMER },
        ],
      }}
    />
  ), ['last 14 Jul 2026', 'last 15 Jul 2026']],
]

/** Server-render in UTC, then hydrate in a browser in `browserZone`. */
function serverThenBrowser(ui, browserZone) {
  onMachineIn('UTC')
  const html = renderToString(ui())
  const container = document.createElement('div')
  container.innerHTML = html
  document.body.appendChild(container)
  const served = container.textContent
  onMachineIn(browserZone)
  const errors = []
  render(ui(), { container, hydrate: true, onRecoverableError: (err) => errors.push(String(err?.message || err)) })
  return { served, errors, container }
}

describe('this file can move the machine\'s zone', () => {
  it('or every test below would prove nothing', () => {
    onMachineIn('UTC')
    expect(new Date(NY_LAST_HOUR_SUMMER).getDate()).toBe(15)
    onMachineIn(NY)
    expect(new Date(NY_LAST_HOUR_SUMMER).getDate()).toBe(14)
  })
})

describe('the server writes each studio\'s day, not its own UTC day', () => {
  it.each(CARDS)('%s', (_name, ui, days) => {
    const { served } = serverThenBrowser(ui, DUB)
    expectDaysInOrder(served, days)
  })
})

describe('the browser takes the page over with no hydration error, and still shows the studio\'s day', () => {
  const BROWSERS = [DUB, NY, 'Pacific/Honolulu', 'Asia/Tokyo']
  it.each(CARDS.flatMap(([name, ui, days]) => BROWSERS.map((zone) => [name, zone, ui, days])))(
    '%s, a browser in %s',
    (_name, browserZone, ui, days) => {
      const { errors, container } = serverThenBrowser(ui, browserZone)
      expect(errors).toEqual([])
      expectDaysInOrder(container.textContent, days)
    },
  )
})
